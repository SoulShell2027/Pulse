package telemetry

import "testing"

func TestCPUUsage(t *testing.T) {
	if x, ok := cpuUsage(cpuTimes{1, 2, 3}, cpuTimes{6, 8, 7}); !ok || x != 50 {
		t.Fatal(x, ok)
	}
	if _, ok := cpuUsage(cpuTimes{}, cpuTimes{4, 8, 1}); ok {
		t.Fatal("first sample must be missing")
	}
}
