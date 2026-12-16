package dashboard

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const eventPeer = testPeerIP + ":9610"
const eventRoute = "/api/devices/events"

func eventSample(at, uptime int64) deviceReport {
	live := &briefHost{Time: at}
	live.System.Name = "private-name"
	live.System.Uptime = uptime
	return deviceReport{Address: eventPeer, Live: live}
}

func testTimeline() *deviceTimeline {
	log := &deviceTimeline{}
	log.setTargets([]deviceTarget{{Address: netip.MustParseAddrPort(eventPeer)}})
	return log
}

func TestDeviceEventRecovery(t *testing.T) {
	const start = int64(1800000000000)
	missing := deviceReport{Address: eventPeer}
	for _, tc := range []struct {
		name   string
		uptime int64
		hint   string
	}{
		{"possible wake", 1190, "wake"}, {"reboot", 8, "reboot"}, {"missing uptime", 0, ""}, {"inconsistent boot", 2000, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			log := testTimeline()
			// The peer clock can differ from the observer by hours.
			sample := func(seconds int64) int64 { return start - 7*3600_000 + seconds*1000 }
			log.observe(eventSample(sample(0), 1070), start)
			log.observe(missing, start+6000)
			log.observe(missing, start+6000)
			log.observe(missing, start+12000)
			log.observe(eventSample(sample(18), 1088), start+18000)
			if len(log.rows) != 1 || log.rows[0].Kind != "online" {
				t.Fatal(log.rows)
			}
			for i := int64(24); i < 120; i += 6 {
				log.observe(missing, start+1000*i)
			}
			log.observe(eventSample(sample(120), tc.uptime), start+120000)
			log.observe(eventSample(sample(126), tc.uptime+6), start+126000)
			if len(log.rows) != 3 {
				t.Fatal(log.rows)
			}
			off, back := log.rows[1], log.rows[2]
			if off.Kind != "offline" || off.Since != start+24000 || off.At != start+36000 || back.Kind != "recovered" || back.Since != off.Since || back.Hint != tc.hint {
				t.Fatal(log.rows)
			}
		})
	}
}
func TestDeviceEventInterruptionAndStale(t *testing.T) {
	log := testTimeline()
	const start = int64(1800000000000)
	missing := deviceReport{Address: eventPeer}
	sample := eventSample(123, 10)
	log.observe(sample, start)
	log.observe(missing, start+6000)
	log.observe(missing, start+12000)
	log.observe(missing, start+120000)
	log.observe(sample, start+126000)
	if len(log.rows) != 3 || log.rows[1].Kind != "gap" || log.rows[1].Since != start+12000 || log.rows[2].Kind != "online" {
		t.Fatal(log.rows)
	}
	log.observe(sample, start+146000)
	log.observe(sample, start+156000)
	log.observe(deviceReport{Address: eventPeer, Version: "7"}, start+162000)
	log.observe(eventSample(456, 95), start+168000)
	if len(log.rows) != 5 || log.rows[3].Kind != "stale" || log.rows[4].Kind != "resumed" || log.rows[4].Since != start+126000 {
		t.Fatal(log.rows)
	}
	log.observe(eventSample(500, 100), start+300000)
	if len(log.rows) != 6 || log.rows[5].Kind != "gap" {
		t.Fatal(log.rows)
	}

	log = testTimeline()
	for i := int64(1); i < 5; i++ {
		log.observe(missing, start+i*6000)
	}
	log.observe(eventSample(1000, 50), start+30000)
	if len(log.rows) != 2 || log.rows[1].Kind != "recovered" || log.rows[1].Hint != "" {
		t.Fatal(log.rows)
	}
}

func readEventView(t *testing.T, h http.Handler, r *http.Request, status int) deviceEventView {
	t.Helper()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != status {
		t.Fatalf("expected %d, got %d %s", status, w.Code, w.Body)
	}
	var res deviceEventView
	if status == 200 {
		if w.Header().Get("Cache-Control") != "no-store" || json.Unmarshal(w.Body.Bytes(), &res) != nil || res.Time == 0 || res.Revision == "" || res.Events == nil {
			t.Fatal(w.Body)
		}
	} else if strings.Contains(w.Body.String(), eventPeer) {
		t.Fatal("address disclosed")
	}
	return res
}

