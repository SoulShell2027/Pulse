package dashboard

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"pulse.local/monitor/internal/history"
	"pulse.local/monitor/internal/telemetry"
)

func reportStart() int64 {
	return time.Date(2026, 12, 17, 0, 0, 0, 0, time.Local).UnixMilli()
}

func TestAppDailyClipAndDiscontinuities(t *testing.T) {
	m, l := testMonitor(), appFixture()
	t0 := reportStart()
	l.CPU = metric(10.0)
	m.sampleForTest(t0-8000, false, l)
	m.sampleForTest(t0-4000, false, l)
	m.sampleForTest(t0+1000, false, l)
	l.CPU = metric(0.0)
	m.sampleForTest(t0+5000, false, l)
	m.sampleForTest(t0+9000, false, l)
	check := func(seconds, busy float64) {
		t.Helper()
		r := m.appReport()
		if r.From != t0 || r.Date != "2026-12-17" || len(r.Apps) != 1 || r.Apps[0].ObservedSec != seconds || r.Apps[0].ActiveSec != busy {
			t.Fatalf("want %v/%v, got %+v", seconds, busy, r)
		}
	}
	check(9, 3)
	l.CPU = nil
	m.sampleForTest(t0+13000, false, l)
	l.CPU = metric(5.0)
	m.sampleForTest(t0+17000, false, l)
	m.sampleForTest(t0+24000, false, l)
	m.sampleForTest(t0+26000, true)
	m.sampleForTest(t0+28000, false, l)
	m.sampleForTest(t0+30000, false, l, l)
	m.sampleForTest(t0+32000, false, l)
	l.Started = t0 + 33000
	m.sampleForTest(t0+36000, false, l)
	check(9, 3)
	// A positive same-owner observation in a partial OS table is still evidence.
	m.sampleForTest(t0+40000, true, l)
	check(13, 7)
	r := m.appReport()
	if !r.Partial || len(r.Issues) != 1 || r.Issues[0].Kind != "restart" || r.Issues[0].Start != t0+36000 || r.Apps[0].Restarts != 1 {
		t.Fatalf("restart identity or exact time lost: %+v", r)
	}
	m.sampleForTest(t0+44000, false)
	m.sampleForTest(t0+46000, false, l)
	check(13, 7)
}

func TestAppDailyGPUAndServiceIdentity(t *testing.T) {
	m, l := testMonitor(), appFixture()
	t0 := reportStart()
	l.CPU = metric(50.0)
	l.TreeSize = 2 // No valid tree CPU; do not fall back to the parent.
	ipv6 := l
	ipv6.Address = "::1"
	m.rules[bindingKey(ipv6)] = &appIdentity{Name: "Worker", Protocol: "http"}
	other := l
	other.PID++
	other.Port++
	other.CPU = metric(0.0)
	other.TreeSize = 0
	next := func(ms int64, gpu *float64) {
		at := t0 + ms
		m.ObserveGPU(telemetry.Snapshot{Time: at, Processes: []telemetry.Process{{PID: l.PID, Name: l.Process, GPU: gpu}}})
		m.sampleForTest(at, false, l, other, ipv6)
	}
	next(0, nil)
	next(4000, nil)
	r := m.appReport()
	if len(r.Apps) != 2 || r.Apps[0].Port != other.Port || r.Apps[0].ObservedSec != 4 || r.Apps[0].ActiveSec != 0 || r.Apps[1].ObservedSec != 0 {
		t.Fatalf("valid zero confused with missing, or duplicate listeners: %+v", r)
	}
	next(8000, metric(10.0))
	next(12000, metric(10.0))
	next(16000, metric(0.0))
	r = m.appReport()
	a := r.Apps[0]
	if len(r.Apps) != 2 || a.ID != bindingID(bindingKey(ipv6)) || a.Name != "Worker" || a.ActiveSec != 6 || a.ObservedSec != 8 {
		t.Fatalf("expected named binding to count its GPU activity once: %+v", r)
	}
}

func TestAppDailyProbeEpisodes(t *testing.T) {
	m, l := testMonitor(), appFixture()
	t0 := reportStart()
	id := bindingID(bindingKey(l))
	add := func(n int64, code int) {
		at := t0 + n*bucketMS
		m.sampleForTest(at, false, l)
		tr := m.tracks[id]
		tr.points[len(tr.points)-1].Probe = &webCheck{Time: at, Code: code}
	}
	add(-1, 503)
	add(0, 503)
	add(1, 503)
	add(2, 200)
	add(3, 0)
	add(4, 0)
	add(5, 404)
	add(6, 502)
	add(8, 502)
	add(9, 302)
	r := m.appReport()
	if r.Apps[0].Checks != 9 || r.Apps[0].Failed != 6 || len(r.Issues) != 4 {
		t.Fatalf("wrong episode counts: %+v", r)
	}
	first := r.Issues[3]
	if first.Code != 503 || first.Kind != "httpError" || first.Count != 2 || first.Start != t0 || first.End != t0+bucketMS || first.RecoveredAt != t0+2*bucketMS || first.ID != id {
		t.Fatalf("first failure, local day, or recovery lost: %+v", first)
	}
	if r.Issues[2].Kind != "noResponse" || r.Issues[2].Count != 2 || r.Issues[2].RecoveredAt != 0 || r.Issues[1].RecoveredAt != 0 || r.Issues[0].RecoveredAt != t0+9*bucketMS {
		t.Fatalf("joined across gap or 4xx treated as recovery: %+v", r.Issues)
	}
}

