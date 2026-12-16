package dashboard

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"pulse.local/monitor/internal/telemetry"
)

func TestAppAtUsesOnlyRequestedBucket(t *testing.T) {
	m, l := testMonitor(), appFixture()
	const start = 123 * bucketMS
	l.CPU = metric(37.0)
	m.sampleForTest(start, false, l)
	l.CPU = metric(5.0)
	m.sampleForTest(start+12000, false, l)
	m.sampleForTest(start+bucketMS+6000, false)
	mux := http.NewServeMux()
	m.appRoutes(mux, Access{}, m.source, m.rules)
	query := func(value string, status int) []appSlice {
		t.Helper()
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, appRequest("127.0.0.1", "127.0.0.1", "/api/apps/at?t="+value))
		if w.Code != status {
			t.Fatalf("%d, %s", w.Code, w.Body)
		}
		if status != 200 {
			return nil
		}
		var out struct {
			Start, End, Time int64
			Apps             []appSlice
		}
		if json.Unmarshal(w.Body.Bytes(), &out) != nil || out.End-out.Start != bucketMS || out.Time != m.at || out.Apps == nil {
			t.Fatal(w.Body)
		}
		if strings.Contains(w.Body.String(), "pid") || strings.Contains(w.Body.String(), "target") {
			t.Fatalf("unexpected fields: %s", w.Body)
		}
		return out.Apps
	}
	rows := query(strconv.Itoa(start+5000), 200)
	if len(rows) != 1 || rows[0].Name != l.Process || rows[0].Samples != 2 || *rows[0].CPU != 37 || rows[0].GPU != nil {
		t.Fatalf("wrong bin: %+v", rows)
	}
	for _, at := range []int{start - 1, start + bucketMS, start + 3*bucketMS} {
		if len(query(strconv.Itoa(at), 200)) > 0 {
			t.Fatal("substituted an adjacent bucket")
		}
	}
	for _, v := range []string{"", "0", "-10", "2&t=2", "34.2", "25&port=443"} {
		query(v, 400)
	}
}

func TestFileVersionOnlyVisibleOnHost(t *testing.T) {
	m, l := testMonitor(), appFixture()
	l.FileVersion = "10.2.41.0"
	m.sampleForTest(bucketMS, false, l)
	server := "192.168.1.8"
	local, remote := appRequest(server, server, "/api/apps"), appRequest("192.168.1.7", server, "/api/apps")
	if appView(remote, Access{}, m.current).Listeners[0].FileVersion != "" ||
		appView(local, Access{}, m.current).Listeners[0].FileVersion != l.FileVersion {
		t.Fatal("file version visibility or cache mutation")
	}
}

