package dashboard

import (
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"pulse.local/monitor/internal/applications"
	"pulse.local/monitor/internal/telemetry"
)

func taskSnapshot(at int64, l applications.Listener) telemetry.Snapshot {
	return telemetry.Snapshot{Time: at,
		GPUs: []telemetry.GPU{
			{Index: 1, Name: "B", Values: telemetry.Metrics{"power": 0}},
			{Index: 0, Name: "A", Values: telemetry.Metrics{"power": 90}},
			{Index: 2, Name: "C", Values: telemetry.Metrics{}},
		},
		Processes: []telemetry.Process{
			{PID: l.PID, Name: l.Process, GPU: metric(12.0), Memory: 512},
			{PID: l.PID + 1, Name: l.Process, GPU: metric(98.0), Memory: 2048},
		},
	}
}

func TestTaskPeriodIndependentRunningEvidence(t *testing.T) {
	m, l := testMonitor(), appFixture()
	l.CPU, l.RAM = metric(0.0), metric(512.0)
	key := bindingKey(l)
	m.rules[key] = &appIdentity{Protocol: "http", Monitor: "metrics", Adapter: "ffmpeg"}
	m.sampleForTest(10000, false, l)
	tr := m.tracks[bindingID(key)]
	report := func(at int64, running int) {
		tr.taskProbe = &webCheck{Time: at, Code: 200, Task: &taskWork{Running: metric(running)}}
	}
	report(11000, 1)
	for at := int64(10000); at <= 46000; at += 2000 {
		g := taskSnapshot(at, l)
		if at == 18000 {
			g.Processes[0].Memory = 1536
			g.Processes[0].GPU = metric(43.0)
		}
		m.ObserveGPU(g)
		if at == 10000 || (at-10000)%4000 != 0 {
			continue
		}
		if at == 22000 {
			l.CPU = metric(63.0)
		} else {
			l.CPU = metric(0.0)
		}
		if at == 46000 {
			report(43000, 1)
		}
		m.sampleForTest(at, false, l)
		view := m.taskView(at)
		if len(view.Current) != 1 || view.Current[0].Period == nil {
			t.Fatalf("missing at %d: %+v", at, view)
		}
		p := view.Current[0].Period
		if p.Kind != "work" || p.Start != 11000 {
			t.Fatal(p)
		}
		if at < 46000 && (p.Seconds != 0 || len(p.Cards) != 0) {
			t.Fatal("reused one probe as elapsed work", p)
		}
	}
	p := m.taskView(46000).Current[0].Period
	if p.End != 43000 || p.Seconds != 32 || *p.CPUPeak != 63 || *p.RAMPeak != 512 || *p.GPUPeak != 43 || *p.VRAMPeak != 1536 {
		t.Fatal(p)
	}
	if len(p.Cards) != 3 || p.Cards[0].Index != 0 || p.Cards[0].Seconds != 32 || math.Abs(*p.Cards[0].Wh-.8) > 1e-9 ||
		p.Cards[1].Seconds != 32 || *p.Cards[1].Wh != 0 || p.Cards[2].Seconds != 0 || p.Cards[2].Wh != nil {
		t.Fatal("wrong board power coverage", p.Cards)
	}
	report(48000, 0)
	l.CPU = metric(85.0)
	m.sampleForTest(50000, false, l)
	final := m.taskView(50000)
	if final.Current[0].Period != nil || len(final.Recent) != 1 || final.Recent[0].End != 43000 || final.Recent[0].Seconds != 32 {
		t.Fatal("idle report billed or active work lost", final)
	}
	// No other listener or renamed rule may inherit an authorized history.
	m.rules[key].Adapter = "docker"
	if v := m.taskView(50000); len(v.Recent) != 0 || len(v.Current) != 1 || v.Current[0].Work != nil || v.Current[0].Status != "unverified" {
		t.Fatal("adapter changed without clearing private windows", v)
	}
	delete(m.rules, key)
	if v := m.taskView(50000); len(v.Current) != 0 || len(v.Recent) != 0 {
		t.Fatal("revoked data displayed", v)
	}
}

func TestTaskPeriodGenerationAndActivity(t *testing.T) {
	m, l := testMonitor(), appFixture()
	l.Process = "Blender.exe"
	l.CPU = metric(7.0)
	m.sampleForTest(10000, false, l)
	m.ObserveGPU(taskSnapshot(10000, l))
	g := taskSnapshot(12000, l)
	g.Processes[0].Started = l.Started + 1
	g.Processes[0].GPU = metric(99.0)
	m.ObserveGPU(g)
	g = taskSnapshot(14000, l)
	g.Processes[0].GPU = metric(0.0)
	g.Processes[0].Memory = 0
	g.Processes[0].MemoryKnown = true
	m.ObserveGPU(g)
	m.sampleForTest(14000, false, l)
	row := m.taskView(14000).Current[0]
	p := row.Period
	if p == nil || p.Kind != "activity" || p.Seconds != 4 || *p.GPUPeak != 12 || *p.VRAMPeak != 512 ||
		*row.GPU != 0 || *row.VRAM != 0 || p.RAMPeak != nil || len(p.Cards) != 3 || p.Cards[0].Seconds != 4 {
		t.Fatal(row, p)
	}
	// A future PDH reading must not cross a process restart.
	g = taskSnapshot(16000, l)
	g.Processes[0].GPU = metric(87.0)
	m.ObserveGPU(g)
	l.Started = 15500
	m.sampleForTest(18000, false, l)
	v := m.taskView(18000)
	if len(v.Recent) != 1 || v.Recent[0].End != 14000 || *v.Recent[0].GPUPeak != 12 ||
		v.Current[0].Period.Start != 18000 || v.Current[0].Period.GPUPeak != nil || v.Current[0].GPU != nil {
		t.Fatal("PID reuse", v)
	}
	l.Started = 0
	m.sampleForTest(22000, false, l)
	if m.taskView(22000).Current[0].Period != nil {
		t.Fatal("unverified generation accumulated time")
	}
}

