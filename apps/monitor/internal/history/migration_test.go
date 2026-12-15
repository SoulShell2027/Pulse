package history

import (
	"encoding/json"
	"math"
	"pulse.local/monitor/internal/telemetry"
	"testing"
	"time"
)

func TestDriverReserveCompatibility(t *testing.T) {
	s := Open("")
	at := time.Now().UnixMilli()
	for i, v := range []telemetry.Metrics{{"vram": 3.25}, {"vram": 2, "reserved": 1.25}} {
		s.Push(telemetry.Snapshot{Time: at + int64(2000*i), GPUs: []telemetry.GPU{{Name: "GPU", Values: v}}})
	}
	b, _ := s.JSON(300, 0)
	var response Response
	if err := json.Unmarshal(b, &response); err != nil {
		t.Fatal(err)
	}
	stat := response.History.Stats["vram"]
	if stat.Count != 2 || stat.Min != 2 || stat.Max != 2 {
		t.Fatalf("%+v", stat)
	}
}
func TestRawPeakAndTimeBuckets(t *testing.T) {
	frames := make([]frame, 0, 43200)
	now := time.Now().UnixMilli()
	for i := range 43200 {
		busy := 0.
		if i == 31213 {
			busy = 100
		}
		frames = append(frames, capture(testSample(now-int64(43199-i)*2000, busy)))
	}
	h := report(frames, now, 86400, 0, "test", 0)
	if got, want := h.Stats["gpu"].PeakAt, frames[31213].At; got != want {
		t.Fatalf("peak must use the raw sample time: got %d, want %d", got, want)
	}
	if len(h.Points) > 181 || h.Step != 480000 || h.Stats["gpu"].Max != 100 || math.Abs(h.Stats["gpu"].Avg-100./43200) > 0.00001 {
		t.Fatal("unexpected full day aggregation", h.Step, len(h.Points), h.Stats["gpu"])
	}
}
