package history

import (
	"testing"
	"time"

	"pulse.local/monitor/internal/telemetry"
)

func TestReplayRawSampleAndGapNavigation(t *testing.T) {
	st := Open("")
	base := time.Now().UnixMilli()
	for j, x := range []int64{0, 2000, 20000} {
		s := snapshot(base+x, telemetry.Metrics{"vram": float64(j + 1), "gpu": float64(j)})
		s.System.Values = telemetry.Metrics{"cpu": 32}
		if j == 1 {
			s.GPUs[0].Name = "B"
		}
		if j == 2 {
			s.GPUs[0].Values["reserved"] = 0.25
		}
		st.Push(s)
	}
	frame, ok := st.ReplayAt(base+1000, 0)
	if !ok || frame.Sample == nil || frame.Sample.T != base || frame.Sample.Values["vram"] != .75 || frame.Next != base+2000 || frame.Prev != 0 {
		t.Fatal(frame)
	}
	if v, ok := frame.Sample.Values["gpu"]; !ok || v != 0 {
		t.Fatal("lost true zero")
	}
	swap, _ := st.ReplayAt(base+2000, 0)
	if swap.Sample == nil || swap.Sample.Values["cpu"] != 32 {
		t.Fatal(swap)
	}
	if _, ok := swap.Sample.Values["gpu"]; ok {
		t.Fatal("different cards incorrectly merged")
	}
	for _, offset := range []int64{5000, 13000} {
		gap, ok := st.ReplayAt(base+offset, 0)
		if !ok || gap.Sample != nil || gap.Prev != base+2000 || gap.Next != base+20000 {
			t.Fatal(gap)
		}
	}
	if _, ok := st.ReplayAt(base+20001, 0); ok {
		t.Fatal("future accepted")
	}
	if _, ok := st.ReplayAt(base, 2); ok {
		t.Fatal("unknown adapter accepted")
	}
	if _, ok := st.ReplayAt(base-Day.Milliseconds(), 0); ok {
		t.Fatal("older than retention")
	}
}

func TestReviewLocalDayAndWeek(t *testing.T) {
	st := Open("")
	today := time.Date(2026, 12, 16, 0, 0, 0, 0, time.Local) // Wednesday
	add := func(day, h, m, s int, load float64) {
		at := today.AddDate(0, 0, day).Add(time.Duration(h)*time.Hour + time.Duration(m)*time.Minute + time.Duration(s)*time.Second)
		data := snapshot(at.UnixMilli(), telemetry.Metrics{"gpu": load, "power": 180, "thermal": 0})
		data.System.Values = telemetry.Metrics{"cpu": 10}
		st.Push(data)
	}
	add(-10, 5, 0, 0, 100) // Sunday, outside both comparisons.
	add(-9, 5, 0, 0, 12)
	add(-7, 8, 4, 0, 24)
	add(-7, 8, 5, 0, 40)
	add(-1, 8, 0, 0, 60)
	add(-1, 8, 5, 0, 80)
	add(0, 0, 0, 0, 0)
	add(0, 0, 0, 2, 0)
	add(0, 8, 0, 0, 90)
	add(0, 8, 0, 2, 90)
	add(0, 8, 5, 0, 100)
	add(0, 8, 6, 0, 20)
	r, ok := st.Review(0)
	if !ok || len(r.Days) != 14 || r.Days[13].Date != "2026-12-16" || r.Until != "08:05" {
		t.Fatal(r)
	}
	d := r.Days[13]
	if d.Stats.GPUSamples != 6 || *d.Stats.GPU != 50 || d.Stats.EnergySec != 4 || *d.Stats.EnergyWh != 0.2 || d.Stats.ActiveSec != 2 || d.Stats.BusySec != 2 {
		t.Fatal(d.Stats)
	}
	if d.Stats.PeakTemp != nil || d.Stats.ThermalShare == nil || *d.Stats.ThermalShare != 0 {
		t.Fatal("missing temperature or present zero flag misreported")
	}
	if len(d.Hours) != 2 || d.Hours[1].Hour != 8 || *d.Hours[1].GPU != 75 || d.Hours[1].GPUAt != today.Add(8*time.Hour+5*time.Minute).UnixMilli() {
		t.Fatal(d.Hours)
	}
	if r.Days[1].Stats.GPU != nil || r.Days[1].Stats.EnergyWh != nil || len(r.Days[1].Hours) != 0 {
		t.Fatal("no data invented")
	}
	if *r.Daily[0].GPU != 45 || *r.Daily[1].GPU != 60 || *r.Weekly[1].GPU != 18 || r.Weekly[0].GPUSamples != 6 {
		t.Fatal(r.Daily, r.Weekly)
	}
	if _, ok := st.Review(1); ok {
		t.Fatal("nonexistent card included")
	}
}

func TestReviewWithoutGPUAndTaskPeaks(t *testing.T) {
	st := Open("")
	start := time.Now().UnixMilli()
	s := telemetry.Snapshot{Time: start}
	s.System.Values = telemetry.Metrics{"cpu": 6}
	st.Push(s)
	r, ok := st.Review(0)
	if !ok || r.Days[13].Stats.GPU != nil || *r.Days[13].Stats.CPU != 6 {
		t.Fatal(r)
	}
	for j, x := range []float64{100, 0, 8, 0, 80} {
		d := snapshot(start+int64((j+1)*2000), telemetry.Metrics{"vram": x, "temp": x + 30, "reserved": .5})
		if j == 2 {
			d.GPUs[0].Name = "other"
		}
		st.Push(d)
	}
	m, ok := st.Measure(start+4000, start+8000, 0)
	if !ok || m.PeakVRAM == nil || *m.PeakVRAM != 0 || *m.PeakTemp != 30 {
		t.Fatal(m)
	}
}
