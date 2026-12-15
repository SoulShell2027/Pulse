package telemetry

import (
	"math"
	"sort"
	"strings"
	"time"
)

// Only the reader goroutine touches this cache. Slow device probes never hold
// the two-second sampler or mutate snapshots that are already being served.
type hostSensors struct {
	drives        map[int]Drive
	pending       chan map[int]Drive
	last, updated time.Time
	hardware      chan boardSample
	nextProbe     time.Time
}

func (h *hostSensors) update(sys *System, now time.Time) {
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
			needStatus := false
			for id, name := range locations {
				d := driveInfo(id)
				d.Name = name
				info[id] = d
				needStatus = needStatus || d.Model == "" || d.Health == ""
			}
			if needStatus {
				fillDiskStatus(info)
			}
			pending <- info
		}()
	}
	if now.Sub(h.updated) < time.Minute {
		for i := range sys.Drives {
			d := &sys.Drives[i]
			if info, ok := h.drives[d.ID]; ok && d.Name == info.Name {
				d.Model = info.Model
				d.Health = info.Health
				for k, v := range info.Values {
					d.Values[k] = v
				}
			}
		}
	}
	h.board(sys, now)
}

type boardSample struct {
	sensors   []Sensor
	processor Metrics
	at        time.Time
}

func (b *boardSample) add(id, name, kind string, v float64) {
	if id == "" || name == "" || len(name) > 128 || math.IsNaN(v) || math.IsInf(v, 0) {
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
	default:
		return
	}
	if (v < 0 && kind != "Temperature" && kind != "Voltage") || (kind == "Temperature" && (v < -100 || v > 200)) {
		return
	}
	b.sensors = append(b.sensors, Sensor{Name: name, Unit: unit, Value: v})
	// Keep motherboard sockets and individual cores separate from the CPU package.
	if !strings.Contains(strings.ToLower(id), "cpu/") {
		return
	}
	switch name {
	case "CPU Package", "CPU Package Power", "CPU Package (SMU)", "Core (Tctl/Tdie)":
		if kind == "Temperature" && v >= 0 {
			b.processor["cpuTemp"] = v
		}
		if kind == "Power" {
			b.processor["cpuPower"] = v
		}
	}
}

func readBoard() boardSample {
	b := boardSample{processor: Metrics{}, at: time.Now()}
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
	sort.SliceStable(b.sensors, func(i, j int) bool { return b.sensors[i].Name < b.sensors[j].Name })
	return b
}

// The board readings are polled out of band for use on the next tick. Never
// repeat a stale reading into history; back off when no provider is present.
func (h *hostSensors) board(sys *System, now time.Time) {
	select {
	case b := <-h.hardware:
		h.hardware = nil
		if len(b.sensors) == 0 {
			h.nextProbe = now.Add(time.Minute)
		} else if now.Sub(b.at) <= 5*time.Second {
			sys.Sensors = b.sensors
			for k, v := range b.processor {
				sys.Values[k] = v
			}
		}
	default:
	}
	if h.hardware == nil && !now.Before(h.nextProbe) {
		results := make(chan boardSample, 1)
		h.hardware = results
		go func() { results <- readBoard() }()
	}
}
