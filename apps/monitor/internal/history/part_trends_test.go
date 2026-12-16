package history

import (
	"bytes"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"pulse.local/monitor/internal/telemetry"
)

func partSnapshot(at int64, load, rpm, wear, errors, hours float64) telemetry.Snapshot {
	return telemetry.Snapshot{Time: at, System: telemetry.System{
		Platform: "windows", CPU: "Private CPU", Values: telemetry.Metrics{"cpu": load},
		Board:   &telemetry.BoardInfo{Product: "Private Board"},
		Drives:  []telemetry.Drive{{ID: 0, Model: "Private Model", Values: telemetry.Metrics{"wear": wear, "mediaErrors": errors, "hours": hours}}},
		Sensors: []telemetry.Sensor{{ID: "/private-fan/1", Name: "Fan #1", Device: "Private Chip", Unit: "RPM", Value: rpm, Label: "机箱风扇 1", Confidence: "inferred"}},
	}}
}

func TestPartTrendsComparableLocalDays(t *testing.T) {
	day := time.Date(2026, 11, 18, 0, 0, 0, 0, time.Local)
	st := Open("")
	const media = 1 << 42
	for _, d := range []int{-31, -8, -2, -1, 0} {
		for i := range 10 {
			load, rpm := 0., float64(1200+i*2)
			if d == -1 {
				load = 60
				rpm = 2400
			}
			if d == 0 {
				rpm -= 200
			}
			st.Push(partSnapshot(day.AddDate(0, 0, d).Add(time.Duration(30*i)*time.Second).UnixMilli(), load, rpm, float64(32+d), media+float64(d), 1000+float64(d)))
		}
	}
	trends := st.PartTrends()
	if len(trends) != 3 {
		t.Fatal(trends)
	}
	for i, want := range []struct {
		kind                 string
		current, base, delta float64
		n                    int
	}{
		{"wear", 32, 24, 8, 30},
		{"mediaErrors", media, media - 8, 8, 30},
		{"fanRPM", 1009, 1209, -200, 10},
	} {
		got := trends[i]
		if got.Kind != want.kind || got.Current != want.current || got.Baseline == nil || *got.Baseline != want.base || got.Delta == nil || *got.Delta != want.delta || got.Samples != 10 || got.BaselineSamples != want.n || got.At != day.Add(270*time.Second).UnixMilli() || got.BaselineAt >= day.UnixMilli() {
			t.Fatalf("%s mismatch %+v", want.kind, got)
		}
	}
	if trends[0].Label != "磁盘 0" || trends[2].Label != "推测 · 机箱风扇 1" || trends[2].Band != "low" {
		t.Fatal(trends)
	}
}

func TestPartTrendsGuardCounterResets(t *testing.T) {
	today := time.Date(2026, 11, 18, 0, 0, 0, 0, time.Local).UnixMilli()
	for _, name := range []string{"replaced", "hours", "counter", "intra", "boundary"} {
		t.Run(name, func(t *testing.T) {
			st := Open("")
			st.Push(partSnapshot(today-partStep, 20, 300, 10, 8, 100))
			next := partSnapshot(today, 20, 0, 11, 9, 101)
			switch name {
			case "replaced":
				next.System.Drives[0].Model = "replacement"
			case "hours":
				next.System.Drives[0].Values["hours"] = 2
			case "counter":
				next.System.Drives[0].Values["wear"] = 1
				next.System.Drives[0].Values["mediaErrors"] = 0
			case "intra":
				st.Push(partSnapshot(today, 20, 400, 12, 10, 101))
				next.Time += partInterval
			case "boundary":
				st.Push(partSnapshot(today, 20, 400, 0, 0, 101))
				next.Time += partInterval
			}
			st.Push(next)
			rows := st.PartTrends()
			if len(rows) != 3 {
				t.Fatal(rows)
			}
			for _, row := range rows {
				if row.Baseline != nil || row.Delta != nil || row.BaselineAt != 0 || row.BaselineSamples != 0 {
					t.Fatalf("unexpected comparison %+v", row)
				}
			}
		})
	}
}

func TestPartTrendsMissingAndZero(t *testing.T) {
	now := time.Date(2026, 11, 18, 0, 0, 0, 0, time.Local).UnixMilli()
	st := Open("")
	if b, _ := json.Marshal(st.PartTrends()); string(b) != "[]" {
		t.Fatal(string(b))
	}
	s := partSnapshot(now, 0, 0, 0, 0, 0)
	delete(s.System.Drives[0].Values, "mediaErrors")
	s.System.Drives = append(s.System.Drives,
		telemetry.Drive{ID: 1, Model: "invalid", Values: telemetry.Metrics{"wear": math.NaN(), "mediaErrors": -1}},
		telemetry.Drive{ID: 2, Model: "", Values: telemetry.Metrics{"wear": 5}},
	)
	for i, field := range []string{"raw", "suspect", "pump", "GPU", "nan", "nvidia", "duplicate", "duplicate"} {
		f := s.System.Sensors[0]
		f.ID = "/" + field
		if i == 0 {
			f.RawOnly = true
		}
		if i == 1 {
			f.Confidence = "suspect"
		}
		if i == 4 {
			f.Value = math.NaN()
		}
		s.System.Sensors = append(s.System.Sensors, f)
	}
	st.Push(s)
	rows := st.PartTrends()
	if len(rows) != 2 || rows[0].Kind != "wear" || rows[0].Current != 0 || rows[1].Kind != "fanRPM" || rows[1].Current != 0 {
		t.Fatal(rows)
	}
	s.Time += partInterval
	s.System.Values = nil
	st.Push(s)
	rows = st.PartTrends()
	if len(rows) != 1 || rows[0].Samples != 2 {
		t.Fatal(rows)
	}
}

