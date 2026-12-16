package dashboard

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"pulse.local/monitor/internal/applications"
)

func TestProbeRuleModes(t *testing.T) {
	path := filepath.Join(t.TempDir(), "apps.json")
	for _, mode := range []string{"head", "get", "metrics", "post", "http://localhost/", "GET"} {
		rule := strings.TrimSuffix(exampleRule, "}") + `,"monitor":"` + mode + `"}`
		if err := os.WriteFile(path, []byte("["+rule+"]"), 0600); err != nil {
			t.Fatal(err)
		}
		rules, err := readAppRules(path)
		supported := mode == "head" || mode == "get" || mode == "metrics"
		if supported != (err == nil) {
			t.Fatalf("unexpected handling of %s: %v", mode, err)
		}
		for _, r := range rules {
			if r.Monitor != mode {
				t.Errorf("mode lost: %+v", r)
			}
		}
	}
}

func TestProbeTargetScope(t *testing.T) {
	for _, tc := range []struct{ bind, want string }{
		{"0.0.0.0", "127.0.0.1"}, {"::", "::1"}, {"127.0.0.2", "127.0.0.2"}, {"192.168.1.2", "192.168.1.2"},
		{"::ffff:127.0.0.1", "127.0.0.1"}, {"fd00::2", "fd00::2"}, {"203.0.113.1", ""}, {"fe80::12%9", ""}, {"localhost", ""},
	} {
		l := appFixture()
		l.Address = tc.bind
		got, ok := probeTarget(l, []applications.Listener{l})
		if (tc.want != "") != ok || ok && (got.Addr().String() != tc.want || int(got.Port()) != l.Port) {
			t.Errorf("binding %q got %v %t", tc.bind, got, ok)
		}
	}
	wild, exact := appFixture(), appFixture()
	wild.Address = "0.0.0.0"
	exact.PID++
	for _, row := range []applications.Listener{wild, exact} {
		if _, ok := probeTarget(row, []applications.Listener{wild, exact}); ok {
			t.Fatal("ambiguous port accepted")
		}
	}
}

func TestConfiguredProbeLimits(t *testing.T) {
	m, l := testMonitor(), appFixture()
	m.rules[bindingKey(l)] = &appIdentity{Name: "Studio", Protocol: "http", Monitor: "head"}
	noStart, self := l, l
	noStart.Started = 0
	self.PID = os.Getpid()
	if len(m.sampleForTest(10000, true, l)) != 0 || len(m.sampleForTest(14000, false, noStart)) != 0 ||
		len(m.sampleForTest(18000, false, self)) != 0 {
		t.Fatal("probe scheduled on partial, unknown or dashboard-owned process")
	}
	if len(m.sampleForTest(22000, false, l)) != 1 || len(m.sampleForTest(50000, false, l)) != 0 ||
		len(m.sampleForTest(54000, false, l)) != 1 {
		t.Fatal("unexpected configured monitor interval")
	}
	m = testMonitor()
	listeners := make([]applications.Listener, 7)
	for i := range listeners {
		listeners[i] = l
		listeners[i].Port += i
		m.rules[bindingKey(listeners[i])] = &appIdentity{Name: "Studio", Protocol: "http", Monitor: "get"}
	}
	if len(m.sampleForTest(10000, false, listeners...)) != 4 || len(m.sampleForTest(14000, false, listeners...)) != 3 {
		t.Fatal("unbounded batch or pending monitors lost")
	}
}

