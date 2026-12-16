package dashboard

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"

	"pulse.local/monitor/internal/applications"
)

func appRequest(client, server, path string) *http.Request {
	r := httptest.NewRequest("GET", "http://"+server+":9610"+path, nil)
	r.RemoteAddr = net.JoinHostPort(client, "39000")
	return r.WithContext(context.WithValue(r.Context(), http.LocalAddrContextKey, &net.TCPAddr{IP: net.ParseIP(server), Port: 9610}))
}

func TestApplicationsAddresses(t *testing.T) {
	access, _ := NewAccess("192.168.1.0/24")
	sample := applications.Sample{}
	for _, a := range []string{"127.0.0.1", "::1", "0.0.0.0", "::", "192.168.1.2", "10.1.0.2", "fe80::2%7"} {
		sample.Listeners = append(sample.Listeners, applications.Listener{Address: a, Port: 8080, PID: 876, Started: 11})
	}
	sample.Listeners = append(sample.Listeners, applications.Listener{Address: "0.0.0.0", Port: 9610, PID: os.Getpid(), Started: 8})
	for _, tc := range []struct {
		client, server string
		want           []string
		local          bool
	}{
		{"192.168.1.3", "192.168.1.2", []string{"", "", "192.168.1.2", "", "192.168.1.2", "", "", "192.168.1.2"}, false},
		{"127.0.0.1", "127.0.0.1", []string{"127.0.0.1", "::1", "127.0.0.1", "::1", "192.168.1.2", "10.1.0.2", "", "127.0.0.1"}, true},
	} {
		r := appRequest(tc.client, tc.server, "/api/apps")
		r.Header.Set("X-Forwarded-For", "127.0.0.1")
		v := appView(r, access, sample)
		if v.Local != tc.local || len(v.Listeners) != len(tc.want) {
			t.Fatal(v)
		}
		for i, row := range v.Listeners {
			if row.Target != tc.want[i] || (row.Check != "") != (tc.local && i < 4) || row.Current != (i == 7) {
				t.Errorf("%s row %d: %+v", tc.client, i, row)
			}
		}
	}
}

type sampleApps struct{ applications.Sample }

func (s *sampleApps) Snapshot() (applications.Sample, error) { return s.Sample, nil }
func (s *sampleApps) Refresh() (applications.Sample, error)  { return s.Sample, nil }

func TestSelectedLocalWebCheck(t *testing.T) {
	var hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.Method != "HEAD" || r.URL.Path != "/" || len(r.Cookies()) > 0 || r.Header.Get("Authorization") != "" {
			t.Error("unexpected request")
		}
		w.Header().Set("Location", "/other")
		w.WriteHeader(302)
	}))
	defer server.Close()
	f := &sampleApps{applications.Sample{Listeners: []applications.Listener{{PID: 431, Port: server.Listener.Addr().(*net.TCPAddr).Port, Started: 30, Address: "127.0.0.1"}}}}
	access, _ := NewAccess("192.168.1.0/24")
	mux := http.NewServeMux()
	(&Monitor{}).appRoutes(mux, access, f, nil)
	req := appRequest("127.0.0.1", "127.0.0.1", "/api/apps")
	result := httptest.NewRecorder()
	mux.ServeHTTP(result, req)
	var res appList
	if json.Unmarshal(result.Body.Bytes(), &res) != nil || len(res.Listeners) != 1 || hits.Load() != 0 {
		t.Fatal("listing must be passive")
	}
	key := res.Listeners[0].Check
	check := func(client, token, protocol, query string, want int) {
		t.Helper()
		r := appRequest(client, "127.0.0.1", "/api/apps/check"+query)
		r.Header.Set("X-Pulse-Binding", token)
		r.Header.Set("X-Pulse-Web", protocol)
		r.Header.Set("Authorization", "not-forwarded")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("status %d want %d: %s", w.Code, want, w.Body.String())
		}
		if want == 200 && !strings.Contains(w.Body.String(), `"code":302`) {
			t.Fatal(w.Body.String())
		}
	}
	check("192.168.1.9", key, "http", "", 403)
	check("127.0.0.1", key, "http", "?port=8080", 400)
	check("127.0.0.1", key, "other", "", 400)
	check("127.0.0.1", key, "http", "", 200)
	f.Listeners[0].Started++
	check("127.0.0.1", key, "http", "", 409)
	if hits.Load() != 1 {
		t.Fatal("only the explicitly selected listener may be checked once")
	}
}
