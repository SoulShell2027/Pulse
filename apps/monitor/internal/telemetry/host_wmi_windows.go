package telemetry

import (
	"math"
	"runtime"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Use the existing local WMI provider only. No scripts, drivers or elevated
// permissions. Keep all COM calls and Release operations on one OS thread.
var (
	ole32DLL       = windows.NewLazySystemDLL("ole32.dll")
	oleAuto        = windows.NewLazySystemDLL("oleaut32.dll")
	createInstance = ole32DLL.NewProc("CoCreateInstance")
	setProxy       = ole32DLL.NewProc("CoSetProxyBlanket")
	allocString    = oleAuto.NewProc("SysAllocString")
	freeString     = oleAuto.NewProc("SysFreeString")
	clearVariant   = oleAuto.NewProc("VariantClear")
)

func bstr(s string) uintptr {
	u, _ := windows.UTF16PtrFromString(s)
	ptr, _, _ := allocString.Call(uintptr(unsafe.Pointer(u)))
	return ptr
}

// IUnknown and the WbemCli.h methods below all use the x64 COM calling convention.
type wbem struct{ methods *[21]uintptr }

func (obj *wbem) release() {
	syscall.SyscallN(obj.methods[2], uintptr(unsafe.Pointer(obj))) // IUnknown::Release
}

func (obj *wbem) property(field string) any {
	var v struct {
		typ   uint16
		_     [3]uint16
		value [2]uint64
	}
	name, _ := windows.UTF16PtrFromString(field)
	// IWbemClassObject::Get
	rc, _, _ := syscall.SyscallN(obj.methods[4], uintptr(unsafe.Pointer(obj)), uintptr(unsafe.Pointer(name)), 0, uintptr(unsafe.Pointer(&v)), 0, 0)
	if rc != 0 {
		return nil
	}
	defer clearVariant.Call(uintptr(unsafe.Pointer(&v)))
	switch v.typ {
	case 2, 18: // VT_I2, VT_UI2
		return int(uint16(v.value[0]))
	case 3, 19: // VT_I4, VT_UI4
		return int(uint32(v.value[0]))
	case 8: // VT_BSTR. The provider owns the original; copy before VariantClear.
		ptr := *(**uint16)(unsafe.Pointer(&v.value[0]))
		if ptr != nil {
			return windows.UTF16PtrToString(ptr)
		}
	case 4:
		return float64(math.Float32frombits(uint32(v.value[0]))) // VT_R4
	case 5:
		return math.Float64frombits(v.value[0]) // VT_R8
	}
	return nil
}

func localWMI(namespace, query string, visit func(*wbem)) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := windows.CoInitializeEx(0, windows.COINIT_MULTITHREADED); err != nil && err != syscall.Errno(1) {
		return
	}
	defer windows.CoUninitialize()
	cls, _ := windows.GUIDFromString("{4590F811-1D3A-11D0-891F-00AA004B2E24}")
	iid, _ := windows.GUIDFromString("{DC12A687-737F-11CF-884D-00AA004B2E24}")
	var loc, svc, rows *wbem
	rc, _, _ := createInstance.Call(uintptr(unsafe.Pointer(&cls)), 0, 1, uintptr(unsafe.Pointer(&iid)), uintptr(unsafe.Pointer(&loc)))
	if rc != 0 || loc == nil {
		return
	}
	defer loc.release()
	ns := bstr(namespace)
	if ns == 0 {
		return
	}
	defer freeString.Call(ns)
	// IWbemLocator::ConnectServer, current identity, WBEM_FLAG_CONNECT_USE_MAX_WAIT.
	rc, _, _ = syscall.SyscallN(loc.methods[3], uintptr(unsafe.Pointer(loc)), ns, 0, 0, 0, 0x80, 0, 0, uintptr(unsafe.Pointer(&svc)))
	if rc != 0 || svc == nil {
		return
	}
	defer svc.release()
	rc, _, _ = setProxy.Call(uintptr(unsafe.Pointer(svc)), 10, 0, 0, 3, 3, 0, 0)
	if rc != 0 {
		return
	}
	language, statement := bstr("WQL"), bstr(query)
	defer freeString.Call(language)
	defer freeString.Call(statement)
	if language == 0 || statement == 0 {
		return
	}
	// IWbemServices::ExecQuery, forward only and return immediately.
	rc, _, _ = syscall.SyscallN(svc.methods[20], uintptr(unsafe.Pointer(svc)), language, statement, 0x30, 0, uintptr(unsafe.Pointer(&rows)))
	if rc != 0 || rows == nil {
		return
	}
	defer rows.release()
	stop := time.Now().Add(1500 * time.Millisecond)
	for i := 0; i < 1024 && time.Now().Before(stop); i++ {
		var row *wbem
		var n uint32
		// IEnumWbemClassObject::Next, wait at most 500 ms per result.
		rc, _, _ = syscall.SyscallN(rows.methods[4], uintptr(unsafe.Pointer(rows)), 500, 1, uintptr(unsafe.Pointer(&row)), uintptr(unsafe.Pointer(&n)))
		if row == nil {
			return
		}
		if rc == 0 && n == 1 {
			visit(row)
		}
		row.release()
		if rc != 0 || n == 0 {
			return
		}
	}
}
