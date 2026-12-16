package telemetry

import (
	"testing"
	"time"
)

func TestInventoryWindowsMapping(t *testing.T) {
	for code, want := range map[int]string{0: "", 1: "desktop", 2: "mobile", 3: "workstation", 4: "server", 5: "server", 6: "", 7: "server", 8: ""} {
		if systemClass(code) != want {
			t.Errorf("invalid system class %d", code)
		}
	}
	for _, v := range []struct {
		kind, form    int
		memory, shape string
	}{{34, 8, "DDR5", "DIMM"}, {35, 12, "LPDDR5", "SO-DIMM"}, {26, 8, "DDR4", "DIMM"}, {0, 0, "", ""}, {999, 12, "", "SO-DIMM"}} {
		if tech, form := memoryTechnology(v.kind, v.form); tech != v.memory || form != v.shape {
			t.Error(tech, form)
		}
	}
	for code, want := range map[uint32]string{0: "", 7: "USB", 10: "SAS", 11: "SATA", 17: "NVMe", 255: ""} {
		if storageBus(code) != want {
			t.Errorf("invalid bus %d", code)
		}
	}
}

func TestInventoryWindowsMetadataUsesCompletedProbeOnly(t *testing.T) {
	pending := make(chan metadataResult, 1)
	m := hostMetadata{pending: pending}
	sys := System{}
	now := time.Unix(123, 0)
	m.apply(&sys, now)
	if sys.Model != "" || m.pending != pending {
		t.Fatal("unexpected synchronous fallback")
	}
	pending <- metadataResult{manufacturer: "test", model: "device", chassis: "mobile", modules: []MemorySlot{{FormFactor: "DIMM", Type: "DDR5", Capacity: 32}}}
	m.apply(&sys, now.Add(time.Second))
	if sys.Manufacturer != "test" || sys.Model != "device" || sys.Chassis != "mobile" || len(sys.Modules) != 1 || sys.Modules[0].Type != "DDR5" || m.pending != nil {
		t.Fatal(sys)
	}
}
