package dashboard

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"pulse.local/monitor/internal/applications"
	"pulse.local/monitor/internal/telemetry"
)

func testMonitor() *Monitor {
	return &Monitor{source: &sampleApps{}, rules: appRules{}, tracks: map[string]*track{}}
}

func appFixture() applications.Listener {
	return applications.Listener{Address: "127.0.0.1", Port: 8002, PID: os.Getpid() + 100, Process: "python.exe", Started: 1000}
}

func (m *Monitor) sampleForTest(at int64, partial bool, listeners ...applications.Listener) []probeJob {
	s := applications.Sample{Time: at, Partial: partial, Listeners: listeners}
	m.source.(*sampleApps).Sample = s
	return m.update(s)
}

func metric[T int | float64](v T) *T { return &v }

func TestClockCorrectionDoesNotKeepFutureOwners(t *testing.T) {
	m, l := testMonitor(), appFixture()
	m.sampleForTest(100000, false, l)
	l.PID++
	m.sampleForTest(90000, false, l)
	tr := m.tracks[bindingID(bindingKey(l))]
	if m.current.Time != 90000 || tr.pid != l.PID || len(tr.events) != 1 || tr.events[0].Kind != "start" {
		t.Fatal("stale owner after clock correction")
	}
}

func TestApplicationHistoryLifecycle(t *testing.T) {
	m, l := testMonitor(), appFixture()
	k := bindingKey(l)
	m.rules[k] = &appIdentity{Name: "Studio", Protocol: "http"}
	id := bindingID(k)
	const t0 = 100 * bucketMS
	l.TreeSize, l.TreeCPU, l.TreeRAM, l.Connections = 1, metric(20.0), metric(300.0), metric(1)
	if len(m.sampleForTest(t0, false, l)) != 0 {
		t.Fatal("a label by itself must not schedule a network request")
	}
	l.TreeCPU, l.TreeRAM, l.Connections = metric(7.0), metric(470.0), metric(9)
	m.sampleForTest(t0+4000, false, l)
	m.sampleForTest(t0+4000, false) // duplicate
	m.sampleForTest(t0+8000, true)
	missing := l
	missing.Process = ""
	m.sampleForTest(t0+12000, false, missing)
	secondOwner := l
	secondOwner.PID++
	m.sampleForTest(t0+16000, false, l, secondOwner)
	tr := m.tracks[id]
	if tr == nil || !tr.online || len(tr.events) != 1 || len(tr.points) != 1 {
		t.Fatalf("partial or ambiguous sample reported a stop: %+v", tr)
	}
	b := tr.points[0]
	if b.Samples != 2 || b.Listening != 2 || b.CPU == nil || *b.CPU != 20 || b.RAM == nil || *b.RAM != 470 ||
		b.Connections == nil || *b.Connections != 9 {
		t.Fatalf("incorrect peak or extra samples: %+v", b)
	}
	m.sampleForTest(t0+bucketMS, false)
	m.sampleForTest(t0+bucketMS+4000, false)
	view := appList{Time: m.at}
	m.annotate(&view)
	if len(view.Stopped) != 1 || view.Stopped[0].ID != id || view.Stopped[0].Name != "Studio" ||
		view.Stopped[0].At != t0+bucketMS || len(tr.events) != 2 || tr.events[1].Kind != "stop" {
		t.Fatalf("expected one stop: %+v, %+v", view.Stopped, tr.events)
	}

	restarted := l
	restarted.Started = t0 + 2*bucketMS // reused PID
	m.sampleForTest(t0+4*bucketMS, false, restarted)
	view = appList{Time: m.at, Listeners: []appBinding{{Listener: restarted}}}
	m.annotate(&view)
	if len(view.Stopped) != 0 || view.Listeners[0].Runtime == nil || view.Listeners[0].Runtime.ID != id {
		t.Fatalf("restart lost the stable binding: %+v", view)
	}
	mux := http.NewServeMux()
	m.appRoutes(mux, Access{}, m.source, m.rules)
	history := func() *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, appRequest("127.0.0.1", "127.0.0.1", "/api/apps/history?id="+id))
		return w
	}
	w := history()
	var report struct {
		Time   int64
		Points []appBin
		Events []appEvent
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &report) != nil || report.Time != m.at ||
		len(report.Events) != 3 || report.Events[2].Kind != "restart" || len(report.Points) != 3 ||
		report.Points[1].Listening != 0 || report.Points[1].CPU != nil || strings.Contains(w.Body.String(), l.Process) {
		t.Fatalf("missing history, invented gap samples, or process identity retained: %s", w.Body.String())
	}
	m.sampleForTest(m.at+dayMS+1, false)
	if history().Code != 404 {
		t.Fatal("expired service history still served")
	}
}

