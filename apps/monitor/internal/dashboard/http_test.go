package dashboard

import (
	"net/http/httptest"
	"pulse.local/monitor/internal/history"
	"pulse.local/monitor/internal/telemetry"
	"testing"
	"testing/fstest"
)

func TestAccess(t *testing.T) {
	a, err := NewAccess("192.168.0.0/24")
	if err != nil {
		t.Fatal(err)
	}
	s := history.Open("")
	s.Push(telemetry.Snapshot{Time: 123})
	h := Handler(s, fstest.MapFS{"index.html": &fstest.MapFile{Data: []byte("hello")}}, a, "test")
	for _, test := range []struct {
		from, host, path, method string
		want                     int
	}{
		{"192.168.0.21", "192.168.0.49", "/", "GET", 200},
		{"127.0.0.1", "localhost", "/api/health", "GET", 200},
		{"192.168.0.21", "192.168.0.49", "/api/snapshot?range=1h", "GET", 200},
		{"192.168.0.21", "192.168.0.49", "/api/snapshot?range=bad", "GET", 400},
		{"192.168.0.21", "192.168.0.49", "/api/snapshot", "POST", 405},
		{"192.168.1.2", "192.168.0.49", "/api/snapshot", "GET", 403},
		{"127.0.0.1", "untrusted.invalid", "/api/snapshot", "GET", 403},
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
