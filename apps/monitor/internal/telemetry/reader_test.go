package telemetry

import (
	"encoding/json"
	"os"
	"testing"
	"time"
)

func TestCPUUsage(t *testing.T) {
	if x, ok := cpuUsage(cpuTimes{1, 2, 3}, cpuTimes{6, 8, 7}); !ok || x != 50 {
		t.Fatal(x, ok)
	}
	if _, ok := cpuUsage(cpuTimes{}, cpuTimes{4, 8, 1}); ok {
		t.Fatal("first sample must be missing")
	}
}
func TestHardware(t *testing.T) {
	if os.Getenv("PULSE_HARDWARE_TEST") == "" {
		t.Skip("opt-in hardware check")
	}
	r := New()
	defer r.Close()
	r.Read()
	time.Sleep(1700 * time.Millisecond)
	s := r.Read()
	t.Log("processes", len(s.Processes))
	s.Processes = s.Processes[:min(3, len(s.Processes))]
	b, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	t.Log(string(b))
	if s.System.Total <= 0 || s.Time == 0 {
		t.Fatal("invalid sample")
	}
}
