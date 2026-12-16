package history

import (
	"encoding/json"
	"slices"
	"testing"
	"time"

	"pulse.local/monitor/internal/telemetry"
)

func profileOf(t *testing.T, d Diagnostics, key string) DiagnosticProfile {
	t.Helper()
	for _, p := range d.Profiles {
		if p.Kind == key {
			return p
		}
	}
	t.Fatalf("profile %q missing in %+v", key, d.Profiles)
	return DiagnosticProfile{}
}

func eventOf(t *testing.T, d Diagnostics, key string) DiagnosticEvent {
	t.Helper()
	for _, e := range d.Events {
		if e.Kind == key {
			return e
		}
	}
	t.Fatalf("event %q missing in %+v", key, d.Events)
	return DiagnosticEvent{}
}

func pushBin(st *Store, start int64, count int, s telemetry.Snapshot) {
	for i := 0; i < count; i++ {
		s.Time = start + int64(i)*2000
		st.Push(s)
	}
}

func TestDiagnosticsCompareEquivalentPowerOnly(t *testing.T) {
	st := Open("")
	edge := time.Now().Truncate(5 * time.Minute).UnixMilli()
	day := Day.Milliseconds()
	for _, offset := range []int64{-15, -14, -10, -7, -2} {
		recent := offset >= -7
		temp, rpm, mhz, cpuT := 60., 1200., 2000., 55.
		if recent {
			temp, rpm, mhz, cpuT = 66, 800, 1750, 63
		}
		for j := 0; j < 6; j++ {
			s := snapshot(0, telemetry.Metrics{"temp": temp, "power": 104, "fanRPM": rpm, "fan": 33, "gpu": 97, "clock": mhz})
			s.System.Values = telemetry.Metrics{"cpu": 6, "cpuTemp": cpuT, "cpuPower": 43}
			pushBin(st, edge+offset*day+int64(j)*300_000, 150, s)
		}
	}
	// A more common power band in this week alone must not dominate the comparison.
	for j := 0; j < 24; j++ {
		s := snapshot(0, telemetry.Metrics{"temp": 47, "power": 23, "gpu": 5, "fanRPM": 0, "clock": 140})
		pushBin(st, edge-day+int64(j)*300_000, 150, s)
	}
	// A complete but unsealed bucket cannot contribute to the report.
	pushBin(st, edge, 149, snapshot(0, telemetry.Metrics{"temp": 84, "power": 104, "gpu": 94}))
	d, ok := st.Diagnostics(0)
	if !ok || d.From != edge-14*day || d.Split != edge-7*day || d.Until != edge {
		t.Fatal("wrong window", d)
	}
	for _, want := range []struct {
		kind                 string
		now, previous, watts float64
	}{
		{"cpuCooling", 63, 55, 45},
		{"gpuCooling", 66, 60, 105},
		{"fanRPM", 800, 1200, 105},
		{"clock", 1750, 2000, 0},
	} {
		p := profileOf(t, d, want.kind)
		if len(p.Trend) != 14 || p.Trend[0] == nil || *p.Trend[0] != want.previous || p.Trend[1] != nil || p.Trend[12] == nil || *p.Trend[12] != want.now || p.Trend[13] != nil {
			t.Fatal("trend points must match the selected power band and keep gaps", p)
		}
		if p.N != 12 || p.PriorN != 12 || p.Now != want.now || p.Previous == nil || *p.Previous != want.previous || !p.Warning {
			t.Fatal(p)
		}
		if want.watts != 0 && (p.Watts == nil || *p.Watts != want.watts) {
			t.Fatal(p)
		}
	}
	if p := profileOf(t, d, "gpuIdle"); p.Now != 23 || p.N != 24 || p.Previous != nil || p.Warning {
		t.Fatal(p)
	}
	if p := profileOf(t, d, "cpuIdle"); p.Now != 43 || p.N != 12 || p.Warning {
		t.Fatal(p)
	}
	if p := profileOf(t, d, "temp"); p.N != 36 || p.Low == nil || p.High == nil || *p.Low != 47 || *p.High != 66 {
		t.Fatal(p)
	}
	if slices.ContainsFunc(d.Profiles, func(p DiagnosticProfile) bool { return p.Kind == "fan" }) {
		t.Fatal("duplicate fan metrics")
	}
}

func TestDiagnosticsWeightedMeansAndNoInferredPower(t *testing.T) {
	st := Open("")
	edge := time.Now().Truncate(5 * time.Minute).UnixMilli()
	for i, b := range []struct {
		n    int
		temp float64
	}{{119, 95}, {120, 30}, {150, 48}} {
		s := snapshot(0, telemetry.Metrics{"temp": b.temp, "gpu": 0, "power": 0, "fan": 0})
		s.System.Values = telemetry.Metrics{"cpuPower": 0}
		pushBin(st, edge+int64(i-3)*300000, b.n, s)
	}
	st.Push(snapshot(edge, nil))
	d, ok := st.Diagnostics(0)
	if !ok || len(d.Profiles) != 3 {
		t.Fatal(d)
	}
	if p := profileOf(t, d, "temp"); p.N != 2 || p.Now != 40 || p.Low != nil || p.High != nil || p.Warning {
		t.Fatal(p)
	}
	for _, key := range []string{"fan", "gpuIdle"} {
		if p := profileOf(t, d, key); p.Now != 0 || p.Previous != nil || p.N != 2 || p.Warning {
			t.Fatal(p)
		}
	}
	if _, err := json.Marshal(d); err != nil {
		t.Fatal(err)
	}
}