func TestApplicationHistoryMissingTreeCounters(t *testing.T) {
	m, l := testMonitor(), appFixture()
	l.CPU, l.RAM = metric(15.0), metric(234.0)
	m.sampleForTest(bucketMS, false, l)
	l.TreeSize, l.TreeRAM = 2, metric(420.0)
	m.sampleForTest(2*bucketMS, false, l)
	bins := m.tracks[bindingID(bindingKey(l))].points
	if len(bins) != 2 || bins[0].CPU == nil || *bins[0].CPU != 15 || bins[0].RAM == nil || *bins[0].RAM != 234 ||
		bins[1].CPU != nil || bins[1].RAM == nil || *bins[1].RAM != 420 {
		t.Fatalf("lost available root counters or mixed them with a partial tree: %+v", bins)
	}
}

func TestApplicationGPUAttribution(t *testing.T) {
	m, l := testMonitor(), appFixture()
	const at = 10 * bucketMS
	l.TreePIDs = []int{l.PID, l.PID + 1, l.PID + 2}
	l.TreeStarted = []int64{l.Started, at - 2000, at - 500}
	l.TreeSize = len(l.TreePIDs)
	m.ObserveGPU(telemetry.Snapshot{Time: at - 1000, Processes: []telemetry.Process{
		{PID: l.PID, Name: "Python", GPU: metric(30.0), Memory: 256},
		{PID: l.PID + 1, Name: "worker", GPU: metric(45.0), Memory: 512},
		{PID: l.PID + 2, Name: "old", GPU: metric(91.0), Memory: 2048},
		{PID: l.PID + 3, Name: "other", GPU: metric(99.0), Memory: 8192},
	}})
	m.sampleForTest(at, false, l)
	tr := m.tracks[bindingID(bindingKey(l))]
	if tr.live.GPU == nil || *tr.live.GPU != 45 || tr.live.VRAM == nil || *tr.live.VRAM != 768 {
		t.Fatalf("expected peak engine and summed memory of matching processes only: %+v", tr.live)
	}
	l.Started, l.TreePIDs, l.TreeStarted, l.TreeSize = at+10, nil, nil, 0
	m.sampleForTest(at+1000, false, l)
	if tr.live.GPU != nil || tr.live.VRAM != nil {
		t.Fatal("GPU sample from a former owner of the same name was used")
	}
	m.ObserveGPU(telemetry.Snapshot{Time: at + 1100, Processes: []telemetry.Process{{PID: l.PID, Name: "other.exe", GPU: metric(80.0), Memory: 750}}})
	m.sampleForTest(at+2000, false, l)
	if tr.live.GPU != nil || tr.live.VRAM != nil {
		t.Fatal("different executable received GPU counters")
	}
	m.ObserveGPU(telemetry.Snapshot{Time: at + 3000, Processes: []telemetry.Process{{PID: l.PID, Name: l.Process, GPU: metric(80.0), Memory: 750}}})
	m.sampleForTest(at+9000, false, l)
	if tr.live.GPU != nil || tr.live.VRAM != nil {
		t.Fatal("stale GPU sample reused")
	}
}

func TestConfiguredMonitorPriority(t *testing.T) {
	m, l := testMonitor(), appFixture()
	m.rules[bindingKey(l)] = &appIdentity{Name: "Studio", Protocol: "http", Monitor: "head"}
	others := make([]applications.Listener, maxTracks)
	for i := range others {
		others[i] = l
		others[i].Port += i + 1
	}
	m.sampleForTest(bucketMS, false, others...)
	jobs := m.sampleForTest(2*bucketMS, false, append(others, l)...)
	if len(m.tracks) > maxTracks || m.tracks[bindingID(bindingKey(l))] == nil || len(jobs) != 1 {
		t.Fatal("configured monitor crowded out by unconfigured listeners")
	}
}