func TestPartTrendsMixedHistoryRestart(t *testing.T) {
	dir := t.TempDir()
	hour := time.Now().Add(-2 * time.Hour)
	start := time.Date(hour.Year(), hour.Month(), hour.Day(), hour.Hour(), 0, 0, 0, hour.Location()).UTC()
	at := start.UnixMilli()
	// A pre-7.1 raw row has no part map. It must still replay as-is.
	legacy := []byte(`{"t":` + strconv.FormatInt(at, 10) + `,"s":[12,8,0,0],"g":[]}` + "\n")
	path := filepath.Join(dir, start.Format(fileLayout)+suffix)
	if err := os.WriteFile(path, legacy, 0600); err != nil {
		t.Fatal(err)
	}
	st := Open(dir)
	st.Push(telemetry.Snapshot{Time: at + partStep, System: telemetry.System{Values: telemetry.Metrics{"cpu": 30}}})
	if len(st.PartTrends()) != 0 {
		t.Fatal("legacy rows invented data")
	}
	// New raw rows feed both an already sealed and a currently open bucket.
	for i := range 13 {
		ts := at + 2*partStep + int64(i)*partInterval
		st.Push(partSnapshot(ts, 25, float64(800+2*i), 0, 0, 12))
		st.Push(partSnapshot(ts+2000, 25, 9999, 0, 0, 12))
	}
	for j := range 2 {
		st = Open(dir)
		st.Push(partSnapshot(at+2*partStep+12*partInterval+int64(4000+j*2000), 25, 9999, 0, 0, 12))
		rows := st.PartTrends()
		if len(rows) != 3 || rows[2].Samples != 13 || rows[2].Current != 812 || rows[2].Band != "medium" {
			t.Fatalf("after restart %d: %+v", j, rows)
		}
		r, ok := st.ReplayAt(at, 0)
		if !ok || r.Sample == nil || r.Sample.Values["cpu"] != 12 {
			t.Fatal("lost legacy reading")
		}
		if !st.persist {
			t.Fatal("not saved")
		}
	}
	files, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range files {
		b, e := os.ReadFile(filepath.Join(dir, file.Name()))
		if e != nil {
			t.Fatal(e)
		}
		if bytes.Contains(bytes.ToLower(b), []byte("private")) || bytes.Contains(b, []byte("机箱风扇")) || bytes.Contains(b, []byte("Fan #1")) {
			t.Fatal("stored raw identity", file.Name())
		}
		if strings.HasSuffix(file.Name(), suffix) && !bytes.HasPrefix(b, legacy) {
			t.Fatal("rewritten old row")
		}
		if strings.HasSuffix(file.Name(), st.tiers[1].suffix) && !bytes.Contains(b, []byte(`"p":{`)) {
			t.Fatal("missing sealed part readings")
		}
		if (strings.HasSuffix(file.Name(), st.tiers[0].suffix) || strings.HasSuffix(file.Name(), st.tiers[2].suffix)) && bytes.Contains(b, []byte(`"p":{`)) {
			t.Fatal("unexpected tier", file.Name())
		}
	}
}

func TestPartTrendsColdStartAndExplicitZeroDelta(t *testing.T) {
	today := time.Date(2026, 11, 18, 0, 0, 0, 0, time.Local).UnixMilli()
	st := Open("")
	st.Push(partSnapshot(today-partStep, 10, 0, 0, 0, 100))
	st.Push(telemetry.Snapshot{Time: today, System: telemetry.System{Values: telemetry.Metrics{"cpu": 10}}})
	st.Push(partSnapshot(today+2000, 10, 0, 0, 0, 100))
	st.Push(partSnapshot(today+4000, 10, 0, 0, 0, 100))
	rows := st.PartTrends()
	if len(rows) != 3 {
		t.Fatal(rows)
	}
	for _, r := range rows {
		if r.Samples != 1 || r.At != today+2000 || r.Current != 0 {
			t.Fatal(r)
		}
		if r.Kind == "fanRPM" {
			if r.Delta != nil || r.Baseline != nil {
				t.Fatal("compared too few readings", r)
			}
		} else if r.Delta == nil || *r.Delta != 0 || r.Baseline == nil || *r.Baseline != 0 {
			t.Fatal("lost valid zero", r)
		}
	}
}

func TestPartTrendsNoFanComparisonAcrossBoards(t *testing.T) {
	today := time.Date(2026, 11, 18, 0, 0, 0, 0, time.Local).UnixMilli()
	st := Open("")
	for i := -10; i < 10; i++ {
		s := partSnapshot(today+int64(i)*partInterval, 60, 950, 0, 0, 100)
		if i >= 0 {
			s.System.Board.Product = "Other board"
		}
		st.Push(s)
	}
	rows := st.PartTrends()
	if len(rows) != 3 || rows[2].Band != "high" || rows[2].Samples != 10 || rows[2].Delta != nil {
		t.Fatal(rows)
	}
}