func TestDiagnosticsSustainedEvidenceAndReplay(t *testing.T) {
	st := Open("")
	s := snapshot(0, telemetry.Metrics{"gpu": 4, "vram": 14, "free": 6, "thermal": 1, "clock": 1300, "temp": 88})
	s.System.Values = telemetry.Metrics{"cpu": 91, "latency": 23, "queue": 3}
	s.GPUs = append(s.GPUs, telemetry.GPU{Name: "B", Index: 2, Values: telemetry.Metrics{"gpu": 96}})
	start := time.Now().UnixMilli() - 120000
	pushBin(st, start, 61, s)
	d, ok := st.Diagnostics(0)
	if !ok || len(d.Events) != 4 {
		t.Fatal(d)
	}
	for _, e := range d.Events {
		if !e.Active || e.Start != start || e.End != start+120000 {
			t.Fatal(e)
		}
		r, ok := st.ReplayAt(e.Start, 0)
		if !ok || r.Sample == nil {
			t.Fatal(e)
		}
		for k, v := range e.Values {
			if k == "freePct" {
				if v != 30 {
					t.Fatal(e)
				}
			} else if x, exists := r.Sample.Values[k]; !exists || x != v {
				t.Fatal(k, r.Sample, e)
			}
		}
	}
	if eventOf(t, d, "storage").Values["queue"] != 3 || eventOf(t, d, "cpuWait").Values["cpu"] != 91 || eventOf(t, d, "thermal").Values["clock"] != 1300 || eventOf(t, d, "resident").Values["vram"] != 14 {
		t.Fatal(d)
	}
	if card, ok := st.Diagnostics(2); !ok || len(card.Events) != 1 || card.Events[0].Kind != "storage" {
		t.Fatal(card)
	}
	if _, ok := st.Diagnostics(1); ok {
		t.Fatal("invalid GPU index")
	}
	s.Time = start + 122000
	s.GPUs[0].Unified = true
	st.Push(s)
	d, _ = st.Diagnostics(0)
	if len(d.Events) != 3 || slices.ContainsFunc(d.Events, func(e DiagnosticEvent) bool { return e.Kind == "resident" }) {
		t.Fatal("unified memory", d)
	}
	st.Push(snapshot(start+124000, nil))
	d, _ = st.Diagnostics(0)
	for _, e := range d.Events {
		if e.Active || e.End != start+122000 {
			t.Fatal("missing values kept a run open", e)
		}
	}
}

func TestDiagnosticsDiscontinuitiesMissingAndAdapterChanges(t *testing.T) {
	st := Open("")
	if _, ok := st.Diagnostics(0); ok {
		t.Fatal("empty store")
	}
	start := time.Now().UnixMilli() - 200000
	s := snapshot(0, telemetry.Metrics{"gpu": 0, "free": 0, "clock": 700})
	s.System.Values = telemetry.Metrics{"cpu": 99, "latency": 80}
	pushBin(st, start, 30, s)
	pushBin(st, start+70000, 30, s)
	missing := snapshot(start+130000, nil)
	missing.System.Values = s.System.Values
	st.Push(missing)
	pushBin(st, start+132000, 30, s)
	d, ok := st.Diagnostics(0)
	if !ok || len(d.Events) != 0 || d.Events == nil || d.Profiles == nil {
		t.Fatal("gap or missing GPU bridged", d)
	}
	s.Time = start + 192000
	s.GPUs[0].Name = "B"
	st.Push(s)
	if d, _ = st.Diagnostics(0); len(d.Events) != 0 {
		t.Fatal("different GPUs merged", d)
	}
	s.GPUs = nil
	s.Time += 2000
	st.Push(s)
	if d, ok = st.Diagnostics(0); !ok || len(d.Events) != 0 {
		t.Fatal("host without GPU", d)
	}
}

func TestDiagnosticsMemoryNeedsSustainedGrowthAndCoverage(t *testing.T) {
	edge := time.Now().Truncate(5 * time.Minute).UnixMilli()
	for _, tc := range []struct {
		label  string
		values [4]float64
		gap    bool
		warn   bool
	}{
		{"steady growth", [4]float64{4, 5, 6, 7}, false, true},
		{"step only", [4]float64{4, 4, 7, 7}, false, false},
		{"coverage gap", [4]float64{4, 5, 6, 7}, true, false},
		{"small change", [4]float64{4, 4.1, 4.2, 4.3}, false, false},
	} {
		t.Run(tc.label, func(t *testing.T) {
			st := Open("")
			s := telemetry.Snapshot{System: telemetry.System{Total: 32}}
			for i := 0; i < 24; i++ {
				if tc.gap && i == 7 {
					continue
				}
				s.System.Values = telemetry.Metrics{"ram": tc.values[i/6]}
				pushBin(st, edge+int64(i-24)*300000, 150, s)
			}
			s.Time = edge
			st.Push(s)
			d, ok := st.Diagnostics(0)
			if !ok || (len(d.Events) > 0) != tc.warn {
				t.Fatal(d)
			}
			if tc.gap {
				if len(d.Profiles) != 0 {
					t.Fatal(d)
				}
				return
			}
			p := profileOf(t, d, "ram")
			if p.Warning != tc.warn || p.Now != tc.values[3] || p.Previous == nil || *p.Previous != 4 {
				t.Fatal(p)
			}
			if tc.warn {
				e := eventOf(t, d, "memory")
				if e.Start != edge-7200000 || e.End != edge || e.Values["ramStart"] != 4 || e.Values["ram"] != 7 {
					t.Fatal(e)
				}
			}
		})
	}
}
