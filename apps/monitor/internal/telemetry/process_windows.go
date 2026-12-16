package telemetry

import (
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
	residents                    map[int]resident
}

func (c *counters) close() {
	c.residents = nil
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

func counterArray(h, format uintptr, accept func(string, float64)) bool {
	if h == 0 {
		return false
	}
	var size, n uint32
	formatted.Call(h, format, uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&n)), 0)
	if size == 0 || size > 32<<20 {
		return false
	}
	buf := make([]byte, size)
	rc, _, _ := formatted.Call(h, format, uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&n)), uintptr(unsafe.Pointer(&buf[0])))
	if rc != 0 || uintptr(n)*unsafe.Sizeof(item{}) > uintptr(len(buf)) {
		return false
	}
	valid := false
	for _, v := range unsafe.Slice((*item)(unsafe.Pointer(&buf[0])), n) {
		if v.Name != nil && validCounter(v.Status, v.Value) {
			accept(windows.UTF16PtrToString(v.Name), v.Value)
			valid = true
		}
	}
	return valid
}

func processValues(h uintptr, update func(int, string, float64)) bool {
	return counterArray(h, 0x200, func(name string, x float64) {
		if !strings.HasPrefix(name, "pid_") {
			return
		}
		key, instance, ok := strings.Cut(name[4:], "_")
		pid, err := strconv.Atoi(key)
		if ok && err == nil && pid > 0 {
			update(pid, instance, x)
		}
	})
}

func engineKind(s string) string {
	// Some WDDM drivers number queues (e.g. Compute_0).
	if base, suffix, ok := strings.Cut(s, "_"); ok {
		if _, err := strconv.ParseUint(suffix, 10, 32); err == nil {
			s = base
		}
	}
	switch s {
	case "3D":
		return "graphics"
	case "Compute", "CUDA":
		return "compute"
	case "Copy":
		return "copy"
	case "VideoEncode":
		return "encode"
	case "VideoDecode":
		return "decode"
	}
	return ""
}

func recordEngine(p *Process, instance string, x float64, totals map[string]float64) {
	x = min(100., x)
	if p.GPU == nil || x > *p.GPU {
		p.GPU = &x
	}
	_, kind, ok := strings.Cut(instance, "_engtype_")
	group := engineKind(kind)
	if !ok || group == "" {
		return
	}
	if p.Engines == nil {
		p.Engines = Metrics{}
	}
	p.Engines[group] = max(p.Engines[group], x)
	totals[instance] += x
}

// Sum PID loads within each engine, then take the busiest engine per class.
// Different engines can operate concurrently. LUIDs must match exactly.
func assignEngines(gpus []GPU, totals map[string]float64) {
	for i := range gpus {
		g := &gpus[i]
		if g.adapterLUID == "" {
			continue
		}
		for id, load := range totals {
			luid, _, ok := strings.Cut(strings.TrimPrefix(id, "luid_"), "_phys_0_eng_")
			if !ok || !strings.EqualFold(luid, g.adapterLUID) {
				continue
			}
			_, name, _ := strings.Cut(id, "_engtype_")
			group := engineKind(name)
			if g.Engines == nil {
				g.Engines = Metrics{}
			}
			g.Engines[group] = max(g.Engines[group], min(100., load))
		}
	}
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
func (c *counters) read(gpus []GPU) ([]Process, bool) {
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
	mem := processValues(c.video, func(pid int, _ string, x float64) {
		if x >= 0 {
			p := get(pid)
			p.MemoryKnown = true
			p.Memory += x / MiB
		}
	})
	processValues(c.shared, func(pid int, _ string, x float64) {
		if x > 0 {
			get(pid).Shared += x / MiB
		}
	})
	totals := map[string]float64{}
	engine := processValues(c.engine, func(pid int, instance string, x float64) {
		recordEngine(get(pid), instance, x, totals)
	})
	assignEngines(gpus, totals)
	// PDH rates often have no valid readings on their first sample. Keep the
	// query alive so a second collection can prime rate-based counters. Retry
	// stale handles after the same cool-down used by start().
	if !mem && !engine && time.Since(c.lastTry) >= time.Minute {
		c.close()
	}
	residents := make(map[int]resident)
	now := time.Now()
	ns := names()
	for id, p := range m {
		if p.Memory < 0.01 && p.Shared < 0.01 && (p.GPU == nil || *p.GPU == 0) {
			continue
		}
		p.Name = ns[id]
		if p.Name == "" {
			p.Name = "PID " + strconv.Itoa(id)
		}
		if p.Memory >= 256 && p.GPU != nil && *p.GPU < 1 {
			if created, ok := processCreated(id); ok {
				observation := c.residents[id].observe(now, created)
				residents[id] = observation
				seconds := int64(now.Sub(observation.since) / time.Second)
				p.IdleSeconds = &seconds
			}
		}
		result = append(result, *p)
	}
	c.residents = residents
	sort.Slice(result, func(i, j int) bool {
		if result[i].Memory == result[j].Memory {
			return result[i].PID < result[j].PID
		}
		return result[i].Memory > result[j].Memory
	})
	return result, mem || engine
}

// Never carry time between processes reusing a PID, across sample gaps, or
// past missing or busy observations. Only the current sample lives in memory.
type resident struct {
	created     windows.Filetime
	since, last time.Time
}

func (r resident) observe(now time.Time, created windows.Filetime) resident {
	if r.created != created || now.Before(r.last) || now.Sub(r.last) > 4600*time.Millisecond {
		r = resident{created: created, since: now}
	}
	r.last = now
	return r
}

func processCreated(pid int) (windows.Filetime, bool) {
	var creation, exit, kernelTime, user windows.Filetime
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return creation, false
	}
	defer windows.CloseHandle(h)
	err = windows.GetProcessTimes(h, &creation, &exit, &kernelTime, &user)
	return creation, err == nil && creation != (windows.Filetime{})
}
