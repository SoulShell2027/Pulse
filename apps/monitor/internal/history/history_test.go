package history

import (
	"encoding/json"
	"pulse.local/monitor/internal/telemetry"
	"testing"
	"time"
)

func testSample(at int64, val float64) telemetry.Snapshot {
	return telemetry.Snapshot{Time: at, GPUs: []telemetry.GPU{{Name: "test", Values: telemetry.Metrics{"gpu": val}}, {Name: "second", Index: 1, Values: telemetry.Metrics{"gpu": 0}}}}
}
func TestHistory(t *testing.T) {
	dir := t.TempDir()
	st := Open(dir)
	now := time.Now().UnixMilli()
	for i := range 20 {
		st.Push(testSample(now-int64(20-i)*2000, float64(i)))
	}
	st = Open(dir)
	st.Push(testSample(now, 20))
	for i := range 2 {
		b, ok := st.JSON(3600, i)
		var r Response
		if !ok || json.Unmarshal(b, &r) != nil || !r.Persistent {
			t.Fatal("read failed")
		}
		stat := r.History.Stats["gpu"]
		if stat.Count != 21 || stat.Avg != float64(10*(1-i)) || stat.Max != float64(20*(1-i)) || len(r.History.Points) != 21 {
			t.Fatal(stat, len(r.History.Points))
		}
		if _, ok := r.History.Stats["temp"]; ok {
			t.Fatal("missing sensor must remain missing")
		}
	}
}
func TestWindow(t *testing.T) {
	s := Open("")
	now := time.Now().UnixMilli()
	for _, n := range []int64{86401, 310, 120, 0} {
		s.Push(testSample(now-n*1000, 0))
	}
	if len(s.frames) != 3 {
		t.Fatal("retention")
	}
	b, _ := s.JSON(300, 0)
	var r Response
	_ = json.Unmarshal(b, &r)
	if len(r.History.Points) != 2 || r.History.Stats["gpu"].Count != 2 {
		t.Fatal("no fabricated gap samples")
	}
}
