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

// Keep the host query independent of WDDM and its frequently changing processes.
var hostDefinitions = []struct {
	path, key string
	scale     float64
}{
	{`\Processor Information(*)\% Processor Time`, "cpu", 1},
	{`\Processor Information(*)\Processor Frequency`, "cpuMHz", 1},
	{`\Processor Information(*)\Actual Frequency`, "cpuActualMHz", 1},
	{`\Processor Information(*)\% Performance Limit`, "cpuPerformanceLimit", 1},
	{`\Processor Information(*)\% Processor Utility`, "cpuUtility", 1},
	{`\Memory\Committed Bytes`, "commit", 1.0 / GiB},
	{`\Memory\Commit Limit`, "commitLimit", 1.0 / GiB},
	{`\Memory\Cache Bytes`, "cache", 1.0 / GiB},
	{`\Memory\Pages Input/sec`, "pagesIn", 1},
	{`\TCPv4\Segments Retransmitted/sec`, "tcp4Retransmits", 1},
	{`\TCPv6\Segments Retransmitted/sec`, "tcp6Retransmits", 1},
	{`\TCPv4\Connections Established`, "tcp4Connections", 1},
	{`\TCPv6\Connections Established`, "tcp6Connections", 1},
	{`\PhysicalDisk(*)\Disk Read Bytes/sec`, "read", 1.0 / MiB},
	{`\PhysicalDisk(*)\Disk Write Bytes/sec`, "write", 1.0 / MiB},
	{`\PhysicalDisk(*)\Disk Transfers/sec`, "iops", 1},
	{`\PhysicalDisk(*)\Avg. Disk sec/Transfer`, "latency", 1000},
	{`\PhysicalDisk(*)\Current Disk Queue Length`, "queue", 1},
}

type hostCounters struct {
	classes map[int]string
	query   uintptr
	lastTry time.Time
	handles []uintptr
}

func (q *hostCounters) close() {
	if q.query != 0 {
		closeQuery.Call(q.query)
		q.query = 0
	}
}

func (q *hostCounters) open(now time.Time) bool {
	if now.Sub(q.lastTry) < time.Minute {
		return false
	}
	q.lastTry = now
	var query uintptr
	if rc, _, _ := openQuery.Call(0, 0, uintptr(unsafe.Pointer(&query))); rc != 0 {
		return false
	}
	q.query = query
	q.handles = make([]uintptr, len(hostDefinitions))
	for i, d := range hostDefinitions {
		path, _ := windows.UTF16PtrFromString(d.path)
		var h uintptr
		if rc, _, _ := addCounter.Call(query, uintptr(unsafe.Pointer(path)), 0, uintptr(unsafe.Pointer(&h))); rc == 0 {
			q.handles[i] = h
		}
	}
	return true
}

var formattedSingle = pdh.NewProc("PdhGetFormattedCounterValue")

// PDH_FMT_DOUBLE | PDH_FMT_NOCAP100, so utility can reflect turbo clocks.
const hostFormat = 0x200 | 0x8000

func validCounter(status uint32, v float64) bool {
	return status <= 1 && v >= 0 && !math.IsNaN(v) && !math.IsInf(v, 0)
}

type hostSample struct {
	sys     *System
	classes map[int]string
	cores   map[int]*Core
	drives  map[int]*Drive
}

func (s *hostSample) add(name, key string, v float64) {
	if (key == "cpuActualMHz" && !(v > 0 && v <= 20000)) || (key == "cpuPerformanceLimit" && !(v >= 0 && v <= 100)) {
		return
	}
	if name == "_Total" {
		// The existing GetSystemTimes calculation remains authoritative.
		if key != "cpu" {
			s.sys.Values[key] = v
		}
		return
	}
	if strings.HasPrefix(key, "cpu") {
		if key == "cpuUtility" {
			return
		}
		group, index, ok := strings.Cut(name, ",")
		g, eg := strconv.Atoi(group)
		n, en := strconv.Atoi(index)
		if !ok || eg != nil || en != nil || g < 0 || g > 65535 || n < 0 || n >= 64 {
			return
		}
		id := g*64 + n
		c := s.cores[id]
		if c == nil {
			c = &Core{ID: index}
			if g > 0 {
				c.ID = group + ":" + index
			}
			s.cores[id] = c
		}
		switch key {
		case "cpu":
			v = min(100, v)
			c.Load = &v
		case "cpuActualMHz":
			c.ActualMHz = &v
		case "cpuPerformanceLimit":
			c.PerformanceLimit = &v
		case "cpuMHz":
			if v > 0 {
				c.MHz = &v
			}
		}
		return
	}
	num, _, _ := strings.Cut(name, " ")
	id, err := strconv.Atoi(num)
	if err != nil || id < 0 || id > 65535 {
		return
	}
	if s.drives[id] == nil {
		s.drives[id] = &Drive{ID: id, Name: name, Values: Metrics{}}
	}
	s.drives[id].Values[key] = v
}

func (s *hostSample) finish() {
	keys := make([]int, 0, len(s.cores))
	for n := range s.cores {
		keys = append(keys, n)
	}
	sort.Ints(keys)
	var p, e float64
	var np, ne int
	for _, n := range keys {
		c := s.cores[n]
		c.Class = s.classes[n]
		if c.Load != nil {
			switch c.Class {
			case "P":
				p += *c.Load
				np++
			case "E":
				e += *c.Load
				ne++
			}
		}
		s.sys.Cores = append(s.sys.Cores, *c)
	}
	if np > 0 {
		s.sys.Values["pLoad"] = p / float64(np)
	}
	if ne > 0 {
		s.sys.Values["eLoad"] = e / float64(ne)
	}
	keys = keys[:0]
	for n := range s.drives {
		keys = append(keys, n)
	}
	sort.Ints(keys)
	for _, n := range keys {
		d := s.drives[n]
		if d.Values["iops"] == 0 {
			delete(d.Values, "latency")
		}
		s.sys.Drives = append(s.sys.Drives, *d)
	}
	if s.sys.Values["iops"] == 0 {
		delete(s.sys.Values, "latency")
	}
}

func (q *hostCounters) sample(sys *System, now time.Time) {
	if q.query == 0 && !q.open(now) {
		return
	}
	if rc, _, _ := collect.Call(q.query); rc != 0 {
		q.close()
		return
	}
	s := hostSample{sys: sys, classes: q.classes, cores: make(map[int]*Core), drives: make(map[int]*Drive)}
	for i, h := range q.handles {
		if h == 0 {
			continue
		}
		d := hostDefinitions[i]
		if strings.Contains(d.path, "(*)") {
			counterArray(h, hostFormat, func(name string, value float64) { s.add(name, d.key, value*d.scale) })
			continue
		}
		var reading struct {
			Status uint32
			_      uint32
			Value  float64
		}
		rc, _, _ := formattedSingle.Call(h, hostFormat, 0, uintptr(unsafe.Pointer(&reading)))
		if rc == 0 && validCounter(reading.Status, reading.Value) {
			sys.Values[d.key] = reading.Value * d.scale
		}
	}
	s.finish()
}
