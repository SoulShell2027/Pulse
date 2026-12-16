package telemetry

import (
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// The Windows display driver ships NVML. Load only from System32; no toolkit,
// user scripts, background nvidia-smi process or cgo is required.
type nvidia struct {
	dll             *windows.LazyDLL
	funcs           map[string]*windows.LazyProc
	driver          string
	ready           bool
	nextTry         time.Time
	adapters        map[pciAddress]string
	refreshAdapters time.Time
}

func (n *nvidia) proc(name string) *windows.LazyProc {
	if p, ok := n.funcs[name]; ok {
		return p
	}
	p := n.dll.NewProc("nvml" + name)
	if p.Find() != nil {
		p = nil
	}
	n.funcs[name] = p
	return p
}

//go:uintptrescapes
func (n *nvidia) call(name string, args ...uintptr) bool {
	p := n.proc(name)
	if p == nil {
		return false
	}
	rc, _, _ := p.Call(args...)
	return uint32(rc) == 0
}
func (n *nvidia) init() bool {
	if n.ready {
		return true
	}
	if time.Now().Before(n.nextTry) {
		return false
	}
	n.nextTry = time.Now().Add(30 * time.Second)
	if n.dll == nil {
		n.dll = windows.NewLazySystemDLL("nvml.dll")
	}
	n.funcs = map[string]*windows.LazyProc{}
	if !n.call("Init_v2") {
		return false
	}
	var b [128]byte
	if n.call("SystemGetDriverVersion", uintptr(unsafe.Pointer(&b[0])), uintptr(len(b))) {
		n.driver = windows.ByteSliceToString(b[:])
	}
	n.ready = true
	return true
}
func (n *nvidia) close() {
	if n.ready {
		n.call("Shutdown")
		n.ready = false
		n.refreshAdapters = time.Time{}
	}
}
func (n *nvidia) read() []GPU {
	result := []GPU{}
	if !n.init() {
		return result
	}
	var count uint32
	if !n.call("DeviceGetCount_v2", uintptr(unsafe.Pointer(&count))) || count == 0 {
		n.close()
		return result
	}
	if now := time.Now(); !now.Before(n.refreshAdapters) {
		n.adapters = windowsAdapters()
		n.refreshAdapters = now.Add(time.Minute)
	}
	for i := range min(count, 32) {
		var handle uintptr
		if !n.call("DeviceGetHandleByIndex_v2", uintptr(i), uintptr(unsafe.Pointer(&handle))) {
			continue
		}
		g := GPU{Index: int(i), Name: "NVIDIA GPU", Driver: n.driver, Values: Metrics{}}
		var b [128]byte
		if n.call("DeviceGetName", handle, uintptr(unsafe.Pointer(&b[0])), uintptr(len(b))) {
			g.Name = windows.ByteSliceToString(b[:])
		}
		var util struct{ GPU, Memory uint32 }
		if n.call("DeviceGetUtilizationRates", handle, uintptr(unsafe.Pointer(&util))) {
			g.Values["gpu"] = float64(util.GPU)
			g.Values["bus"] = float64(util.Memory)
		}
		var mem struct{ Total, Free, Used uint64 }
		var v2 struct {
			Version                     uint32
			_                           uint32
			Total, Reserved, Free, Used uint64
		}
		v2.Version = uint32(unsafe.Sizeof(v2)) | (2 << 24)
		if n.call("DeviceGetMemoryInfo_v2", handle, uintptr(unsafe.Pointer(&v2))) && v2.Total != 0 {
			g.Total = float64(v2.Total) / GiB
			g.Values["free"] = float64(v2.Free) / GiB
			g.Values["reserved"] = float64(v2.Reserved) / GiB
			g.Values["vram"] = float64(v2.Used) / GiB
		} else if n.call("DeviceGetMemoryInfo", handle, uintptr(unsafe.Pointer(&mem))) {
			g.Total = float64(mem.Total) / GiB
			g.Values["free"] = float64(mem.Free) / GiB
			g.Values["vram"] = float64(mem.Used) / GiB
		}
		var x uint32
		if n.call("DeviceGetTemperature", handle, 0, uintptr(unsafe.Pointer(&x))) {
			g.Values["temp"] = float64(x)
		}
		if n.call("DeviceGetPowerUsage", handle, uintptr(unsafe.Pointer(&x))) {
			g.Values["power"] = float64(x) / 1000
		}
		if n.call("DeviceGetEnforcedPowerLimit", handle, uintptr(unsafe.Pointer(&x))) {
			g.Limit = float64(x) / 1000
		}
		if n.call("DeviceGetClockInfo", handle, 0, uintptr(unsafe.Pointer(&x))) {
			g.Values["clock"] = float64(x)
		}
		if n.call("DeviceGetMaxClockInfo", handle, 0, uintptr(unsafe.Pointer(&x))) {
			g.MaxClock = int(x)
		}
		if n.call("DeviceGetFanSpeed", handle, uintptr(unsafe.Pointer(&x))) {
			g.Values["fan"] = float64(x)
		}
		if n.call("DeviceGetPerformanceState", handle, uintptr(unsafe.Pointer(&x))) && x <= 15 {
			g.Values["pstate"] = float64(x)
		}
		g.adapterLUID = n.adapterLUID(handle)
		g.Fans = n.readDetails(handle, g.Values)
		deriveLinkAndPower(&g)
		result = append(result, g)
	}
	if len(result) == 0 {
		n.close()
	}
	return result
}