func TestDeviceEventsAccessAndEdits(t *testing.T) {
	c := testConfig(t)
	var polls atomic.Int32
	fetch := func(_ context.Context, addr netip.AddrPort) deviceReport {
		polls.Add(1)
		if addr.Port() == 9610 {
			return eventSample(123, 99)
		}
		return deviceReport{}
	}
	h, d := testDashboard(c, fetch)
	local := func() *http.Request { return appRequest(localTestIP, localTestIP, eventRoute) }
	timeline := func() deviceEventView { return readEventView(t, h, local(), 200) }
	if v := timeline(); len(v.Events) != 0 || v.Revision != d.revision {
		t.Fatal(v)
	}
	const row = `{"address":"192.168.234.42:9610","alias":"private-alias","group":"private-group"}`
	deviceRequest(t, h, putDevices(d.revision, "["+row+"]"), 200, "")
	readEventView(t, h, appRequest(testPeerIP, localTestIP, eventRoute), 403)
	forwarded := local()
	forwarded.Header.Set("Forwarded", "for=127.0.0.1")
	readEventView(t, h, forwarded, 403)
	readEventView(t, h, appRequest(localTestIP, localTestIP, eventRoute+"?address=elsewhere"), 400)
	v := timeline()
	if len(v.Events) != 1 || v.Events[0].Kind != "online" || v.Events[0].Address != eventPeer || polls.Load() != 1 {
		t.Fatal(v, polls.Load())
	}
	deviceRequest(t, h, appRequest(localTestIP, localTestIP, "/api/devices"), 200, "")
	if polls.Load() != 1 || len(timeline().Events) != 1 {
		t.Fatal("cached response polled twice")
	}
	deviceRequest(t, h, putDevices(d.revision, "["+strings.ReplaceAll(row, "private-alias", "updated")+"]"), 200, "")
	if polls.Load() != 1 || len(timeline().Events) != 1 {
		t.Fatal("edit polled existing address")
	}
	deviceRequest(t, h, putDevices(d.revision, "["+row+`,{"address":"192.168.234.43:9610"},{"address":"192.168.234.42:9611"}]`), 422, "unreachable")
	if len(timeline().Events) != 1 {
		t.Fatal("rejected edit left an event")
	}
	file := filepath.Join(filepath.Dir(c.path), deviceEventFile)
	b, err := os.ReadFile(file)
	if err != nil || bytes.Contains(b, []byte("private")) || bytes.Contains(b, []byte("192.168.")) || !bytes.Contains(b, []byte(deviceEventKey(eventPeer))) {
		t.Fatal("unexpected persisted identity", err)
	}
	h, d = testDashboard(c, fetch)
	if v := timeline(); len(v.Events) != 1 || v.Warning != "" {
		t.Fatal(v)
	}
	deviceRequest(t, h, appRequest(localTestIP, localTestIP, "/api/devices"), 200, "")
	if v := timeline(); len(v.Events) != 2 || v.Events[0].Kind != "gap" || v.Events[0].Since != 0 || v.Events[1].Kind != "online" {
		t.Fatal(v)
	}
	deviceRequest(t, h, putDevices(d.revision, "[]"), 200, "")
	b, err = os.ReadFile(file)
	if err != nil || len(timeline().Events) != 0 || strings.TrimSpace(string(b)) != "[]" {
		t.Fatalf("retained removed peer %s %v", b, err)
	}
}

func TestDeviceEventsIgnoreShortPollBudgets(t *testing.T) {
	c := testConfig(t)
	if err := c.save([]deviceTarget{{Address: netip.MustParseAddrPort(eventPeer)}}); err != nil {
		t.Fatal(err)
	}
	d := c.open()
	d.fetch = func(context.Context, netip.AddrPort) deviceReport { return deviceReport{} }
	ctx, cancel := context.WithTimeout(t.Context(), 500*time.Millisecond)
	defer cancel()
	d.reports(ctx, d.targets, nil)
	if d.events.watches[eventPeer].observed != 0 {
		t.Fatal("partial budget counted as a failure")
	}
	d.reports(t.Context(), d.targets, nil)
	if d.events.watches[eventPeer].misses != 1 {
		t.Fatal("miss was not counted")
	}
}

func TestDeviceEventStorageBounded(t *testing.T) {
	c := testConfig(t)
	now := time.Now().UnixMilli()
	file := filepath.Join(filepath.Dir(c.path), deviceEventFile)
	targets := []deviceTarget{{Address: netip.MustParseAddrPort(eventPeer)}}
	log := loadDeviceTimeline(filepath.Dir(c.path), targets)
	for i := 0; i < deviceEventLimit+10; i++ {
		log.rows = append(log.rows, deviceEvent{Address: eventPeer, Kind: "online", At: now - int64(deviceEventLimit+10-i)})
	}
	log.dirty = true
	log.flush(now)
	if len(log.rows) != deviceEventLimit || log.rows[0].At != now-deviceEventLimit {
		t.Fatal("wrong retention")
	}
	log = loadDeviceTimeline(filepath.Dir(c.path), nil)
	if len(log.rows) != 0 || len(log.watches) != 0 {
		t.Fatal("out-of-band removal ignored")
	}
	if b, e := os.ReadFile(file); e != nil || strings.TrimSpace(string(b)) != "[]" {
		t.Fatal("retired entries remained on disk")
	}
	log = testTimeline()
	log.rows = []deviceEvent{{Address: eventPeer, Kind: "online", At: now - deviceEventAge - 1}}
	log.flush(now)
	if len(log.rows) != 0 {
		t.Fatal("expired entry retained")
	}
	for _, raw := range []string{"{", strings.Repeat(" ", 256<<10) + "[]"} {
		if e := os.WriteFile(file, []byte(raw), 0600); e != nil {
			t.Fatal(e)
		}
		broken := loadDeviceTimeline(filepath.Dir(c.path), targets)
		broken.observe(eventSample(200, 30), now)
		broken.flush(now)
		if b, e := os.ReadFile(file); e != nil || string(b) != raw || len(broken.rows) != 1 || broken.warning != "load" {
			t.Fatal("bad data overwritten")
		}
	}
}
