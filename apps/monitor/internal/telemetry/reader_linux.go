package telemetry

import (
	"errors"
	"fmt"
	"math"
	"os"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// Counters are private to a single Reader. A newly observed CPU, interface or
// disk has no rate until the next sample. Never reuse maps sent to history.
type Reader struct {
	health                              healthArchive
	enabled                             bool
	hostname, model, container, chassis string
	manufacturer                        string
	board                               *BoardInfo
	inventory                           linuxDriveInventory
	last                                time.Time
	cpu                                 map[string]linuxCPU
	network                             map[int]linuxNIC
	block                               map[int]linuxBlock
	energy                              map[string]uint64
	disks                               []Disk
	nextMountRead                       time.Time
	smi                                 string
	gpuRetry                            time.Time
	gpuStatus                           string
}

func New() *Reader { return NewWithSensors(true, false) }

func NewWithSensors(enabled, _ bool) *Reader {
	name, _ := os.Hostname()
	r := &Reader{hostname: name, container: linuxContainer(), enabled: enabled}
	r.identifyLinux("/sys/class/dmi/id/", strings.Contains(strings.ToLower(linuxText("/proc/sys/kernel/osrelease")), "wsl2"))
	return r
}

// Read only public DMI fields at initialization. A container may share the host's
// sysfs and should not present its parent board as the guest's motherboard.
func (r *Reader) identifyLinux(root string, wsl bool) {
	if wsl {
		r.model = "WSL 2"
		return
	}
	if r.container != "" {
		return
	}
	field := func(key string) string { return inventoryLabel(linuxText(root + key)) }
	r.model = field("product_name")
	r.manufacturer = field("sys_vendor")
	r.chassis = linuxChassis(field("chassis_type"))
	board := &BoardInfo{Manufacturer: field("board_vendor"), Product: field("board_name"), BIOS: field("bios_version")}
	if board.Manufacturer != "" || board.Product != "" || board.BIOS != "" {
		r.board = board
	}
}

// SMBIOS Type 3. A missing or unrecognized code says nothing about the enclosure.
func linuxChassis(code string) string {
	switch code {
	case "3", "4", "6", "7":
		return "desktop"
	case "8", "9", "10", "14", "30", "31", "32":
		return "mobile"
	case "13":
		return "all-in-one"
	case "35":
		return "mini"
	case "17", "23", "28", "29":
		return "server"
	default:
		return ""
	}
}

func (r *Reader) Close() { r.health.close() }

func (r *Reader) Read() Snapshot {
	now := time.Now()
	elapsed := now.Sub(r.last).Seconds()
	r.last = now
	sys := System{
		Manufacturer: r.manufacturer, Board: r.board,
		Name: r.hostname, Model: r.model, Container: r.container, Chassis: r.chassis, Platform: "linux", Architecture: runtime.GOARCH,
		Threads: runtime.NumCPU(), Values: Metrics{}, SensorSource: "hwmon",
		Capabilities: map[string]string{
			"cpu": "unavailable", "memory": "unavailable", "disk": "unavailable", "network": "unavailable",
			"temperature": "unsupported", "power": "unsupported", "fan": "unsupported", "thermal": "unsupported", "ane": "unsupported",
		},
	}
	if fields := strings.Fields(linuxText("/proc/uptime")); len(fields) > 0 {
		if n, ok := linuxFloat(fields[0]); ok {
			sys.Uptime = int64(n)
		}
	}
	if raw, err := os.ReadFile("/proc/stat"); err != nil {
		sys.Capabilities["cpu"] = linuxReadStatus(err)
		r.cpu = nil
	} else {
		r.cpu = linuxCPUStats(&sys, string(raw), r.cpu)
	}
	linuxCPUInfo(&sys, linuxText("/proc/cpuinfo"))
	if raw, err := os.ReadFile("/proc/meminfo"); err != nil {
		sys.Capabilities["memory"] = linuxReadStatus(err)
	} else {
		linuxMemory(&sys, string(raw), linuxText("/proc/pressure/memory"))
	}
	if !now.Before(r.nextMountRead) {
		r.disks = linuxMounts(linuxText("/proc/self/mountinfo"))
		r.nextMountRead = now.Add(20 * time.Second)
	}
	sys.Disks = r.disks
	r.readLinuxBlock(&sys, elapsed)
	r.readLinuxNetwork(&sys, elapsed)
	r.readLinuxSensors(&sys, elapsed)
	gpus := r.readNvidia(now)
	sys.Capabilities["gpu"] = r.gpuStatus
	r.health.observe(&sys, gpus, now)
	return Snapshot{Time: now.UnixMilli(), System: sys, GPUs: gpus, Processes: []Process{}}
}

func linuxReadStatus(err error) string {
	if errors.Is(err, os.ErrPermission) {
		return "permission"
	}
	if errors.Is(err, os.ErrNotExist) {
		return "unsupported"
	}
	return "unavailable"
}

func linuxText(file string) string {
	b, _ := os.ReadFile(file)
	return strings.TrimSpace(string(b))
}

func linuxFloat(s string) (float64, bool) {
	n, err := strconv.ParseFloat(s, 64)
	return n, err == nil && n >= 0 && !math.IsInf(n, 0)
}

func linuxContainer() string {
	group := linuxText("/proc/1/cgroup")
	switch {
	case strings.Contains(group, "kubepods"):
		return "Kubernetes"
	case linuxText("/run/systemd/container") == "lxc" || strings.Contains(group, "/lxc/"):
		return "LXC"
	case strings.Contains(group, "libpod"):
		return "Podman"
	case strings.Contains(group, "/docker/") || strings.Contains(group, "/docker-"):
		return "Docker"
	}
	if _, err := os.Stat("/run/.containerenv"); err == nil {
		return "Podman"
	}
	if _, err := os.Stat("/.dockerenv"); err == nil {
		return "Docker"
	}
	return ""
}

type linuxCPU struct{ total, idle uint64 }

// /proc/stat already includes guest time in user/nice. Treat iowait as
// non-compute time, and drop discontinuities instead of reporting spikes.
func linuxCPUStats(sys *System, raw string, previous map[string]linuxCPU) map[string]linuxCPU {
	next := map[string]linuxCPU{}
	for line := range strings.Lines(raw) {
		if !strings.HasPrefix(line, "cpu") {
			continue
		}
		cols := strings.Fields(line)
		if len(cols) < 5 {
			continue
		}
		id := strings.TrimPrefix(cols[0], "cpu")
		if id != "" {
			if _, err := strconv.ParseUint(id, 10, 32); err != nil {
				continue
			}
		}
		var cur linuxCPU
		valid := true
		for i, f := range cols[1:min(len(cols), 9)] {
			n, err := strconv.ParseUint(f, 10, 64)
			if err != nil {
				valid = false
				break
			}
			cur.total += n
			if i == 3 || i == 4 {
				cur.idle += n
			}
		}
		if !valid {
			continue
		}
		next[id] = cur
		var load *float64
		if prev, ok := previous[id]; ok && cur.total > prev.total && cur.idle >= prev.idle && cur.idle-prev.idle <= cur.total-prev.total {
			n := 100 * (1 - float64(cur.idle-prev.idle)/float64(cur.total-prev.total))
			load = &n
		}
		if id == "" {
			sys.Capabilities["cpu"] = "available"
			if load != nil {
				sys.Values["cpu"] = *load
			}
		} else {
			sys.Cores = append(sys.Cores, Core{ID: id, Load: load})
		}
	}
	if len(sys.Cores) > 0 {
		sys.Threads = len(sys.Cores)
	}
	return next
}

// Only explicit hybrid PMU lists identify performance/efficiency cores.
// Ordering and instantaneous clock frequency are not reliable identifiers.
func linuxClasses() map[int]string {
	classes := map[int]string{}
	for pmu, class := range map[string]string{"cpu_core": "P", "cpu_atom": "E"} {
		list := linuxText("/sys/bus/event_source/devices/" + pmu + "/cpus")
		if list == "" {
			return nil
		}
		for part := range strings.SplitSeq(list, ",") {
			a, b, span := strings.Cut(part, "-")
			first, err := strconv.ParseUint(a, 10, 16)
			if err != nil {
				return nil
			}
			last := first
			if span {
				last, err = strconv.ParseUint(b, 10, 16)
				if err != nil || first > last {
					return nil
				}
			}
			for i := int(first); i <= int(last); i++ {
				classes[i] = class
			}
		}
	}
	return classes
}

func linuxCPUInfo(sys *System, info string) {
	byID := map[string]*Core{}
	classes := linuxClasses()
	counts := map[string]int{}
	for i := range sys.Cores {
		core := &sys.Cores[i]
		byID[core.ID] = core
		id, _ := strconv.Atoi(core.ID)
		core.Class = classes[id]
		if core.Class != "" && core.Load != nil {
			key := strings.ToLower(core.Class) + "Load"
			sys.Values[key] += *core.Load
			counts[key]++
		}
	}
	for k, n := range counts {
		sys.Values[k] /= float64(n)
	}
	var core *Core
	var mhz float64
	n := 0
	for line := range strings.Lines(info) {
		k, v, _ := strings.Cut(line, ":")
		v = strings.TrimSpace(v)
		switch strings.TrimSpace(k) {
		case "model name", "Hardware", "Processor":
			if sys.CPU == "" {
				sys.CPU = v
			}
		case "processor":
			core = byID[v]
		case "cpu MHz":
			if f, ok := linuxFloat(v); ok && f > 0 && f <= 20000 && core != nil {
				core.MHz = &f
				mhz += f
				n++
			}
		}
	}
	if n > 0 {
		sys.Values["cpuMHz"] = mhz / float64(n)
	}
	if sys.CPU == "" {
		sys.CPU = runtime.GOARCH
	}
}

func linuxMemory(sys *System, info, pressure string) {
	fields := map[string]float64{}
	for line := range strings.Lines(info) {
		cols := strings.Fields(line)
		if len(cols) != 3 || cols[2] != "kB" {
			continue
		}
		if n, ok := linuxFloat(cols[1]); ok {
			fields[strings.TrimSuffix(cols[0], ":")] = n * 1024 / GiB
		}
	}
	sys.Total = fields["MemTotal"]
	if available, ok := fields["MemAvailable"]; ok && sys.Total > 0 && available <= sys.Total {
		sys.Values["available"] = available
		sys.Values["ram"] = sys.Total - available
		sys.Capabilities["memory"] = "available"
	}
	for id, target := range map[string]string{"Cached": "cache", "Committed_AS": "commit", "CommitLimit": "commitLimit"} {
		if n, ok := fields[id]; ok {
			sys.Values[target] = n
		}
	}
	// PSI is the percentage of time some tasks were stalled for memory
	// over 10 seconds, not a percentage of physical memory consumed.
	for line := range strings.Lines(pressure) {
		cols := strings.Fields(line)
		if len(cols) < 2 || cols[0] != "some" {
			continue
		}
		for _, field := range cols[1:] {
			if val, ok := strings.CutPrefix(field, "avg10="); ok {
				if n, ok := linuxFloat(val); ok && n <= 100 {
					sys.Values["memoryPSI"] = n
					sys.MemoryPressure = fmt.Sprintf("PSI %.2f%%", n)
				}
			}
		}
	}
}
