package telemetry

import (
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Under WDDM nvmlDeviceGetComputeRunningProcesses does not report per-process
// allocation. PDH supplies per-adapter resident bytes and GPU engine load.
var pdh = windows.NewLazySystemDLL("pdh.dll")
var openQuery = pdh.NewProc("PdhOpenQueryW")
var addCounter = pdh.NewProc("PdhAddEnglishCounterW")
var collect = pdh.NewProc("PdhCollectQueryData")
var formatted = pdh.NewProc("PdhGetFormattedCounterArrayW")
var closeQuery = pdh.NewProc("PdhCloseQuery")

type counters struct {
	query, video, shared, engine uintptr
	lastTry                      time.Time
}

func (c *counters) close() {
	if c.query != 0 {
		closeQuery.Call(c.query)
		c.query = 0
	}
}
func (c *counters) start() bool {
	if time.Since(c.lastTry) < time.Minute {
		return false
	}
	c.lastTry = time.Now()
	var q uintptr
	if rc, _, _ := openQuery.Call(0, 0, uintptr(unsafe.Pointer(&q))); rc != 0 {
		return false
	}
	c.query = q
	add := func(path string) uintptr {
		var handle uintptr
		s, _ := windows.UTF16PtrFromString(path)
		if rc, _, _ := addCounter.Call(q, uintptr(unsafe.Pointer(s)), 0, uintptr(unsafe.Pointer(&handle))); rc != 0 {
			return 0
		}
		return handle
	}
	c.video = add(`\GPU Process Memory(*)\Dedicated Usage`)
	c.shared = add(`\GPU Process Memory(*)\Shared Usage`)
	c.engine = add(`\GPU Engine(*)\Utilization Percentage`)
	if c.video == 0 && c.engine == 0 {
		c.close()
		return false
	}
	return true
}

type item struct {
	Name   *uint16
	Status uint32
	_      uint32
	Value  float64
}

func values(h uintptr, update func(int, float64)) bool {
	if h == 0 {
		return false
	}
	const asDouble = 0x200
	var size, n uint32
	formatted.Call(h, asDouble, uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&n)), 0)
	if size == 0 || size > 32<<20 {
		return false
	}
	buf := make([]byte, size)
	rc, _, _ := formatted.Call(h, asDouble, uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&n)), uintptr(unsafe.Pointer(&buf[0])))
	if rc != 0 || uintptr(n)*unsafe.Sizeof(item{}) > uintptr(len(buf)) {
		return false
	}
	for _, v := range unsafe.Slice((*item)(unsafe.Pointer(&buf[0])), n) {
		if v.Status > 1 || v.Name == nil || v.Value < 0 || math.IsNaN(v.Value) || math.IsInf(v.Value, 0) {
			continue
		}
		name := windows.UTF16PtrToString(v.Name)
		if !strings.HasPrefix(name, "pid_") {
			continue
		}
		key, _, _ := strings.Cut(name[4:], "_")
		pid, err := strconv.Atoi(key)
		if err == nil && pid > 0 {
			update(pid, v.Value)
		}
	}
	return true
}

func names() map[int]string {
	all := map[int]string{}
	h, e := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if e != nil {
		return all
	}
	defer windows.CloseHandle(h)
	var p windows.ProcessEntry32
	p.Size = uint32(unsafe.Sizeof(p))
	for err := windows.Process32First(h, &p); err == nil; err = windows.Process32Next(h, &p) {
		// Only expose the executable basename. Never collect paths, owners or arguments.
		all[int(p.ProcessID)] = windows.UTF16ToString(p.ExeFile[:])
	}
	return all
}
func (c *counters) read() ([]Process, bool) {
	result := []Process{}
	if c.query == 0 && !c.start() {
		return result, false
	}
	if rc, _, _ := collect.Call(c.query); rc != 0 {
		c.close()
		return result, false
	}
	m := map[int]*Process{}
	get := func(id int) *Process {
		if m[id] == nil {
			m[id] = &Process{PID: id}
		}
		return m[id]
	}
	mem := values(c.video, func(pid int, x float64) {
		if x > 0 {
			get(pid).Memory += x / MiB
		}
	})
	values(c.shared, func(pid int, x float64) {
		if x > 0 {
			get(pid).Shared += x / MiB
		}
	})
	engine := values(c.engine, func(pid int, x float64) {
		if x <= 0 {
			return
		}
		p := get(pid)
		if p.GPU == nil || x > *p.GPU {
			v := min(100., x)
			p.GPU = &v
		}
	})
	if !engine && !mem {
		c.close()
		return result, false
	}
	ns := names()
	for id, p := range m {
		if p.Memory < 0.01 && p.Shared < 0.01 && p.GPU == nil {
			continue
		}
		p.Name = ns[id]
		if p.Name == "" {
			p.Name = "PID " + strconv.Itoa(id)
		}
		if engine && p.GPU == nil {
			z := 0.
			p.GPU = &z
		}
		result = append(result, *p)
	}
	sort.Slice(result, func(i, j int) bool {
		if result[i].Memory == result[j].Memory {
			return result[i].PID < result[j].PID
		}
		return result[i].Memory > result[j].Memory
	})
	return result, mem
}
