package dashboard

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"pulse.local/monitor/internal/applications"
)

func TestTaskAppRuleScope(t *testing.T) {
	file := filepath.Join(t.TempDir(), "apps.json")
	read := func(row string) (appRules, error) {
		if err := os.WriteFile(file, []byte("["+row+"]"), 0600); err != nil {
			t.Fatal(err)
		}
		return readAppRules(file)
	}
	plain := strings.TrimSuffix(exampleRule, "}")
	for _, mode := range []string{"comfyui", "ollama", "vllm"} {
		rules, err := read(plain + `,"monitor":"` + mode + `"}`)
		if err != nil || len(rules) != 1 {
			t.Fatal(mode, err)
		}
		for _, r := range rules {
			if !r.taskOnly() || r.Monitor != mode || r.Adapter != mode {
				t.Fatal(r)
			}
		}
	}
	for _, id := range []string{"lmstudio", "docker", "blender", "ffmpeg", "comfyui", "vllm", "ollama"} {
		rules, err := read(`{"adapter":"` + id + `","monitor":"process"}`)
		if err != nil || rules[processRuleKey(id)] == nil {
			t.Fatal(id, err)
		}
		if rules, err = read(plain + `,"monitor":"metrics","adapter":"` + id + `"}`); err != nil || len(rules) != 1 {
			t.Fatal(id, err)
		}
	}
	for _, bad := range []string{
		`{"adapter":"arbitrary","monitor":"process"}`, `{"monitor":"process"}`,
		`{"adapter":"ffmpeg","monitor":"process","process":"python"}`,
		`{"adapter":"ffmpeg","monitor":"process","port":8188}`,
		`{"adapter":"blender","monitor":"process"},{"adapter":"blender","monitor":"process"}`,
		plain + `,"monitor":"vllm","adapter":"comfyui"}`, plain + `,"monitor":"docker"}`,
		plain + `,"monitor":"comfyui","path":"/queue"}`, plain + `,"monitor":"ollama","token":"x"}`,
	} {
		if rules, err := read(bad); err == nil || rules != nil {
			t.Fatalf("accepted %s", bad)
		}
	}
}

func TestTaskProcessesRequireAuthorization(t *testing.T) {
	m := testMonitor()
	zero := 0.0
	p := applications.TaskProcess{Adapter: "ffmpeg", PID: 900, Started: 8000, CPU: &zero}
	sample := applications.Sample{Time: 10000, TaskProcesses: []applications.TaskProcess{p, {Adapter: "docker", PID: 901}}}
	if jobs := m.update(sample); len(jobs) != 0 || len(m.taskFacts(10000)) != 0 {
		t.Fatal("process family was not opted in")
	}
	m.rules[processRuleKey("ffmpeg")] = &appIdentity{Adapter: "ffmpeg", Monitor: "process"}
	sample.Time += 4000
	if jobs := m.update(sample); len(jobs) != 0 {
		t.Fatal(jobs)
	}
	rows := m.taskFacts(14000)
	if len(rows) != 1 || rows[0].Adapter != "ffmpeg" || rows[0].Status != "process" || rows[0].Work != nil || rows[0].ID != "" || *rows[0].CPU != 0 || rows[0].RAM != nil {
		t.Fatal(rows)
	}
	if len(m.taskFacts(30000)) != 0 || len(m.taskFacts(10000)) != 0 {
		t.Fatal("stale or future process leaked")
	}
	sample.TaskProcesses = nil
	sample.Time = 18000
	m.update(sample)
	if len(m.taskFacts(18000)) != 0 {
		t.Fatal("stopped process retained")
	}
}

func TestTaskProcessEvidenceAndNoPortGuesses(t *testing.T) {
	m, l := testMonitor(), appFixture()
	l.Port = 8188
	if len(m.sampleForTest(10000, false, l)) != 0 || len(m.taskFacts(10000)) != 0 {
		t.Fatal("guessed Python app from port")
	}
	l.Process = "LM Studio.exe"
	other := l
	other.Port++
	if jobs := m.sampleForTest(14000, false, l, other); len(jobs) != 0 {
		t.Fatal(jobs)
	}
	facts := m.taskFacts(14000)
	if len(facts) != 1 || facts[0].Status != "process" || facts[0].Source != "process" || facts[0].Work != nil {
		t.Fatal(facts)
	}
	m.rules[bindingKey(l)] = &appIdentity{Adapter: "lmstudio", Name: "Not to be published", Protocol: "http"}
	if len(m.sampleForTest(18000, false, l, other)) != 0 {
		t.Fatal("label made a request")
	}
	facts = m.taskFacts(18000)
	if len(facts) != 1 || facts[0].Source != "configured" || facts[0].ID != bindingID(bindingKey(l)) {
		t.Fatal(facts)
	}
}

func TestTaskNumericEvidenceOnly(t *testing.T) {
	for _, tc := range []struct{ mode, text string }{
		{"comfyui", `{"exec_info":{"queue_remaining":-1}}`},
		{"comfyui", `{"exec_info":{"queue_remaining":1,"extra":"private"}}`},
		{"comfyui", `{"exec_info":{"queue_remaining":1}}` + strings.Repeat(" ", 1024)},
		{"comfyui", `{"exec_info":{}}`}, {"comfyui", `{"queue_remaining":3}`},
		{"ollama", `{"version":"v1"}`},
		{"vllm", `{"server_load":"1"}`}, {"vllm", `{"server_load":-1}`}, {"vllm", `{"server_load":null}`},
		{"vllm", `{"server_load":1.5}`}, {"vllm", `{"server_load":1}{}`},
		{"vllm", `{"server_load":9007199254740992}`},
		{"metrics", `{"running":1,"other":"untrusted"}`}, {"metrics", `{"progress":-2}`},
		{"metrics", `{"queued":-1}`}, {"metrics", `{"rxBytes":123}`},
	} {
		if w := readTaskWork(tc.mode, strings.NewReader(tc.text)); w != nil {
			t.Fatalf("accepted %s: %s", tc.mode, tc.text)
		}
	}
}