func TestTaskPeriodBackgroundAndGap(t *testing.T) {
	m, l := testMonitor(), appFixture()
	m.rules[bindingKey(l)] = &appIdentity{Monitor: "comfyui", Protocol: "http", Adapter: "comfyui"}
	m.sampleForTest(10000, false, l)
	tr := m.tracks[bindingID(bindingKey(l))]
	tr.taskProbe = &webCheck{Time: 11000, Code: 200, Task: &taskWork{Remaining: metric(4)}}
	m.sampleForTest(14000, false, l)
	if f := m.taskView(14000).Current[0]; f.Work == nil || f.Period != nil {
		t.Fatal("combined count inferred execution", f)
	}
	l.CPU = metric(5.0)
	m.sampleForTest(18000, false, l)
	m.sampleForTest(22000, false, l)
	m.sampleForTest(42000, false, l)
	view := m.taskView(42000)
	if len(view.Recent) != 1 || view.Recent[0].Seconds != 4 || view.Recent[0].Kind != "activity" || view.Current[0].Period.Start != 42000 {
		t.Fatal("bridged gap", view)
	}
	view = m.taskView(59000)
	if !view.Partial || len(view.Current) != 0 || len(view.Recent) != 1 {
		t.Fatal("stale row", view)
	}
	if len(m.taskView(59000+dayMS).Recent) != 0 {
		t.Fatal("expired rows")
	}
}

func TestTaskCardEnergyBreaks(t *testing.T) {
	var b taskBook
	b.windows = map[int]*taskWindow{5: {}}
	for _, at := range []int64{10000, 12000, 14000, 16000, 22000, 24000} {
		g := taskSnapshot(at, applications.Listener{})
		g.Processes = nil
		if at == 14000 {
			delete(g.GPUs[1].Values, "power")
		}
		if at == 24000 {
			g.GPUs[0].Name = "replacement"
		}
		b.observeGPU(g, nil)
	}
	p := taskPeriod{Start: 11000, End: 13000}
	p.integrate(b.frames)
	p.End = 23500
	p.integrate(b.frames)
	p.integrate(b.frames)
	if len(p.Cards) != 3 || p.Cards[0].Seconds != 2.5 || math.Abs(*p.Cards[0].Wh-.0625) > 1e-9 {
		t.Fatal(p.Cards)
	}
	p.End = 24000
	p.integrate(b.frames)
	if p.Cards[1].Wh != nil || p.Cards[1].Seconds != 0 || p.Cards[0].Seconds != 3 {
		t.Fatal("identity changed", p.Cards)
	}
}

func TestTaskPeriodBounds(t *testing.T) {
	var book taskBook
	fact := taskFact{PID: 19, Source: "process", Started: 1000, Adapter: "ffmpeg", CPU: metric(10.0)}
	now := int64(10000)
	for range maxTaskRecent + 6 {
		for range 2 {
			fact.At = now
			book.observe(now, []taskFact{fact}, nil)
			now += 4000
		}
		book.observe(now, nil, nil)
		now += 4000
	}
	if len(book.recent) != maxTaskRecent || book.recent[0].End < book.recent[1].End {
		t.Fatal("bad retention")
	}
	for range 120 {
		fact.At = now
		book.observe(now, []taskFact{fact}, nil)
		book.observeGPU(telemetry.Snapshot{Time: now}, nil)
		now += 1000
	}
	if len(book.frames) > maxTaskFrames || len(book.windows[19].samples) > maxTaskSamples {
		t.Fatal("unbounded buffers")
	}
}

func TestTasksAPIIsReadOnlyLocal(t *testing.T) {
	m, l := testMonitor(), appFixture()
	l.Process = "ffmpeg.exe"
	l.CPU = metric(13.0)
	m.sampleForTest(time.Now().UnixMilli()-500, false, l)
	mux := http.NewServeMux()
	m.appRoutes(mux, Access{}, m.source, m.rules)
	run := func(r *http.Request, want int) string {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%d: %s", w.Code, w.Body)
		}
		return w.Body.String()
	}
	local := func() *http.Request { return appRequest(localTestIP, localTestIP, "/api/tasks") }
	var view taskReport
	body := run(local(), 200)
	if json.Unmarshal([]byte(body), &view) != nil || view.Recent == nil || len(view.Current) != 1 || view.Current[0].PID != l.PID || !strings.Contains(body, `"cards":[]`) || strings.Contains(body, ".exe") || strings.Contains(body, "127.0.0.1") {
		t.Fatal(body)
	}
	run(appRequest(testPeerIP, localTestIP, "/api/tasks"), 403)
	run(appRequest(localTestIP, localTestIP, "/api/tasks?host=peer"), 400)
	forwarded := local()
	forwarded.Header.Set("Via", "localhost")
	run(forwarded, 403)
	post := local()
	post.Method = "POST"
	run(post, 405)
}
