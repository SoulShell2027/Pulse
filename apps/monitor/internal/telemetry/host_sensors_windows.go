package telemetry

import (
	"crypto/sha256"
	"encoding/hex"
	"math"
	"slices"
	"sort"
	"strings"
	"time"
)

// Only the reader goroutine touches this cache. Slow device probes never hold
// the two-second sampler or mutate snapshots that are already being served.
type hostSensors struct {
	metadata      hostMetadata
	drives        map[int]Drive
	pending       chan map[int]Drive
	last, updated time.Time
	hardware      chan boardSample
	nextProbe     time.Time
	helper        *sensorWorker
	motherboard   boardMonitor
}

func (h *hostSensors) update(sys *System, now time.Time) {
	h.metadata.apply(sys, now)
	select {
	case h.drives = <-h.pending:
		h.pending = nil
		h.updated = h.last
	default:
	}
	if h.pending == nil && len(sys.Drives) > 0 && now.Sub(h.last) >= 30*time.Second {
		h.last = now
		pending := make(chan map[int]Drive, 1)
		h.pending = pending
		locations := make(map[int]string, len(sys.Drives))
		for _, d := range sys.Drives {
			locations[d.ID] = d.Name
		}
		go func() {
			info := make(map[int]Drive, len(locations))
			for id, name := range locations {
				d := driveInfo(id)
				d.Name = name
				info[id] = d
			}
			// One asynchronous MSFT_Disk query covers size and missing descriptor fields.
			fillDiskStatus(info)
			pending <- info
		}()
	}
	if now.Sub(h.updated) < time.Minute {
		for i := range sys.Drives {
			d := &sys.Drives[i]
			if info, ok := h.drives[d.ID]; ok && d.Name == info.Name {
				d.Model = info.Model
				d.Bus, d.Capacity = info.Bus, info.Capacity
				d.Health = info.Health
				d.Thermometers = info.Thermometers
				for k, v := range info.Values {
					d.Values[k] = v
				}
			}
		}
	}
	h.board(sys, now)
	h.motherboard.annotate(sys, now)
	summarizeTemperatures(sys)
}

// Stable, anonymous aggregates for history. Board channels require an
// explicit name, including PCH_CHIP_TEMP only on validated board profiles.
func summarizeTemperatures(sys *System) {
	add := func(key string, v float64) {
		if v > 0 && v <= 200 && v > sys.Values[key] {
			sys.Values[key] = v
		}
	}
	for _, d := range sys.Drives {
		add("driveTemp", d.Values["temp"])
	}
	for _, s := range sys.Sensors {
		if s.RawOnly || s.Unit != "°C" {
			continue
		}
		id := strings.ToLower(s.ID)
		if strings.HasPrefix(id, "/memory/dimm/") && strings.HasSuffix(id, "/temperature/0") && strings.HasPrefix(s.Name, "DIMM #") {
			add("dimmTemp", s.Value)
		}
		if s.Confidence != "confirmed" {
			continue
		}
		switch strings.ToUpper(s.Name) {
		case "VRM", "VRM TEMPERATURE", "VRM MOS":
			add("vrmTemp", s.Value)
		case "PCH", "CHIPSET", "PCH TEMPERATURE", "PCH_CHIP_TEMP":
			add("pchTemp", s.Value)
		}
	}
}

type boardSample struct {
	sensors []Sensor
	at      time.Time
	status  string
}

func (b *boardSample) add(id, name, kind string, v float64) {
	b.addDevice(id, "", name, kind, v)
}

func cpuSource(id string) string {
	family, rest, _ := strings.Cut(strings.TrimPrefix(strings.ToLower(id), "/"), "/")
	if family != "intelcpu" && family != "amdcpu" && family != "cpu" {
		return ""
	}
	index, _, _ := strings.Cut(rest, "/")
	return family + "/" + index
}

// Some integrated GPUs expose an escaped Windows device-instance path as
// their LHM index. Preserve a stable per-device key without publishing it.
func sensorID(id string) string {
	family, rest, ok := strings.Cut(strings.TrimPrefix(id, "/"), "/")
	if !ok {
		return id
	}
	index, tail, ok := strings.Cut(rest, "/")
	if !ok || (len(index) <= 32 && !strings.ContainsAny(index, "%\\:")) {
		return id
	}
	sum := sha256.Sum256([]byte(index))
	return "/" + family + "/" + hex.EncodeToString(sum[:8]) + "/" + tail
}

func (b *boardSample) addDevice(id, device, name, kind string, v float64) {
	if id == "" || len(id) > 512 || name == "" || len(name) > 256 || len(device) > 256 || math.IsNaN(v) || math.IsInf(v, 0) {
		return
	}
	var unit string
	switch kind {
	case "Temperature":
		unit = "°C"
	case "Fan":
		unit = "RPM"
	case "Flow":
		unit = "L/h"
	case "Power":
		unit = "W"
	case "Voltage":
		unit = "V"
	case "Clock":
		if cpuSource(id) == "" || v <= 0 || v > 20000 {
			return
		}
		unit = "MHz"
	default:
		return
	}
	if (v < 0 && kind != "Temperature" && kind != "Voltage") || (kind == "Temperature" && (v < -100 || v > 200)) {
		return
	}
	cpu := cpuSource(id) != ""
	if strings.Contains(strings.ToLower(name), "tjmax") ||
		(cpu && kind == "Power" && v == 0 && strings.HasPrefix(name, "CPU Package")) {
		return
	}
	b.sensors = append(b.sensors, Sensor{ID: sensorID(id), Device: device, Name: name, Unit: unit, Value: v})
}

