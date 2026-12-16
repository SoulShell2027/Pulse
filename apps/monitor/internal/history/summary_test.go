package history

import (
	"bytes"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"pulse.local/monitor/internal/telemetry"
)

const weekSeconds = 7 * 86400
const monthSeconds = 30 * 86400
const yearSeconds = 365 * 86400

func requestHistory(t *testing.T, s *Store, seconds, index int) Report {
	t.Helper()
	b, ok := s.JSON(seconds, index)
	var r Response
	if !ok || json.Unmarshal(b, &r) != nil {
		t.Fatal("missing report")
	}
	return r.History
}

func TestWorkloadThresholdsAndCoverage(t *testing.T) {
	s := Open("")
	base := time.Now().UTC().Truncate(time.Hour).UnixMilli()
	// Starts in the previous UTC hour and crosses all three summary edges.
	for j, v := range []struct {
		ms                  int64
		load, compute, free float64
	}{
		{-2000, 0, 0, 5},
		{2000, 20, 20, 15},
		{4000, 0, 0, 5},
		{6000, 0, 0, 10},
		{8000, 0, -1, 10},
		{10000, 0, -1, -1},
		{20000, 100, 0, 5},
		{22000, 100, 0, 5},
	} {
		x := snapshot(base+v.ms, telemetry.Metrics{"gpu": v.load, "power": 360})
		if v.free >= 0 {
			x.GPUs[0].Values["free"] = v.free
		}
		if v.compute >= 0 {
			x.GPUs[0].Engines = telemetry.Metrics{"compute": v.compute}
		}
		if j == 2 {
			x.System.Values = telemetry.Metrics{"eLoad": 29, "pLoad": 37, "netErrors": 0}
		}
		s.Push(x)
	}
	for _, seconds := range []int{300, weekSeconds, monthSeconds, yearSeconds} {
		h := requestHistory(t, s, seconds, 0)
		r := h.Insights
		if r.LoadSec != 14 || r.IdleSec != 9 || r.BusySec != 2 || r.ActiveSec != 5 || r.LongestBusySec != 2 || r.ResidentSec != 7 || r.ResidencyCoverageSec != 12 || r.ComputeCoverageSec != 10 || r.ComputeSec != 3 {
			t.Errorf("range %d: durations %+v", seconds, r)
		}
		if r.EnergySec != 14 || r.EnergyWh == nil || *r.EnergyWh != 1.4 || r.IdleWh == nil || *r.IdleWh != 0.9 || r.IdleEnergySec != 9 || len(r.Events) != 1 || r.Events[0].Kind != "gap" {
			t.Errorf("range %d: missing coverage or fabricated energy %+v", seconds, r)
		}
		if h.Stats["pLoad"].Count != 1 || h.Stats["eLoad"].Avg != 29 || h.Stats["netErrors"].Count != 1 || h.Stats["netDiscards"].Count != 0 {
			t.Fatal("host metric aggregation", h.Stats)
		}
	}
}

func TestArchiveMatchesRawAcrossEdgesAndGaps(t *testing.T) {
	s := Open("")
	base := time.Now().UTC().Truncate(time.Hour).Add(-3*time.Hour).UnixMilli() - 213
	for j := range 3700 {
		at := base + int64(j*2000)
		load := float64((j * 17) % 101)
		if j >= 1400 && j < 2200 {
			load = 95
		}
		if j == 1000 || j == 1001 || j == 2202 || j == 2203 {
			continue
		}
		x := snapshot(at, telemetry.Metrics{
			"power": float64(30 + j%410), "gpu": load, "vram": float64(j % 19), "free": float64((j + 4) % 18),
			"memTemp": 65, "powerHeadroom": float64(500 - j%410), "pcieGen": 4, "fanRPM": 1290, "powerBrake": 0,
		})
		x.GPUs[0].Engines = telemetry.Metrics{"compute": float64((j + 11) % 83)}
		x.System.Values = telemetry.Metrics{"cpu": float64(j % 97), "rx": 2.8134, "dimmTemp": 46, "queue": 5}
		if j%43 == 0 {
			delete(x.GPUs[0].Values, "power")
		}
		if j%71 == 0 {
			delete(x.System.Values, "cpu")
		}
		if j%41 == 0 {
			x.GPUs[0].Engines = nil
		}
		if j == 1025 {
			x.GPUs[0].Name = "other"
		}
		s.Push(x)
	}
	raw := requestHistory(t, s, 86400, 0)
	if raw.Insights.LongestBusySec < 1598 {
		t.Fatal(raw.Insights.LongestBusySec)
	}
	for seconds, want := range map[int]int64{weekSeconds: 30000, monthSeconds: 300000, yearSeconds: 3600000} {
		h := requestHistory(t, s, seconds, 0)
		if h.SourceStep != want || h.Step < h.SourceStep || len(h.Points) > 181 || len(h.Points) < 2 {
			t.Error("plot resolution", seconds, h.Step, h.SourceStep, len(h.Points))
		}
		if !reflect.DeepEqual(h.Stats, raw.Stats) {
			t.Errorf("range %d stats mismatch\n%+v\n%+v", seconds, h.Stats, raw.Stats)
		}
		if !reflect.DeepEqual(h.Insights, raw.Insights) {
			t.Errorf("range %d insight mismatch\n%+v\n%+v", seconds, h.Insights, raw.Insights)
		}
	}
}

