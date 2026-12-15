package history

import (
	"encoding/json"
	"math"
	"testing"
	"time"

	"pulse.local/monitor/internal/telemetry"
)

func snapshot(at int64, vals telemetry.Metrics) telemetry.Snapshot {
	return telemetry.Snapshot{Time: at, GPUs: []telemetry.GPU{{Name: "A", Total: 20, Values: vals}}}
}

func TestExtensionCompatibility(t *testing.T) {
	var old frame
	if err := json.Unmarshal([]byte(`{"t":1000,"s":[20,4,1,0],"g":[{"i":0,"name":"A","v":[0,1,35,45,1800,20,0]}]}`), &old); err != nil {
		t.Fatal(err)
	}
	s := snapshot(3000, telemetry.Metrics{"power": 55, "memTemp": 70, "thermal": 0})
	s.System.Values = telemetry.Metrics{"cpuMHz": 1234, "cpuPower": 12.2}
	s.GPUs[0].Engines = telemetry.Metrics{"compute": 50, "graphics": 0, "copy": 30}
	b, err := json.Marshal(capture(s))
	if err != nil {
		t.Fatal(err)
	}
	var next frame
	if err = json.Unmarshal(b, &next); err != nil {
		t.Fatal(err)
	}
	h := report([]frame{old, next}, 3000, 300, 0, "A", 0)
	for k, v := range map[string]float64{"cpuMHz": 1234, "cpuPower": 12.2, "memTemp": 70, "thermal": 0, "compute": 50, "graphics": 0, "copy": 30} {
		if h.Stats[k].Count != 1 || h.Stats[k].Avg != v {
			t.Errorf("%s: %+v", k, h.Stats[k])
		}
		if _, ok := h.Points[0].Values[k]; ok {
			t.Errorf("pre-upgrade reading for %s", k)
		}
	}
	if _, ok := h.Stats["powerCap"]; ok {
		t.Fatal("missing flag shown as inactive")
	}
	if h.Stats["power"].Count != 2 || h.Stats["power"].Avg != 50 {
		t.Fatal(h.Stats["power"])
	}
	if h.Insights.LoadSec != 0 || h.Insights.EnergySec != 2 || h.Insights.IdleWh != nil || h.Insights.ClassifiedWh != nil {
		t.Fatal(h.Insights)
	}
}

func TestEnergyBoundaries(t *testing.T) {
	midnight := time.Date(2026, 5, 15, 0, 0, 0, 0, time.Local).UnixMilli()
	s := Open("")
	s.Push(snapshot(midnight-2000, telemetry.Metrics{"power": 0, "gpu": 0}))
	s.Push(snapshot(midnight+2000, telemetry.Metrics{"power": 360, "gpu": 100}))
	h := report(s.frames, midnight+2000, 300, 0, "A", 0).Insights
	if h.EnergySec != 4 || h.ClassifiedWh == nil || *h.ClassifiedWh != 0.2 || *h.EnergyWh != 0.2 || h.LoadSec != 4 || h.IdleSec != 0.4 || h.BusySec != 0.4 || *h.IdleWh != 0.002 || h.IdleEnergySec != 0.4 {
		t.Fatal(h)
	}
	if len(h.Hours) != 2 || h.Hours[0].Wh != 0.05 || h.Hours[1].Wh != 0.15 || h.Hours[1].Label != "00:00" || h.Hours[1].T != midnight || h.Hours[1].Sec != 2 || *h.TodayWh != 0.15 || h.TodaySec != 2 {
		t.Fatal(h)
	}
	// A task begins and ends between consecutive readings, across midnight.
	m, ok := s.Measure(midnight-1000, midnight+1000, 0)
	if !ok || m.EnergySec != 2 || m.LoadSec != 2 || m.IdleSec != 0 || m.BusySec != 0 || *m.IdleWh != 0 || *m.EnergyWh != 0.1 || m.TodayWh != nil {
		t.Fatal(m)
	}
	for _, x := range [][3]int64{{midnight, midnight + 1, 1}, {midnight, midnight, 0}, {midnight + 1, midnight, 0}, {midnight, midnight + Day.Milliseconds() + 1, 0}} {
		if _, ok := s.Measure(x[0], x[1], int(x[2])); ok {
			t.Fatalf("accepted invalid window %v", x)
		}
	}
}