// Without access to CPU counters, some WMI providers report a whole bank
// of zeroes. Preserve an idle domain only if the same CPU has a live one.
func (b *boardSample) filterPower() {
	active := map[string]bool{}
	for _, s := range b.sensors {
		if s.Unit == "W" && s.Value > 0 {
			active[cpuSource(s.ID)] = true
		}
	}
	b.sensors = slices.DeleteFunc(b.sensors, func(s Sensor) bool {
		if s.Unit != "W" || s.Value != 0 {
			return false
		}
		cpu := cpuSource(s.ID)
		return cpu != "" && !active[cpu]
	})
}

func readBoard() boardSample {
	b := boardSample{at: time.Now()}
	localWMI(`ROOT\LibreHardwareMonitor`, "SELECT Identifier, Name, SensorType, Value FROM Sensor", func(row *wbem) {
		v, ok := row.property("Value").(float64)
		if !ok {
			return
		}
		id, _ := row.property("Identifier").(string)
		name, _ := row.property("Name").(string)
		kind, _ := row.property("SensorType").(string)
		b.add(id, name, kind, v)
	})
	b.filterPower()
	return b
}

// The bundled reader publishes first. Only WMI sensors missing from its
// sample may supplement the frame, never overwrite a current measurement.
func (b boardSample) publish(sys *System) bool {
	start := len(sys.Sensors)
	known := make(map[string]bool, start+len(b.sensors))
	for _, s := range sys.Sensors {
		known[s.ID] = true
	}
	for _, s := range b.sensors {
		if known[s.ID] {
			continue
		}
		known[s.ID] = true
		sys.Sensors = append(sys.Sensors, s)
		// Keep motherboard sockets and individual cores separate from the CPU package.
		if cpuSource(s.ID) == "" {
			continue
		}
		switch s.Name {
		case "CPU Package", "CPU Package Power", "CPU Package (SMU)", "Core (Tctl/Tdie)":
			if _, ok := sys.Values["cpuTemp"]; !ok && s.Unit == "°C" && s.Value >= 0 {
				sys.Values["cpuTemp"] = s.Value
			}
			if _, ok := sys.Values["cpuPower"]; !ok && s.Unit == "W" && s.Value > 0 {
				sys.Values["cpuPower"] = s.Value
			}
		}
	}
	if start == len(sys.Sensors) {
		return false
	}
	sort.SliceStable(sys.Sensors, func(i, j int) bool {
		if sys.Sensors[i].Device != sys.Sensors[j].Device {
			return sys.Sensors[i].Device < sys.Sensors[j].Device
		}
		return sys.Sensors[i].Name < sys.Sensors[j].Name
	})
	return true
}

// The board readings are polled out of band for use on the next tick. Never
// repeat a stale reading into history; back off when no provider is present.
func (h *hostSensors) board(sys *System, now time.Time) {
	h.helper.sample(sys, now)
	// A slow or absent WMI provider must not block the bundled helper.
	_, temp := sys.Values["cpuTemp"]
	_, power := sys.Values["cpuPower"]
	fallback := (len(sys.Sensors) == 0 && sys.SensorStatus != "starting") ||
		(sys.SensorStatus == "limited" && (!temp || !power))
	select {
	case b := <-h.hardware:
		h.hardware = nil
		if len(b.sensors) == 0 {
			h.nextProbe = now.Add(time.Minute)
		} else if fallback && now.Sub(b.at) <= 5*time.Second {
			supplement := len(sys.Sensors) > 0
			if !b.publish(sys) {
				h.nextProbe = now.Add(time.Minute)
			} else if supplement {
				sys.SensorWMI = true
			} else {
				sys.SensorSource, sys.SensorStatus = "wmi", "ok"
			}
		}
	default:
	}
	if fallback && h.hardware == nil && !now.Before(h.nextProbe) {
		results := make(chan boardSample, 1)
		h.hardware = results
		go func() { results <- readBoard() }()
	}
}

// LHM and NVML do not necessarily enumerate adapters in the same order.
// Require a unique model and sensor on both sides before filling an NVML gap.
func fillMemoryTemperature(gpus []GPU, sensors []Sensor) {
card:
	for i, g := range gpus {
		if g.Values == nil || !strings.HasPrefix(g.Name, "NVIDIA ") || g.Name == "NVIDIA GPU" {
			continue
		}
		for j, other := range gpus {
			if i != j && strings.EqualFold(g.Name, other.Name) {
				continue card
			}
		}
		var memory, hotspot []float64
		var source string
		for _, s := range sensors {
			suffix, nvidia := strings.CutPrefix(s.ID, "/gpu-nvidia/")
			if !nvidia || !strings.EqualFold(g.Name, s.Device) {
				continue
			}
			index, kind, _ := strings.Cut(suffix, "/")
			if index == "" || (source != "" && source != index) {
				continue card
			}
			source = index
			if !strings.HasPrefix(kind, "temperature/") || s.RawOnly || s.Unit != "°C" || !(s.Value > 0 && s.Value <= 200) {
				continue
			}
			switch s.Name {
			case "GPU Memory Junction":
				memory = append(memory, s.Value)
			case "GPU Hot Spot":
				hotspot = append(hotspot, s.Value)
			}
		}
		if _, ok := g.Values["memTemp"]; !ok && len(memory) == 1 {
			g.Values["memTemp"] = memory[0]
		}
		if _, ok := g.Values["hotSpot"]; !ok && len(hotspot) == 1 {
			g.Values["hotSpot"] = hotspot[0]
		}
	}
}
