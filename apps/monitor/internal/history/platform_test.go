package history

import (
	"pulse.local/monitor/internal/telemetry"
	"testing"
	"time"
)

func TestUnifiedMemoryReplayPreservesZeroAndMissing(t *testing.T) {
	dir := t.TempDir()
	now := time.Now().UnixMilli()
	sample := telemetry.Snapshot{Time: now - 4000, System: telemetry.System{Platform: "darwin", UnifiedMemory: true, Total: 24, Values: telemetry.Metrics{"ram": 11, "anePower": 0}}, GPUs: []telemetry.GPU{{Name: "Apple GPU", Unified: true, Values: telemetry.Metrics{"gpu": 0}}}}
	store := Open(dir)
	store.Push(sample)
	sample.Time = now
	sample.System.Values = telemetry.Metrics{"ram": 12}
	restored := Open(dir)
	restored.Push(sample)
	r, ok := restored.ReplayAt(now-4000, 0)
	if !ok || r.Sample == nil {
		t.Fatal("missing history for shared GPU")
	}
	for _, id := range []string{"anePower", "gpu"} {
		if v, ok := r.Sample.Values[id]; !ok || v != 0 {
			t.Fatalf("missing actual zero %s: %+v", id, r.Sample)
		}
	}
	for _, id := range []string{"vram", "power", "memoryPSI", "temp"} {
		if _, ok := r.Sample.Values[id]; ok {
			t.Fatalf("invented metric %s", id)
		}
	}
}
