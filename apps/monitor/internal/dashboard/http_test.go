package dashboard

import (
	"encoding/json"
	"net/http/httptest"
	"pulse.local/monitor/internal/history"
	"pulse.local/monitor/internal/telemetry"
	"testing"
	"testing/fstest"
)

func TestEnergyEndpoint(t *testing.T) {
	store := history.Open("")
	for _, at := range []int64{1000, 3000, 5000} {
		store.Push(telemetry.Snapshot{Time: at, GPUs: []telemetry.GPU{{Name: "test", Values: telemetry.Metrics{"power": 900}}}})
	}
	a, _ := NewAccess("")
	req := httptest.NewRequest("GET", "http://localhost/api/energy?from=1000&to=5000&gpu=0", nil)
	req.RemoteAddr = "127.0.0.1:52000"
	out := httptest.NewRecorder()
	(&Monitor{}).Handler(store, fstest.MapFS{}, a, "test").ServeHTTP(out, req)
	var result struct{ EnergyWh float64 }
	if out.Code != 200 || json.Unmarshal(out.Body.Bytes(), &result) != nil || result.EnergyWh != 1 {
		t.Fatalf("%d: %s", out.Code, out.Body.String())
	}
}

func TestAccess(t *testing.T) {
	a, err := NewAccess("192.168.0.0/24")
	if err != nil {
		t.Fatal(err)
	}
	s := history.Open("")
	s.Push(telemetry.Snapshot{Time: 123})
	h := (&Monitor{}).Handler(s, fstest.MapFS{"index.html": &fstest.MapFile{Data: []byte("hello")}}, a, "test")
	for _, test := range []struct {
		from, host, path, method string
		want                     int
	}{
		{"192.168.0.21", "192.168.0.49", "/", "GET", 200},
		{"127.0.0.1", "localhost", "/api/health", "GET", 200},
		{"192.168.0.21", "192.168.0.49", "/api/snapshot?range=1h", "GET", 200},
		{"192.168.0.21", "192.168.0.49", "/api/snapshot?range=7d", "GET", 200},
		{"192.168.0.21", "192.168.0.49", "/api/snapshot?range=30d", "GET", 200},
		{"192.168.0.21", "192.168.0.49", "/api/snapshot?range=1y", "GET", 200},
		{"192.168.0.21", "192.168.0.49", "/api/devices", "GET", 200},
		{"192.168.1.2", "192.168.0.49", "/api/devices", "GET", 403},
		{"192.168.1.2", "192.168.0.49", "/api/apps/history?id=1", "GET", 403},
		{"192.168.0.21", "192.168.0.49", "/api/snapshot?range=bad", "GET", 400},
		{"192.168.0.21", "192.168.0.49", "/api/snapshot", "POST", 405},
		{"192.168.1.2", "192.168.0.49", "/api/snapshot", "GET", 403},
		{"127.0.0.1", "untrusted.invalid", "/api/snapshot", "GET", 403},
		{"127.0.0.1", "localhost", "/api/energy?from=1&to=20&gpu=-1", "GET", 400},
		{"127.0.0.1", "localhost", "/api/energy?from=1&to=86400002&gpu=0", "GET", 400},
		{"127.0.0.1", "localhost", "/api/energy?from=9&to=4&gpu=0", "GET", 400},
		{"127.0.0.1", "localhost", "/api/energy?from=1&to=20&gpu=0", "GET", 404},
		{"192.168.1.2", "192.168.0.49", "/api/energy?from=1&to=4&gpu=0", "GET", 403},
	} {
		r := httptest.NewRequest(test.method, "http://"+test.host+":9610"+test.path, nil)
		r.RemoteAddr = test.from + ":52345"
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != test.want {
			t.Error(test, w.Code)
		}
	}
	if _, err = NewAccess("0.0.0.0/0"); err == nil {
		t.Fatal("public prefix accepted")
	}
}
