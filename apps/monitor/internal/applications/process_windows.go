package applications

import (
	"fmt"
	"math"
	"path/filepath"
	"runtime"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var memoryInfo = windows.NewLazySystemDLL("kernel32.dll").NewProc("K32GetProcessMemoryInfo")

type process struct {
	name, product, fileVersion string
	parent                     int
	threads, handles           int
	started                    int64
	cpu, ram                   *float64
	clock                      usage
}

type usage struct {
	created, used uint64 // Exact creation and cumulative kernel+user time in 100 ns units.
	at            time.Time
}

func ticks(t windows.Filetime) uint64 {
	return uint64(t.HighDateTime)<<32 | uint64(t.LowDateTime)
}

func (u usage) percent(old usage, cpus int) *float64 {
	elapsed := u.at.Sub(old.at).Seconds()
	if cpus < 1 || elapsed <= 0 || u.created == 0 || u.created != old.created || u.used < old.used {
		return nil
	}
	percent := 100 * float64(u.used-old.used) / (elapsed * 1e7 * float64(cpus))
	v := math.Round(min(100, percent)*100) / 100
	return &v
}

func (p *process) updateCPU(previous process) {
	if p.clock.created == 0 || p.clock.created != previous.clock.created {
		return
	}
	// A just-in-time ownership check must not amplify a scheduler tick
	// into a CPU spike or reset the normal two-second baseline.
	if p.clock.at.Sub(previous.clock.at) < 250*time.Millisecond {
		p.clock, p.cpu = previous.clock, previous.cpu
	} else {
		p.cpu = p.clock.percent(previous.clock, runtime.NumCPU())
	}
}

func workingSet(h windows.Handle) *float64 {
	// PROCESS_MEMORY_COUNTERS uses SIZE_T for all fields after PageFaultCount.
	var m struct {
		size, faults  uint32
		peak, current uintptr
		rest          [6]uintptr
	}
	m.size = uint32(unsafe.Sizeof(m))
	ok, _, _ := memoryInfo.Call(uintptr(h), uintptr(unsafe.Pointer(&m)), uintptr(m.size))
	if ok == 0 {
		return nil
	}
	mib := math.Round(float64(m.current)/(1<<20)*100) / 100
	return &mib
}

func readProcesses(rows []Listener, previous map[int]process, at time.Time) map[int]process {
	current := map[int]process{}
	missing := map[int]bool{}
	for _, r := range rows {
		if _, ok := current[r.PID]; ok || r.PID <= 0 {
			continue
		}
		p, fallback := sampleProcess(r.PID, previous[r.PID], at)
		current[r.PID] = p
		if fallback {
			missing[r.PID] = true
		}
	}
	if len(missing) == 0 {
		return current
	}

	// Windows can still supply the image basename for protected processes.
	// Keep every listener even when no matching process is readable.
	snapshot, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return current
	}
	defer windows.CloseHandle(snapshot)
	var e windows.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	for err = windows.Process32First(snapshot, &e); err == nil; err = windows.Process32Next(snapshot, &e) {
		pid := int(e.ProcessID)
		if missing[pid] {
			p := current[pid]
			p.name = baseName(windows.UTF16ToString(e.ExeFile[:]))
			current[pid] = p
		}
	}
	return current
}

func sampleProcess(pid int, previous process, at time.Time) (process, bool) {
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return process{}, err == windows.ERROR_ACCESS_DENIED
	}
	defer windows.CloseHandle(h)
	var p process
	var created, exit, kernel, user windows.Filetime
	if windows.GetProcessTimes(h, &created, &exit, &kernel, &user) == nil && ticks(created) != 0 {
		// A new process may have taken the PID since the TCP table was read.
		if created.Nanoseconds() > at.UnixNano() || ticks(exit) != 0 {
			return process{}, false
		}
		p.started = created.Nanoseconds() / 1e6
		p.clock = usage{created: ticks(created), used: ticks(kernel) + ticks(user), at: time.Now()}
		if p.clock.created == previous.clock.created {
			p.name, p.product, p.fileVersion = previous.name, previous.product, previous.fileVersion
			p.updateCPU(previous)
		}
	}
	p.ram = workingSet(h)
	if p.name == "" {
		path := make([]uint16, 32768)
		size := uint32(len(path))
		if windows.QueryFullProcessImageName(h, 0, &path[0], &size) == nil && int(size) <= len(path) {
			image := windows.UTF16ToString(path[:size])
			p.name = baseName(image)
			p.product, p.fileVersion = imageMetadata(image)
		}
	}
	return p, p.name == ""
}

func baseName(path string) string {
	if path == "" {
		return ""
	}
	return filepath.Base(path)
}

// The image path never leaves this stack. Skip UNC and non-local drives
// instead of accessing version resources over a network share.
func imageMetadata(path string) (string, string) {
	drive := filepath.VolumeName(path)
	if len(drive) != 2 || drive[1] != ':' || !filepath.IsAbs(path) {
		return "", ""
	}
	root, err := windows.UTF16PtrFromString(drive + "\\")
	if err != nil || windows.GetDriveType(root) != windows.DRIVE_FIXED {
		return "", ""
	}
	size, err := windows.GetFileVersionInfoSize(path, nil)
	if err != nil || size == 0 || size > 4<<20 {
		return "", ""
	}
	buf := make([]byte, size)
	if windows.GetFileVersionInfo(path, 0, size, unsafe.Pointer(&buf[0])) != nil {
		return "", ""
	}
	// Use only the four numeric parts of VS_FIXEDFILEINFO.dwFileVersion.
	// The free-form version string can contain paths or build metadata.
	var version string
	if w := versionWords(buf, "\\", true); len(w) >= 8 && w[0] == 0x04bd && w[1] == 0xfeef && w[4]|w[5]|w[6]|w[7] != 0 {
		version = fmt.Sprintf("%d.%d.%d.%d", w[5], w[4], w[7], w[6])
	}
	// VarFileInfo uses byte lengths, StringFileInfo uses UTF-16 characters.
	pairs := versionWords(buf, "\\VarFileInfo\\Translation", true)
	for i := 0; i+1 < len(pairs) && i < 64; i += 2 {
		key := fmt.Sprintf("\\StringFileInfo\\%04x%04x\\ProductName", pairs[i], pairs[i+1])
		value := strings.TrimSpace(windows.UTF16ToString(versionWords(buf, key, false)))
		if value != "" && len(value) <= 256 && !strings.ContainsAny(value, "\\/\r\n") {
			return value, version
		}
	}
	return "", version
}

func versionWords(data []byte, key string, byteCount bool) []uint16 {
	var ptr *uint16
	var length uint32
	start := unsafe.Pointer(&data[0])
	if windows.VerQueryValue(start, key, unsafe.Pointer(&ptr), &length) != nil || ptr == nil {
		return nil
	}
	if byteCount {
		length /= 2
	}
	offset := uintptr(unsafe.Pointer(ptr)) - uintptr(start)
	if offset >= uintptr(len(data)) || uintptr(length) > (uintptr(len(data))-offset)/2 {
		return nil
	}
	return unsafe.Slice(ptr, length)
}