func TestAppDailyArchiveRoundTripAndLegacyPeaks(t *testing.T) {
	dir := t.TempDir()
	t0 := reportStart()
	m, l := testMonitor(), appFixture()
	m.loadApps(dir, t0)
	l.CPU = metric(60.0)
	m.sampleForTest(t0, false, l)
	if err := m.changeStorage(true, t0); err != nil {
		t.Fatal(err)
	}
	m.sampleForTest(t0+4000, false, l)
	m.flushApps(true)
	fresh := testMonitor()
	fresh.loadApps(dir, t0+5000)
	fresh.sampleForTest(t0+6000, false, l)
	fresh.sampleForTest(t0+10000, false, l)
	r := fresh.appReport()
	if len(r.Apps) != 1 || r.Apps[0].ActiveSec != 8 || r.Apps[0].ObservedSec != 8 || r.Apps[0].Restarts != 0 {
		t.Fatalf("restored durations or restart gap wrong: %+v", r)
	}
	tr := fresh.tracks[bindingID(bindingKey(l))]
	b := &tr.points[0]
	b.ActiveMS, b.ObservedMS = 0, 0 // older archive with peaks only
	r = fresh.appReport()
	if r.Apps[0].ObservedSec != 0 || r.Apps[0].ActiveSec != 0 {
		t.Fatalf("invented activity: %+v", r)
	}
	b.ActiveMS = 1000
	fresh.flushApps(true)
	bad := testMonitor()
	bad.loadApps(dir, t0+11000)
	if bad.archive.status.Warning != "load" || len(bad.tracks) != 0 {
		t.Fatal("accepted out-of-range archived durations")
	}
}

func TestAppDailyCappedRestartTimeline(t *testing.T) {
	m, l := testMonitor(), appFixture()
	t0 := reportStart()
	for i := int64(0); i <= 80; i++ {
		l.PID++
		m.sampleForTest(t0+i*bucketMS, false, l)
	}
	tr := m.tracks[bindingID(bindingKey(l))]
	tr.events = nil // expiry must not turn a restart counter into an exact timestamp
	r := m.appReport()
	if len(r.Issues) != maxAppIssues || !r.Truncated || r.Issues[0].End != m.at || !r.Issues[0].Approximate || r.Apps[0].Restarts != 80 {
		t.Fatalf("bad bounded report: %+v", r)
	}
}

func TestAppDailyAccess(t *testing.T) {
	m, l := testMonitor(), appFixture()
	m.loadApps(t.TempDir(), reportStart())
	access, _ := NewAccess("192.168.0.0/24")
	h := m.Handler(history.Open(""), fstest.MapFS{}, access, "test")
	check := func(from, path string, cross bool, status int) dailyApps {
		t.Helper()
		r := appRequest(from, "192.168.0.21", path)
		if cross {
			r.Header.Set("Sec-Fetch-Site", "cross-site")
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("status %d want %d: %s", w.Code, status, w.Body)
		}
		var d dailyApps
		if status == 200 {
			if json.Unmarshal(w.Body.Bytes(), &d) != nil || d.Apps == nil || d.Issues == nil || d.Storage.CanManage || d.Storage.Enabled {
				t.Fatalf("unexpected response: %s", w.Body)
			}
			for _, key := range []string{"pid", "target", "address", "check", "fileVersion"} {
				if strings.Contains(w.Body.String(), "\""+key+"\"") {
					t.Fatalf("unexpected %s in %s", key, w.Body)
				}
			}
		}
		return d
	}
	const path = "/api/apps/today"
	check("192.168.0.49", path, false, 503)
	m.sampleForTest(reportStart(), false, l)
	check("192.168.0.49", path+"?unexpected=1", false, 400)
	check("192.168.0.49", path, true, 403)
	check("192.168.1.20", path, false, 403)
	d := check("192.168.0.49", path, false, 200)
	if len(d.Apps) != 1 || d.Apps[0].ID != bindingID(bindingKey(l)) {
		t.Fatalf("service link: %+v", d)
	}
}
