package telemetry

import (
	"math"
	"regexp"
	"strconv"
	"strings"
)

// Darwin processor_cpu_load_info_t is an array of ticks in user, system,
// idle, nice order. Do not publish since-boot averages on the first sample.
type appleCPUTicks [4]uint32

func appleCoreLoads(s *System, old, cur []appleCPUTicks, classes []string) {
	var total, idle, p, e float64
	var np, ne int
	matched := len(cur) > 0 && len(old) == len(cur)
	for i := range s.Threads {
		c := Core{ID: strconv.Itoa(i)}
		if len(classes) == s.Threads {
			c.Class = classes[i]
		}
		if matched && len(cur) == s.Threads {
			var ticks uint64
			for j, x := range cur[i] {
				if x < old[i][j] {
					ticks = 0
					break
				}
				ticks += uint64(x - old[i][j])
			}
			if ticks > 0 {
				rest := float64(cur[i][2] - old[i][2])
				usage := 100 * (1 - rest/float64(ticks))
				c.Load = &usage
				total += float64(ticks)
				idle += rest
				switch c.Class {
				case "P":
					p += usage
					np++
				case "E":
					e += usage
					ne++
				}
			}
		}
		s.Cores = append(s.Cores, c)
	}
	if total > 0 {
		s.Values["cpu"] = 100 * (1 - idle/total)
	}
	if np > 0 {
		s.Values["pLoad"] = p / float64(np)
	}
	if ne > 0 {
		s.Values["eLoad"] = e / float64(ne)
	}
}

var appleClusterRE = regexp.MustCompile(`"cluster-type"\s*=\s*<?"([EP])"`)
var appleLogicalRE = regexp.MustCompile(`"logical-cpu-id"\s*=\s*([0-9]+)\b`)

// hw.perflevelN provides counts but does not describe Mach's core order.
// Accept only a complete unambiguous mapping from the device tree.
func appleClasses(out string, count int) []string {
	if count <= 0 || count > 4096 {
		return nil
	}
	classes := make([]string, count)
	seen := 0
	for _, entry := range strings.Split(out, "+-o ") {
		match := appleLogicalRE.FindStringSubmatch(entry)
		class := appleClusterRE.FindStringSubmatch(entry)
		if match == nil || class == nil {
			continue
		}
		index, err := strconv.Atoi(match[1])
		if err != nil || index < 0 || index >= count || classes[index] != "" {
			return nil
		}
		classes[index] = class[1]
		seen++
	}
	if seen != count {
		return nil
	}
	return classes
}

// macOS does not report a Windows "available" counter. Treat free and
// inactive pages as reclaimable, a capacity estimate separate from pressure.
func appleMemory(s *System, free, inactive, size uint64) bool {
	if s.Total <= 0 || size == 0 || free > math.MaxUint32 || inactive > math.MaxUint32 {
		return false
	}
	avail := float64(free+inactive) * float64(size) / GiB
	if avail > s.Total {
		return false
	}
	s.Values["ram"] = s.Total - avail
	s.Values["available"] = avail
	return true
}

func appleVMStat(s *System, out string, size uint64) bool {
	counts := map[string]uint64{}
	for line := range strings.Lines(out) {
		name, text, ok := strings.Cut(line, ":")
		if !ok || (name != "Pages free" && name != "Pages inactive") {
			continue
		}
		v, err := strconv.ParseUint(strings.TrimSuffix(strings.TrimSpace(text), "."), 10, 32)
		if err == nil {
			counts[name] = v
		}
	}
	return len(counts) == 2 && appleMemory(s, counts["Pages free"], counts["Pages inactive"], size)
}

var appleCPUIdleRE = regexp.MustCompile(`CPU usage: [^\n]*?([0-9]+(?:\.[0-9]+)?)% idle`)