func TestCoverageUsesOnlyMatchingReadings(t *testing.T) {
	s := Open("")
	for _, v := range []struct {
		at   int64
		name string
		watt float64
	}{
		{1000, "B", 600}, {3000, "A", 600}, {5000, "A", -1}, {7000, "A", 180}, {9000, "A", 180},
		{19000, "A", 0}, {21000, "A", 0},
	} {
		x := snapshot(v.at, telemetry.Metrics{"gpu": 0})
		x.GPUs[0].Name = v.name
		if v.watt >= 0 {
			x.GPUs[0].Values["power"] = v.watt
		}
		s.Push(x)
	}
	h, ok := s.Measure(1000, 21000, 0)
	if !ok || *h.EnergyWh != 0.1 || h.EnergySec != 4 || h.IdleSec != 8 || *h.IdleWh != 0.1 || h.IdleEnergySec != 4 {
		t.Fatal(h)
	}
	if len(h.Events) != 1 || h.Events[0].Kind != "gap" || h.Events[0].Value != 10 {
		t.Fatal(h.Events)
	}
	zero, _ := s.Measure(19000, 21000, 0)
	if zero.EnergyWh == nil || *zero.EnergyWh != 0 || zero.EnergySec != 2 {
		t.Fatal(zero)
	}
	missing, _ := s.Measure(1000, 7000, 0)
	if missing.EnergyWh != nil || missing.EnergySec != 0 || len(missing.Hours) != 0 {
		t.Fatal(missing)
	}
	noGPU := report(s.frames, 21000, 300, -1, "", 0).Insights
	if noGPU.EnergyWh != nil || noGPU.LoadSec != 0 || len(noGPU.Events) != 1 {
		t.Fatal(noGPU)
	}
}

func TestEpisodesAndRawEnergy(t *testing.T) {
	s := Open("")
	now := time.Now().UnixMilli()
	for n := range 181 {
		v := telemetry.Metrics{"power": 100, "gpu": 95, "powerCap": 0, "thermal": 0, "temp": 45}
		if n >= 165 {
			v["temp"] = 85
		}
		if n == 170 {
			v["temp"] = 88
		}
		if n >= 175 {
			v["free"] = 1
		}
		if n == 175 {
			v["free"] = 0
		}
		if n == 155 {
			v["thermal"] = 1
		}
		if n == 11 || n == 12 {
			v["powerCap"] = 1
		}
		if n < 10 {
			v["temp"] = 91
			v["free"] = 0.5
		}
		s.Push(snapshot(now-int64(180-n)*2000, v))
	}
	h := report(s.frames, now, 3600, 0, "A", 0).Insights
	if len(h.Events) != 5 || h.BusySec != 360 || math.Abs(*h.EnergyWh-10) > 1e-6 {
		t.Fatal(h)
	}
	byKind := map[string]Event{}
	for _, e := range h.Events {
		if e.Kind == "lowVram" && !e.Active {
			continue
		}
		byKind[e.Kind] = e
	}
	if e := byKind["hot"]; !e.Active || e.Value != 88 || e.End-e.Start != 30000 {
		t.Fatal(e)
	}
	if e := byKind["lowVram"]; !e.Active || e.Value != 0 || e.End-e.Start != 10000 {
		t.Fatal(e)
	}
	if e := byKind["thermal"]; e.Active || e.Value != 1 || e.Start != e.End {
		t.Fatal(e)
	}
	if e := byKind["powerCap"]; e.Active || e.Value != 1 || e.End-e.Start != 2000 {
		t.Fatal(e)
	}
}

func TestGapEndsEpisodeAndUnknownSamplesStayUnknown(t *testing.T) {
	var frames []frame
	for n := range 14 {
		at := int64(n * 2000)
		if n >= 7 {
			at += 9000
		}
		frames = append(frames, capture(snapshot(at, telemetry.Metrics{"temp": 90, "power": 300})))
	}
	h := analyze(frames, 0, frames[len(frames)-1].At, 0, "A", false)
	if h.EnergySec != 24 || *h.EnergyWh != 2 || h.LoadSec != 0 || h.IdleWh != nil {
		t.Fatal(h)
	}
	// Neither twelve-second run reaches the sustained-temperature threshold.
	if len(h.Events) != 1 || h.Events[0].Kind != "gap" || h.Events[0].Value != 11 {
		t.Fatal(h.Events)
	}
}

func TestEventLimitAndFlagAggregation(t *testing.T) {
	frames := make([]frame, 600)
	for n := range frames {
		frames[n] = capture(snapshot(int64((n+1)*2000), telemetry.Metrics{"powerCap": float64(n % 2)}))
	}
	h := report(frames, frames[len(frames)-1].At, 3600, 0, "A", 0)
	if stat := h.Stats["powerCap"]; stat.Avg != 0.5 || stat.Count != len(frames) {
		t.Fatal(stat)
	}
	if len(h.Insights.Events) != 50 || !h.Insights.Events[0].Active || h.Insights.Events[49].Start != frames[501].At {
		t.Fatal(h.Insights.Events)
	}
}