func TestAppArchiveOptInRestartRolloverAndClear(t *testing.T) {
	const start = 1000000*appShardMS - bucketMS
	const now = start + bucketMS + 9000
	dir := t.TempDir()
	m, l := testMonitor(), appFixture()
	m.loadApps(dir, start-2*bucketMS)
	l.CPU = metric(11.0)
	m.sampleForTest(start-bucketMS, false, l)
	m.flushApps(true)
	if files, _ := os.ReadDir(dir); len(files) > 0 {
		t.Fatal("default monitoring wrote to disk")
	}
	m.sampleForTest(start, false, l)
	if err := m.changeStorage(true, start+1000); err != nil {
		t.Fatal(err)
	}
	l.CPU = metric(44.0)
	m.sampleForTest(start+5000, false, l)
	m.flushApps(false)
	l.PID++
	m.sampleForTest(start+bucketMS, false, l)
	m.flushApps(false)
	m.sampleForTest(now, false)
	m.flushApps(true)
	files, err := filepath.Glob(filepath.Join(m.archive.path, "*"+shardSuffix))
	if err != nil || len(files) != 2 {
		t.Fatalf("expected two shards: %v", files)
	}
	for _, file := range files {
		raw, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		r, err := gzip.NewReader(bytes.NewReader(raw))
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(r)
		r.Close()
		if err != nil || !json.Valid(body) {
			t.Fatal("invalid compressed file")
		}
		for _, field := range []string{"pid", "started", "check", "target", "treePIDs", "live"} {
			if strings.Contains(string(body), "\""+field+"\"") {
				t.Fatalf("unexpected %s in %s", field, body)
			}
		}
	}
	id := bindingID(bindingKey(l))
	fresh := testMonitor()
	fresh.loadApps(dir, now+1000)
	tr := fresh.tracks[id]
	if !fresh.archive.status.Enabled || fresh.archive.status.Warning != "" || tr == nil || tr.pid != 0 || tr.online || tr.endpoint.At != now ||
		len(tr.points) != 2 || len(tr.events) != 2 || tr.points[0].CPU == nil || *tr.points[0].CPU != 44 || tr.points[1].Restarts != 1 || tr.points[1].Listening != 1 || tr.points[1].Samples != 2 {
		t.Fatalf("unexpected state after restart: %+v %+v", fresh.archive.status, tr)
	}
	fresh.sampleForTest(now+4000, false, l)
	if tr.events[len(tr.events)-1].Kind != "start" {
		t.Fatal("invented restart after dashboard reboot")
	}
	fresh.flushApps(true)
	again := testMonitor()
	again.loadApps(dir, now+5000)
	again.sampleForTest(now+8000, false, l)
	if len(again.tracks[id].events) != len(tr.events) {
		t.Fatal("duplicated start for running process")
	}
	spare := filepath.Join(m.archive.path, "keep.txt")
	if err := os.WriteFile(spare, []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := again.changeStorage(false, now+10000); err != nil {
		t.Fatal(err)
	}
	if again.archive.status.Enabled || len(again.tracks) != 1 {
		t.Fatal("disabling disk persistence wiped active records or failed")
	}
	left, err := os.ReadDir(m.archive.path)
	if err != nil || len(left) != 1 || left[0].Name() != "keep.txt" {
		t.Fatalf("unexpected files: %v", left)
	}
	last := testMonitor()
	last.loadApps(dir, now+20000)
	if last.archive.status.Enabled || len(last.tracks) != 0 {
		t.Fatal("loaded data after opt-out")
	}
}

func TestAppStoragePermissions(t *testing.T) {
	m := testMonitor()
	m.loadApps(t.TempDir(), time.Now().UnixMilli())
	mux := http.NewServeMux()
	m.appRoutes(mux, Access{}, m.source, m.rules)
	for _, tc := range []struct {
		src, origin, header, body string
		want                      int
	}{
		{"192.168.1.9", "http://127.0.0.1:9610", "1", `{"enabled":true}`, 403},
		{"127.0.0.1", "http://another:9610", "1", `{"enabled":true}`, 403},
		{"127.0.0.1", "http://127.0.0.1:9610", "", `{"enabled":true}`, 403},
		{"127.0.0.1", "http://127.0.0.1:9610", "1", `{}`, 400},
		{"127.0.0.1", "http://127.0.0.1:9610", "1", `{"enabled":true,"path":"other"}`, 400},
		{"127.0.0.1", "http://127.0.0.1:9610", "1", `{"enabled":true}`, 200},
	} {
		req := appRequest(tc.src, "127.0.0.1", "/api/apps/storage")
		req.Method = http.MethodPut
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", tc.origin)
		req.Header.Set("X-Pulse-Storage", tc.header)
		req.Body = io.NopCloser(strings.NewReader(tc.body))
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, req)
		if w.Code != tc.want || m.archive.status.Enabled != (tc.want == 200) {
			t.Fatalf("status %d: %s", w.Code, w.Body)
		}
	}
	if m.archive.view(appRequest("192.168.1.9", "192.168.1.8", "/api/apps")).CanManage {
		t.Fatal("remote user could manage archive")
	}
}

func TestAppArchiveExpiryAndCorruption(t *testing.T) {
	const start = 1000000 * appShardMS
	dir := t.TempDir()
	m, l := testMonitor(), appFixture()
	m.loadApps(dir, start)
	m.sampleForTest(start, false, l)
	if err := m.changeStorage(true, start); err != nil {
		t.Fatal(err)
	}
	m.sampleForTest(start+appShardMS, false, l)
	m.flushApps(true)
	files, _ := filepath.Glob(filepath.Join(m.archive.path, "*"+shardSuffix))
	if len(files) != 2 {
		t.Fatal(files)
	}
	if err := os.WriteFile(files[0], []byte("corrupt"), 0600); err != nil {
		t.Fatal(err)
	}
	fresh := testMonitor()
	fresh.loadApps(dir, start+appShardMS+1)
	if fresh.archive.status.Warning != "load" || len(fresh.tracks) != 1 {
		t.Fatal("one corrupt shard must not break other shards")
	}
	later := testMonitor()
	later.loadApps(dir, start+2*appShardMS+dayMS+1)
	remaining, _ := filepath.Glob(filepath.Join(m.archive.path, "*"+shardSuffix))
	if len(later.tracks) != 0 || len(remaining) != 0 {
		t.Fatal("expired data retained")
	}
}

func TestAppResidentNeedsContinuousMeasuredLoad(t *testing.T) {
	m, l := testMonitor(), appFixture()
	const start = 33 * bucketMS
	id := bindingID(bindingKey(l))
	sample := func(at int64, gpu *float64, mem float64) int64 {
		m.ObserveGPU(telemetry.Snapshot{Time: at, Processes: []telemetry.Process{{PID: l.PID, Name: l.Process, GPU: gpu, Memory: mem}}})
		m.sampleForTest(at, false, l)
		return m.tracks[id].live.ResidentSince
	}
	for i := int64(0); i < 15; i++ {
		if sample(start+i*4000, metric(0.9), 256) != 0 {
			t.Fatal("flagged too soon")
		}
	}
	if sample(start+60000, metric(0.0), 256) != start {
		t.Fatal("sustained low activity missed")
	}
	if sample(start+64000, nil, 400) != 0 || sample(start+68000, metric(0.0), 400) != 0 || sample(start+140000, metric(0.0), 400) != 0 {
		t.Fatal("carried across missing data")
	}
	if sample(start+144000, metric(1.0), 400) != 0 || sample(start+148000, metric(0.0), 255) != 0 || m.tracks[id].quietSince != 0 {
		t.Fatal("ignored minimum memory or active engine")
	}
}
