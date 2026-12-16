package dashboard

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

func TestPeerConfig(t *testing.T) {
	acl, _ := NewAccess("192.168.1.0/24")
	path := filepath.Join(t.TempDir(), "devices.json")
	for _, tc := range []struct {
		raw  string
		want bool
	}{
		{"null", false}, {"[]", true}, {`["192.168.1.22:9610"]`, true}, {`["192.168.1.5:0"]`, false},
		{`["192.168.1.5:9610","192.168.1.5:9610"]`, false},
		{`["http://192.168.1.5:9610/"]`, false}, {`["example.org:9610"]`, false},
		{`["127.0.0.1:9610"]`, false}, {`["10.0.0.1:9610"]`, false}, {`["8.8.8.8:9610"]`, false},
	} {
		if err := os.WriteFile(path, []byte(tc.raw), 0600); err != nil {
			t.Fatal(err)
		}
		_, err := (deviceConfig{path: path + ".managed", legacy: path, prefix: acl.prefix}).read()
		if (err == nil) != tc.want {
			t.Errorf("unexpected acceptance %s: %v", tc.raw, err)
		}
	}
}

func TestPeerSummary(t *testing.T) {
	var calls atomic.Int32
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != "GET" || r.Header.Get("Cookie") != "" || r.Header.Get("Authorization") != "" {
			t.Errorf("unexpected peer request")
		}
		switch r.URL.RequestURI() {
		case "/api/health":
			w.Write([]byte(`{"app":"pulse","version":"4.2.4"}`))
		case "/api/snapshot?range=5m&gpu=0":
			w.Write([]byte(`{"live":{"time":100,"system":{"name":"peer","values":{"cpu":0},"adapters":["private"]},"gpus":[{"index":1,"name":"GPU","values":{"gpu":25,"vram":3,"free":4,"thermal":1,"powerBrake":0}}],"processes":[{"name":"private.exe"}]},"history":{"points":["private"]}}`))
		default:
			t.Errorf("unexpected path %s", r.URL)
		}
	}))
	defer s.Close()
	peer := netip.MustParseAddrPort(s.Listener.Addr().String())
	d := deviceList{targets: []deviceTarget{{Address: peer}}, fetch: fetchPeer}
	for i := 0; i < 2; i++ {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("GET", "/api/devices", nil)
		r.Header.Set("Cookie", "token=private")
		r.Header.Set("Authorization", "private")
		d.serve(w, r)
		var res struct{ Devices []deviceReport }
		if w.Code != 200 || strings.Contains(w.Body.String(), "private") || json.Unmarshal(w.Body.Bytes(), &res) != nil || len(res.Devices) != 1 || res.Devices[0].Live == nil || *res.Devices[0].Live.System.Values.CPU != 0 || *res.Devices[0].Live.GPUs[0].Values.Load != 25 {
			t.Fatal(w.Body)
		}
		v := res.Devices[0].Live.GPUs[0].Values
		if v.Thermal == nil || *v.Thermal != 1 || v.PowerBrake == nil || *v.PowerBrake != 0 {
			t.Fatal("missing peer limit flags")
		}
		if free := v.Free; free == nil || *free != 4 {
			t.Fatalf("incorrect available VRAM in peer summary: %s", w.Body)
		}
	}
	w := httptest.NewRecorder()
	d.serve(w, httptest.NewRequest("GET", "/api/devices?host=127.0.0.1", nil))
	if w.Code != 400 || calls.Load() != 2 {
		t.Fatal(w.Code, calls.Load())
	}
}

func TestPeerRejectsRedirectOrNonPulse(t *testing.T) {
	for _, code := range []int{200, 302} {
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			w.Header().Set("Location", "/redirected")
			w.WriteHeader(code)
			w.Write([]byte(`{"app":"test"}`))
		}))
		result := fetchPeer(t.Context(), netip.MustParseAddrPort(srv.Listener.Addr().String()))
		srv.Close()
		if result.Live != nil || calls.Load() != 1 {
			t.Fatal(result)
		}
	}
}