func appleCPUFallback(out string, m Metrics) {
	// Discard top's initial since-boot reading.
	if matches := appleCPUIdleRE.FindAllStringSubmatch(out, -1); len(matches) >= 2 {
		if idle, err := strconv.ParseFloat(matches[len(matches)-1][1], 64); err == nil && idle <= 100 {
			m["cpu"] = 100 - idle
		}
	}
}

var appleAccelRE = regexp.MustCompile(`"(Device Utilization %|GPU Activity\(%\)|gpu-core-count)"\s*=\s*([0-9]+(?:\.[0-9]+)?)(?:\s|,|\}|$)`)
var appleModelRE = regexp.MustCompile(`"model"\s*=\s*<?"([^"\r\n]{1,100})"`)

func appleGPUInfo(text, brand string, unified bool) []GPU {
	var gpus []GPU
	for _, entry := range strings.Split(text, "+-o ") {
		if !strings.Contains(entry, `"PerformanceStatistics"`) && !strings.Contains(entry, `"gpu-core-count"`) {
			continue
		}
		g := GPU{Index: len(gpus), Unified: unified, Values: Metrics{}}
		if model := appleModelRE.FindStringSubmatch(entry); model != nil {
			g.Name = model[1]
		}
		if g.Name == "" && unified && brand != "" {
			g.Name = brand + " GPU"
		}
		if g.Name == "" {
			g.Name = "GPU " + strconv.Itoa(g.Index)
		}
		for _, x := range appleAccelRE.FindAllStringSubmatch(entry, -1) {
			v, err := strconv.ParseFloat(x[2], 64)
			if err != nil {
				continue
			}
			switch x[1] {
			case "gpu-core-count":
				if v > 0 && v <= 4096 && v == math.Trunc(v) {
					g.Values["gpuCores"] = v
				}
			default:
				if v <= 100 {
					g.Values["gpu"] = v
				}
			}
		}
		gpus = append(gpus, g)
	}
	return gpus
}

type appleIO struct {
	read, write, reads, writes uint64
	hasOps                     bool
}

var appleDiskNameRE = regexp.MustCompile(`"BSD Name"\s*=\s*"disk([0-9]+)"`)
var appleDiskStatRE = regexp.MustCompile(`"(Bytes \(Read\)|Bytes \(Write\)|Operations \(Read\)|Operations \(Write\))"\s*=\s*([0-9]+)(?:\s|,|\}|$)`)

// Match each IOBlockStorageDriver's own Statistics property with the
// whole IOMedia child. Never associate a drive by its position in a list.
func appleDiskStats(out string) map[int]appleIO {
	disks := map[int]appleIO{}
	var counters map[string]uint64
	for line := range strings.Lines(out) {
		if strings.Contains(line, `"Statistics"`) {
			counters = map[string]uint64{}
			for _, x := range appleDiskStatRE.FindAllStringSubmatch(line, -1) {
				if v, err := strconv.ParseUint(x[2], 10, 64); err == nil {
					counters[x[1]] = v
				}
			}
		}
		if len(counters) < 2 {
			continue
		}
		if name := appleDiskNameRE.FindStringSubmatch(line); name != nil {
			id, err := strconv.Atoi(name[1])
			read, ok1 := counters["Bytes (Read)"]
			write, ok2 := counters["Bytes (Write)"]
			reads, ok3 := counters["Operations (Read)"]
			writes, ok4 := counters["Operations (Write)"]
			if err == nil && ok1 && ok2 {
				disks[id] = appleIO{read, write, reads, writes, ok3 && ok4}
			}
			counters = nil
		}
	}
	return disks
}