func TestArchiveRetentionAndIdentity(t *testing.T) {
	s := Open("")
	end := time.Now().UTC().Truncate(time.Hour)
	for _, age := range []int{366, 364, 29, 6, 2, 0} {
		start := end.Add(-time.Duration(age)*Day).UnixMilli() - 2000
		for i := range 2 {
			v := snapshot(start+int64(i*2000), telemetry.Metrics{"gpu": float64(age % 100), "power": 180})
			if age == 2 {
				v.GPUs[0].Name = "previous GPU"
			}
			if age == 6 && i == 1 {
				v.GPUs[0].Values["gpu"] = 100
			}
			v.System.Values = telemetry.Metrics{"cpu": float64(age % 100)}
			s.Push(v)
		}
	}
	for seconds, n := range map[int]int{86400: 1, weekSeconds: 3, monthSeconds: 4, yearSeconds: 5} {
		h := requestHistory(t, s, seconds, 0)
		if h.Stats["cpu"].Count != n*2 || len(h.Points) > 181 {
			t.Fatal(seconds, h)
		}
		if n != 1 {
			n--
		}
		if h.Stats["gpu"].Count != n*2 || h.Insights.EnergySec != float64(n*2) || h.Insights.EnergyWh == nil || math.Abs(*h.Insights.EnergyWh-float64(n)*0.1) > 1e-5 {
			t.Fatalf("range %d contains another GPU or a gap %+v", seconds, h)
		}
		if n > 1 && h.Stats["gpu"].PeakAt != end.Add(-6*Day).UnixMilli() {
			t.Fatal("peak time should be the raw sample time")
		}
		if len(h.Insights.Events) != 0 || len(h.Insights.Hours) != 1 {
			t.Fatal("only raw-window event and hour details are reliable")
		}
	}
}

