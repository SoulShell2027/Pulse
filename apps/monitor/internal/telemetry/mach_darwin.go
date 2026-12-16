package telemetry

import (
	"os"
	"runtime"
	"slices"
	"unsafe"

	"github.com/ebitengine/purego"
)

// All Mach ports and integer_t words are 32 bits on both supported ABIs.
// Bind only public system libraries, never a search-path library or plugin.
type appleMach struct {
	host, task    uint32
	processorInfo func(uint32, int32, *uint32, **appleCPUTicks, *uint32) int32
	hostStats     func(uint32, int32, *uint64, *uint32) int32
	releasePages  func(uint32, *appleCPUTicks, uintptr) int32
	releasePort   func(uint32, uint32) int32
}

func appleBind(lib uintptr, name string, dest any) bool {
	sym, err := purego.Dlsym(lib, name)
	if err != nil || sym == 0 {
		return false
	}
	purego.RegisterFunc(dest, sym)
	return true
}

func openMach() *appleMach {
	bind := func(name string, dest any) bool { return appleBind(purego.RTLD_DEFAULT, name, dest) }
	m := new(appleMach)
	var hostSelf func() uint32
	var copyData func(*uint32, uintptr, uintptr) uintptr
	// mach_task_self() expands to the value of the mach_task_self_ global.
	taskAddr, err := purego.Dlsym(purego.RTLD_DEFAULT, "mach_task_self_")
	if err != nil || taskAddr == 0 ||
		!bind("memcpy", &copyData) ||
		!bind("mach_host_self", &hostSelf) ||
		!bind("mach_port_deallocate", &m.releasePort) ||
		!bind("mach_vm_deallocate", &m.releasePages) ||
		!bind("host_processor_info", &m.processorInfo) ||
		!bind("host_statistics64", &m.hostStats) {
		return nil
	}
	copyData(&m.task, taskAddr, unsafe.Sizeof(m.task))
	if m.task == 0 {
		return nil
	}
	m.host = hostSelf()
	if m.host == 0 {
		return nil
	}
	return m
}

func (m *appleMach) close() {
	if m != nil && m.host != 0 {
		m.releasePort(m.task, m.host)
		m.host = 0
	}
}

func (m *appleMach) ticks() []appleCPUTicks {
	if m == nil {
		return nil
	}
	const processorCPULoadInfo = 2
	var n, words uint32
	var ptr *appleCPUTicks
	if m.processorInfo(m.host, processorCPULoadInfo, &n, &ptr, &words) != 0 || ptr == nil {
		return nil
	}
	defer m.releasePages(m.task, ptr, uintptr(words)*4)
	if n == 0 || n > 4096 || words != 4*n {
		return nil
	}
	return slices.Clone(unsafe.Slice(ptr, int(n)))
}

func (m *appleMach) memory(s *System) bool {
	if m == nil {
		return false
	}
	const hostVMInfo64 = 4
	// vm_statistics64 starts with free, active, inactive, wired natural_t
	// counters. Speculative pages are already included in free.
	var data [64]uint64
	words := uint32(unsafe.Sizeof(data) / 4)
	if m.hostStats(m.host, hostVMInfo64, &data[0], &words) != 0 || words < 4 {
		return false
	}
	pages := (*[4]uint32)(unsafe.Pointer(&data[0]))
	return appleMemory(s, uint64(pages[0]), uint64(pages[2]), uint64(os.Getpagesize()))
}

// NSProcessInfo exposes thermal *pressure* without privileged samplers.
// This classification is not a temperature. Load Foundation once per reader.
type appleThermal struct {
	library                                                  uintptr
	pool, process, newPool, drain, processInfo, thermalState uintptr
	send                                                     func(uintptr, uintptr) uintptr
}

func openThermal() *appleThermal {
	handle, err := purego.Dlopen("/System/Library/Frameworks/Foundation.framework/Foundation", purego.RTLD_LAZY|purego.RTLD_LOCAL)
	if err != nil {
		return nil
	}
	// Resolve the subset we need lazily. Failure must disable just this
	// reading, including when a restricted host can't load Foundation.
	t := &appleThermal{library: handle}
	var getClass, selector func(string) uintptr
	var method func(uintptr, uintptr) uintptr
	if !appleBind(handle, "objc_getClass", &getClass) ||
		!appleBind(handle, "sel_registerName", &selector) ||
		!appleBind(handle, "class_getInstanceMethod", &method) ||
		!appleBind(handle, "objc_msgSend", &t.send) {
		t.close()
		return nil
	}
	t.pool = getClass("NSAutoreleasePool")
	t.process = getClass("NSProcessInfo")
	t.newPool = selector("new")
	t.drain = selector("drain")
	t.processInfo = selector("processInfo")
	t.thermalState = selector("thermalState")
	if t.pool == 0 || t.process == 0 || method(t.process, t.thermalState) == 0 {
		t.close()
		return nil
	}
	return t
}

func (t *appleThermal) close() {
	if t != nil && t.library != 0 {
		_ = purego.Dlclose(t.library)
		t.library = 0
	}
}

func (t *appleThermal) level() string {
	if t == nil || t.library == 0 {
		return ""
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	pool := t.send(t.pool, t.newPool)
	if pool == 0 {
		return ""
	}
	defer t.send(pool, t.drain)
	p := t.send(t.process, t.processInfo)
	if p == 0 {
		return ""
	}
	levels := [...]string{"nominal", "fair", "serious", "critical"}
	v := t.send(p, t.thermalState)
	if v >= uintptr(len(levels)) {
		return ""
	}
	return levels[v]
}
