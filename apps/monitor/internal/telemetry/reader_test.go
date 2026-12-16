package telemetry

import (
	"encoding/json"
	"os"
	"testing"
	"time"
)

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