func TestArchiveBackfillPersistenceAndPrivacy(t *testing.T) {
	dir := t.TempDir()
	boundary := time.Now().UTC().Truncate(time.Hour).Add(-2 * time.Hour)
	for _, age := range []int{-3, -1, 1} {
		at := boundary.Add(time.Duration(age) * time.Second)
		sample := snapshot(at.UnixMilli(), telemetry.Metrics{"gpu": 100, "power": 360, "vram": 1.5})
		f := capture(sample)
		// Legacy rows have no x slots.
		b, err := json.Marshal(f)
		if err != nil {
			t.Fatal(err)
		}
		file, err := os.OpenFile(filepath.Join(dir, at.Format(fileLayout)+suffix), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0640)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := file.Write(append(b, '\n')); err != nil {
			t.Fatal(err)
		}
		if file.Close() != nil {
			t.Fatal("closing fixture")
		}
	}
	// Simulate a truncated final line.
	rawPath := filepath.Join(dir, boundary.Format(fileLayout)+suffix)
	initial, err := os.ReadFile(rawPath)
	if err != nil {
		t.Fatal(err)
	}
	initial = append(initial, []byte(`{"t":`)...)
	if err := os.WriteFile(rawPath, initial, 0640); err != nil {
		t.Fatal(err)
	}
	for i := range 3 {
		s := Open(dir)
		sample := snapshot(boundary.Add(time.Duration(i*2+3)*time.Second).UnixMilli(), telemetry.Metrics{"gpu": 100, "power": 360, "vram": 0.5, "reserved": 1, "powerHeadroom": 240})
		sample.Processes = []telemetry.Process{{Name: "private-name.exe", PID: 987654321}}
		sample.System.Name = "private-machine"
		s.Push(sample)
		if !s.persist {
			t.Fatal("failed to append")
		}
		for _, seconds := range []int{86400, weekSeconds, monthSeconds, yearSeconds} {
			h := requestHistory(t, s, seconds, 0)
			if h.Stats["gpu"].Count != 4+i || h.Stats["vram"].Avg != 0.5 || h.Stats["powerHeadroom"].Count != i+1 || h.Insights.LongestBusySec != float64(i*2+6) || h.Insights.EnergySec != float64(i*2+6) {
				t.Fatalf("reopen %d, range %d: missing/duplicated samples %+v", i, seconds, h)
			}
		}
	}
	files, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 5 {
		t.Fatalf("expected two hourly logs and three daily segments, found %d", len(files))
	}
	for _, f := range files {
		path := filepath.Join(dir, f.Name())
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(b), "private-") || strings.Contains(string(b), "987654321") {
			t.Error("private data in archive")
		}
		if path == rawPath && !bytes.HasPrefix(b, initial) {
			t.Error("modified existing history")
		}
	}
}

func TestArchivePrunesOnlyItsOwnSegments(t *testing.T) {
	dir := t.TempDir()
	now := time.Now().UTC()
	past := now.Add(-370 * Day).Format(dayLayout)
	keep := []string{past + ".pulse-30s-v1.jsonl.other", past + ".pulse-30s-v2.jsonl", "not-a-day.pulse-5m-v1.jsonl", now.Add(-35*Day).Format(dayLayout) + ".pulse-1h-v1.jsonl", "apps.json"}
	expire := []string{past + ".pulse-30s-v1.jsonl", past + ".pulse-5m-v1.jsonl", past + ".pulse-1h-v1.jsonl"}
	for _, file := range append(keep, expire...) {
		if err := os.WriteFile(filepath.Join(dir, file), []byte("partial"), 0640); err != nil {
			t.Fatal(err)
		}
	}
	s := Open(dir)
	s.Push(testSample(now.UnixMilli(), 5))
	for _, file := range keep {
		if _, err := os.Stat(filepath.Join(dir, file)); err != nil {
			t.Error("removed unrelated file", file)
		}
	}
	for _, file := range expire {
		if _, err := os.Stat(filepath.Join(dir, file)); !os.IsNotExist(err) {
			t.Error("stale daily files remain", file)
		}
	}
}

func TestArchiveSealsLastBucketAfterMultiDayShutdown(t *testing.T) {
	dir := t.TempDir()
	now := time.Now().UTC().Truncate(time.Hour)
	start := now.Add(-4*Day + 3*time.Second)
	s := Open(dir)
	for i := range 3 {
		s.Push(snapshot(start.Add(time.Duration(i)*2*time.Second).UnixMilli(), telemetry.Metrics{"gpu": 100, "power": 180}))
	}
	for i := range 2 {
		s = Open(dir)
		s.Push(snapshot(now.Add(time.Duration(i)*time.Second).UnixMilli(), telemetry.Metrics{"gpu": 0}))
		raw := requestHistory(t, s, 86400, 0)
		if raw.Stats["gpu"].Count != i+1 || raw.Insights.EnergyWh != nil {
			t.Fatalf("stale raw samples entered the 24 h view %+v", raw)
		}
		for _, seconds := range []int{weekSeconds, monthSeconds, yearSeconds} {
			h := requestHistory(t, s, seconds, 0)
			if h.Stats["gpu"].Count != i+4 || h.Insights.EnergyWh == nil || *h.Insights.EnergyWh != 0.2 || h.Insights.LongestBusySec != 4 {
				t.Errorf("lost final bucket on restart %d range %d %+v", i, seconds, h)
			}
		}
	}
}