func TestProbeMethodsAndMetrics(t *testing.T) {
	const good = `{"running":1,"queued":0,"progress":78.25,"completed":33,"lastSeconds":17.5,"rxBytes":123,"txBytes":456,"note":"private task description"}`
	for _, tc := range []struct {
		name, mode, method, path, body string
		status                         int
		valid                          bool
	}{
		{"redirect", "head", "HEAD", "/", "", 302, false},
		{"root", "get", "GET", "/", good, 200, false},
		{"valid", "metrics", "GET", "/pulse-metrics", good, 200, true},
		{"status", "metrics", "GET", "/pulse-metrics", good, 500, false},
		{"too big", "metrics", "GET", "/pulse-metrics", good + strings.Repeat(" ", 8192), 200, false},
		{"unknown", "metrics", "GET", "/pulse-metrics", `{"note":"private task description"}`, 200, false},
		{"negative", "metrics", "GET", "/pulse-metrics", `{"queued":-1}`, 200, false},
		{"out of range", "metrics", "GET", "/pulse-metrics", `{"progress":101}`, 200, false},
		{"invalid bytes", "metrics", "GET", "/pulse-metrics", `{"txBytes":-1}`, 200, false},
		{"multiple values", "metrics", "GET", "/pulse-metrics", good + "{}", 200, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var hits atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				hits.Add(1)
				if r.Method != tc.method || r.URL.RequestURI() != tc.path || len(r.Cookies()) != 0 || r.Header.Get("Authorization") != "" {
					t.Errorf("unexpected probe request %s %s", r.Method, r.URL)
				}
				w.Header().Set("Location", "/ignored")
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, tc.body)
			}))
			defer server.Close()
			addr := netip.MustParseAddrPort(server.Listener.Addr().String())
			j := probeJob{rule: appIdentity{Protocol: "http", Monitor: tc.mode}, addr: addr}
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			got := j.check(ctx)
			if hits.Load() != 1 || got.Time <= 0 || got.Code != tc.status || (got.Work != nil) != tc.valid || got.Latency < 0 {
				t.Fatalf("unexpected result %+v, hits=%d", got, hits.Load())
			}
			if w := got.Work; w != nil {
				raw, err := json.Marshal(w)
				if err != nil || strings.Contains(string(raw), "private") || w.Queued == nil || *w.Queued != 0 ||
					w.Progress == nil || *w.Progress != 78.25 || w.RxBytes == nil || *w.RxBytes != 123 || w.TxBytes == nil || *w.TxBytes != 456 {
					t.Fatalf("numeric metrics lost or extra content retained: %s", raw)
				}
			}
		})
	}
}

func TestProbeOwnershipBeforeAndAfterRequest(t *testing.T) {
	for _, phase := range []string{"unchanged", "before", "during"} {
		t.Run(phase, func(t *testing.T) {
			m, l := testMonitor(), appFixture()
			at := time.Now().UnixMilli()
			var hits atomic.Int32
			replacement := func() applications.Sample {
				newOwner := l
				newOwner.Started++
				return applications.Sample{Time: at + 4000, Listeners: []applications.Listener{newOwner}}
			}
			server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				hits.Add(1)
				if phase == "during" {
					m.update(replacement())
				}
				w.WriteHeader(204)
			}))
			l.Port = server.Listener.Addr().(*net.TCPAddr).Port
			m.rules[bindingKey(l)] = &appIdentity{Name: "Studio", Protocol: "http", Monitor: "head"}
			server.Start()
			defer server.Close()
			jobs := m.sampleForTest(at, false, l)
			if len(jobs) != 1 {
				t.Fatalf("jobs=%v", jobs)
			}
			if phase == "before" {
				m.source.(*sampleApps).Sample = replacement()
			}
			m.probe(context.Background(), jobs[0])
			m.mu.RLock()
			defer m.mu.RUnlock()
			tr := m.tracks[jobs[0].id]
			if phase == "unchanged" {
				if hits.Load() != 1 || tr.live.Probe == nil || tr.live.Probe.Code != 204 || tr.points[0].Probe == nil {
					t.Fatal("probe missing from current or historical data")
				}
			} else if (phase == "before" && hits.Load() != 0) || (phase == "during" && hits.Load() != 1) ||
				tr.live.Probe != nil || tr.points[0].Probe != nil {
				t.Fatal("stale binding contacted or stale result applied")
			}
		})
	}
}

func TestProbeResponseTransitions(t *testing.T) {
	m, l := testMonitor(), appFixture()
	var attempts atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Simulate an application that accepts connections but does not
		// return HTTP responses for two consecutive checks.
		if n := attempts.Add(1); n == 2 || n == 3 {
			panic(http.ErrAbortHandler)
		}
		w.WriteHeader(204)
	}))
	defer server.Close()
	l.Port = server.Listener.Addr().(*net.TCPAddr).Port
	m.rules[bindingKey(l)] = &appIdentity{Name: "Studio", Protocol: "http", Monitor: "head"}
	start := time.Now().UnixMilli() - 3*bucketMS
	for i, code := range []int{204, 0, 0, 204} {
		jobs := m.sampleForTest(start+int64(i)*bucketMS, false, l)
		if len(jobs) != 1 {
			t.Fatalf("check %d not scheduled", i)
		}
		m.probe(context.Background(), jobs[0])
		tr := m.tracks[jobs[0].id]
		if !tr.online || tr.live.Probe == nil || tr.live.Probe.Code != code {
			t.Fatalf("listener state confused with HTTP response: %+v", tr.live)
		}
	}
	tr := m.tracks[bindingID(bindingKey(l))]
	if len(tr.events) != 3 || tr.events[1].Kind == "stop" || tr.events[2].Kind != "response" {
		t.Fatalf("expected one response failure and one recovery: %+v", tr.events)
	}
}