// Extract just the size of a whole IOMedia node. Never parse the node
// title, a volume name, serial number, UUID or any nested dictionary.
func appleMediaSizes(out string) map[int]float64 {
	sizes := map[int]float64{}
	active, whole := false, false
	id, size := -1, 0.0
	flush := func() {
		if active && whole && id >= 0 && size > 0 {
			if _, multiple := sizes[id]; multiple {
				sizes[id] = 0
			} else {
				sizes[id] = size
			}
		}
	}
	for raw := range strings.Lines(out) {
		line := strings.Trim(strings.TrimSpace(raw), "| \t")
		if strings.HasPrefix(line, "+-o ") {
			flush()
			active, whole, id, size = strings.Contains(line, "<class IOMedia,"), false, -1, 0
			continue
		}
		if !active {
			continue
		}
		key, value, ok := strings.Cut(line, " = ")
		if !ok {
			continue
		}
		switch key {
		case "\"Whole\"":
			whole = value == "Yes"
		case "\"Size\"":
			size = capacityGiB(value, 1)
		case "\"BSD Name\"":
			if name := appleDiskNameRE.FindStringSubmatch(line); name != nil {
				if n, err := strconv.Atoi(name[1]); err == nil {
					id = n
				}
			}
		}
	}
	flush()
	return sizes
}

func appleDiskRates(cur, old appleIO, seconds float64) Metrics {
	m := Metrics{}
	if seconds <= 0 || cur.read < old.read || cur.write < old.write {
		return m
	}
	m["read"] = float64(cur.read-old.read) / MiB / seconds
	m["write"] = float64(cur.write-old.write) / MiB / seconds
	if old.hasOps && cur.hasOps && cur.reads >= old.reads && cur.writes >= old.writes {
		m["iops"] = (float64(cur.reads-old.reads) + float64(cur.writes-old.writes)) / seconds
	}
	return m
}

var applePowerRE = regexp.MustCompile(`^(CPU Power|GPU Power|ANE Power|CPU die temperature|GPU die temperature|Fan|GPU HW active frequency|GPU HW active residency):\s*([0-9]+(?:\.[0-9]+)?)\s*(mW|W|C|rpm|MHz|%)(?:\s.*)?$`)

// Parse only explicit rails. "Combined Power (CPU + GPU + ANE)" is
// intentionally ignored. A present ANE reading of zero means idle.
func applePower(text string) (Metrics, string) {
	result := Metrics{}
	var level string
	for line := range strings.Lines(text) {
		line = strings.TrimSpace(line)
		if txt, ok := strings.CutPrefix(line, "Current pressure level:"); ok {
			switch value := strings.ToLower(strings.TrimSpace(txt)); value {
			case "nominal", "fair", "serious", "critical":
				level = value
			}
		}
		m := applePowerRE.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		v, err := strconv.ParseFloat(m[2], 64)
		if err != nil {
			continue
		}
		switch m[1] {
		case "CPU Power", "GPU Power", "ANE Power":
			if m[3] == "mW" {
				v /= 1000
			} else if m[3] != "W" {
				continue
			}
			if v <= 2000 {
				result[strings.ToLower(m[1][:3])+"Power"] = v
			}
		case "CPU die temperature", "GPU die temperature":
			if m[3] == "C" && v > 0 && v < 150 {
				result[strings.ToLower(m[1][:3])+"Temp"] = v
			}
		case "Fan":
			if m[3] == "rpm" && v < 50000 {
				result["fan"] = v
			}
		case "GPU HW active frequency":
			if m[3] == "MHz" && v < 20000 {
				result["clock"] = v
			}
		case "GPU HW active residency":
			if m[3] == "%" && v <= 100 {
				result["gpu"] = v
			}
		}
	}
	return result, level
}

// Darwin's routing table also reports some Wi-Fi ports as Ethernet.
// Keep only interface names from networksetup, never hardware addresses.
func appleWirelessPorts(text string) map[string]bool {
	ports := map[string]bool{}
	wifi := false
	for line := range strings.Lines(text) {
		k, v, ok := strings.Cut(strings.TrimSpace(line), ":")
		if !ok {
			continue
		}
		v = strings.TrimSpace(v)
		switch k {
		case "Hardware Port", "硬件端口":
			wifi = v == "Wi-Fi" || v == "AirPort"
		case "Device", "设备":
			if wifi && strings.HasPrefix(v, "en") {
				ports[v] = true
			}
			wifi = false
		}
	}
	return ports
}
