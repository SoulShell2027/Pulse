package history

import (
	"os"
	"pulse.local/monitor/internal/telemetry"
	"runtime"
	"testing"
	"time"
)

// Exercise all 37,560 persisted time buckets with readings in every slot.
// No machine access, and normal go test runs skip this benchmark.
func BenchmarkArchive(b *testing.B) {
	dir := b.TempDir()
	now := time.Now().UTC().Truncate(time.Hour)
	values := telemetry.Metrics{}
	for j, k := range keys {
		values[k] = float64(j) + 0.125
	}
	live := snapshot(now.UnixMilli(), values)
	live.GPUs[0].Engines = values
	live.System.Values = values
	for _, archive := range Open("").tiers {
		var prev *frame
		for at := now.UnixMilli() - archive.keep; at <= now.UnixMilli(); at += archive.step {
			live.Time = at
			a := capture(live)
			archive.appendSample(prev, &a, live.GPUs)
			live.Time += 2000
			z := capture(live)
			archive.appendSample(&a, &z, live.GPUs)
			prev = &z
		}
		if !archive.save(dir) {
			b.Fatal("cannot write archive")
		}
	}
	files, err := os.ReadDir(dir)
	if err != nil {
		b.Fatal(err)
	}
	var size int64
	for _, f := range files {
		info, err := f.Info()
		if err != nil {
			b.Fatal(err)
		}
		size += info.Size()
	}
	b.Logf("summary storage %.1f MiB", float64(size)/telemetry.MiB)
	runtime.GC()
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	start := time.Now()
	s := Open(dir)
	b.Log("opening summary files", time.Since(start))
	runtime.GC()
	runtime.ReadMemStats(&after)
	b.Logf("retained summaries %.1f MiB", float64(after.HeapAlloc-before.HeapAlloc)/telemetry.MiB)
	s.dir = ""
	s.Push(live)
	b.ResetTimer()
	for range b.N {
		for _, seconds := range []int{weekSeconds, monthSeconds, yearSeconds} {
			clear(s.cache)
			if _, ok := s.JSON(seconds, 0); !ok {
				b.Fatal("unavailable")
			}
		}
	}
}