func TestTaskProbesAreFixedAndVolatile(t *testing.T) {
	for _, tc := range []struct {
		mode, method, path, body, status string
		code                             int
	}{
		{"comfyui", "GET", "/prompt", `{"exec_info":{"queue_remaining":3}}`, "reported", 200},
		{"ollama", "HEAD", "/api/version", "", "health", 200},
		{"ollama", "HEAD", "/api/version", "", "unsupported", 405},
		{"vllm", "GET", "/load", `{"server_load":0}`, "reported", 200},
		{"vllm", "GET", "/load", `{"server_load":9}`, "forbidden", 401},
		{"vllm", "GET", "/load", `{"server_load":0}`, "unavailable", 302},
		{"vllm", "GET", "/load", `{"some":"private"}`, "invalid", 200},
		{"comfyui", "GET", "/prompt", "", "unsupported", 404},
		{"metrics", "GET", "/pulse-metrics", `{"running":0,"queued":1,"progress":50}`, "reported", 200},
	} {
		t.Run(tc.mode+"_"+tc.status, func(t *testing.T) {
			m, l := testMonitor(), appFixture()
			var hits atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				hits.Add(1)
				if r.Method != tc.method || r.URL.RequestURI() != tc.path || len(r.Cookies()) != 0 || r.Header.Get("Authorization") != "" || r.ContentLength > 0 {
					t.Errorf("unexpected request %s %s", r.Method, r.URL)
				}
				w.Header().Set("Location", "/unexpected")
				w.WriteHeader(tc.code)
				_, _ = io.WriteString(w, tc.body)
			}))
			defer server.Close()
			l.Port = server.Listener.Addr().(*net.TCPAddr).Port
			adapter := tc.mode
			if tc.mode == "metrics" {
				adapter = "blender"
			}
			m.rules[bindingKey(l)] = &appIdentity{Name: "example", Protocol: "http", Monitor: tc.mode, Adapter: adapter}
			at := time.Now().UnixMilli()
			jobs := m.sampleForTest(at, false, l)
			if len(jobs) != 1 || m.taskFacts(at)[0].Status != "pending" {
				t.Fatal(jobs)
			}
			m.probe(context.Background(), jobs[0])
			now := time.Now().UnixMilli()
			facts := m.taskFacts(now)
			if len(facts) != 1 || hits.Load() != 1 {
				t.Fatal(facts, hits.Load())
			}
			f := facts[0]
			if f.Code != tc.code || f.Status != tc.status || f.Adapter != adapter || (f.Work != nil) != (f.Status == "reported") {
				t.Fatal(f)
			}
			if f.Work != nil {
				switch tc.mode {
				case "comfyui":
					if *f.Work.Remaining != 3 || f.Work.Queued != nil || f.Work.Running != nil {
						t.Fatal(f.Work)
					}
				case "vllm":
					if *f.Work.Requests != 0 || f.Work.Running != nil {
						t.Fatal(f.Work)
					}
				case "metrics":
					if *f.Work.Running != 0 || *f.Work.Queued != 1 || *f.Work.Progress != 50 {
						t.Fatal(f.Work)
					}
				}
			}
			raw, _ := json.Marshal(f)
			if strings.Contains(string(raw), "private") || strings.Contains(string(raw), "python") || strings.Contains(string(raw), "example") {
				t.Fatalf("leaked fields %s", raw)
			}
			tr := m.tracks[jobs[0].id]
			if tr.live.Probe != nil || tr.points[0].Probe != nil || tr.taskProbe == nil {
				t.Fatal("task check published to public history")
			}
			m.sampleForTest(now+50000, false, l)
			stale := m.taskFacts(now + 50000)
			if len(stale) != 1 || stale[0].Work != nil || stale[0].Status != "stale" {
				t.Fatal(stale)
			}
			l.Started++
			m.sampleForTest(now+55000, false, l)
			if f := m.taskFacts(now + 55000)[0]; f.Work != nil || f.CheckedAt != 0 || f.Status != "pending" {
				t.Fatal("replacement inherited data", f)
			}
		})
	}
}

func TestTaskProbesRequireVerifiedLoopback(t *testing.T) {
	for _, address := range []string{"192.168.1.2", "203.0.113.1", "localhost", "fd00::1", "::1%zone", "0.0.0.0", "::", "127.0.0.1"} {
		m, l := testMonitor(), appFixture()
		l.Address = address
		m.rules[bindingKey(l)] = &appIdentity{Protocol: "http", Monitor: "comfyui"}
		jobs := m.sampleForTest(10000, false, l)
		want := address == "0.0.0.0" || address == "::" || address == "127.0.0.1"
		if want != (len(jobs) == 1) || want && !jobs[0].addr.Addr().IsLoopback() {
			t.Fatalf("unexpected target for %s", address)
		}
		if !want && m.taskFacts(10000)[0].Status != "unverified" {
			t.Fatal(address)
		}
		if jobs := m.sampleForTest(50000, true, l); len(jobs) != 0 || m.taskFacts(50000)[0].Status != "unverified" {
			t.Fatal("partial scope", jobs)
		}
	}
}
