package dashboard

import (
	"encoding/json"
	"net/http/httptest"
	"testing"
	"testing/fstest"

	"pulse.local/monitor/internal/history"
	"pulse.local/monitor/internal/telemetry"
)

func TestInventorySnapshotVisibilityAndCachePartition(t *testing.T) {
	st := history.Open("")
	st.Push(telemetry.Snapshot{Time: 1234, System: telemetry.System{
		Platform: "windows", Manufacturer: "Local Maker", Model: "Local Workstation", Chassis: "workstation",
		Board:   &telemetry.BoardInfo{Product: "Known board"},
		Modules: []telemetry.MemorySlot{{Model: "Old DIMM", Type: "DDR5", FormFactor: "DIMM", Capacity: 16}},
		Drives:  []telemetry.Drive{{ID: 1, Model: "Old Disk", Bus: "NVMe", Capacity: 1024}},
	}})
	access, err := NewAccess("192.168.234.0/24")
	if err != nil {
		t.Fatal(err)
	}
	handler := (&Monitor{}).Handler(st, fstest.MapFS{}, access, "test")
	for _, tc := range []struct {
		source, header string
		local          bool
	}{
		{localTestIP, "", true}, {testPeerIP, "", false}, {localTestIP, "Forwarded", false},
		{localTestIP, "", true}, {localTestIP, "X-Forwarded-For", false}, {testPeerIP, "", false},
	} {
		req := appRequest(tc.source, localTestIP, "/api/snapshot?range=1h")
		if tc.header != "" {
			req.Header.Set(tc.header, testPeerIP)
		}
		out := httptest.NewRecorder()
		handler.ServeHTTP(out, req)
		var response struct{ Live telemetry.Snapshot }
		if out.Code != 200 || json.Unmarshal(out.Body.Bytes(), &response) != nil {
			t.Fatal(out.Code)
		}
		sys := response.Live.System
		if sys.Board == nil || sys.Board.Product != "Known board" || len(sys.Modules) != 1 || len(sys.Drives) != 1 || sys.Modules[0].Capacity != 16 || sys.Drives[0].Model != "Old Disk" {
			t.Fatal("previously public data changed")
		}
		if (sys.Manufacturer != "") != tc.local || (sys.Model != "") != tc.local || (sys.Chassis != "") != tc.local ||
			(sys.Modules[0].Type != "") != tc.local || (sys.Modules[0].FormFactor != "") != tc.local ||
			(sys.Drives[0].Capacity > 0) != tc.local || (sys.Drives[0].Bus != "") != tc.local {
			t.Fatal("unexpected inventory visibility", tc)
		}
	}
	// Serialize a different range to verify the LAN projection never mutated
	// the store's original module or drive slices.
	if raw, ok := st.SnapshotJSON(300, 0, true); ok {
		var response struct{ Live telemetry.Snapshot }
		if err := json.Unmarshal(raw, &response); err != nil || response.Live.System.Modules[0].Type != "DDR5" || response.Live.System.Drives[0].Bus != "NVMe" {
			t.Fatal("shared sample mutated")
		}
	} else {
		t.Fatal("missing local sample")
	}
}
