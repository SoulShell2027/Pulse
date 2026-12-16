package dashboard

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"pulse.local/monitor/internal/history"
)

const localTestIP = "192.168.234.41"
const testPeerIP = "192.168.234.42"

func testConfig(t *testing.T) deviceConfig {
	dir := t.TempDir()
	return deviceConfig{path: filepath.Join(dir, ".pulse-devices-v1.json"), legacy: filepath.Join(dir, "devices.json"), prefix: netip.MustParsePrefix("192.168.234.0/24")}
}

// Resolve test addresses in memory. No test request can reach a real device.
func testDashboard(c deviceConfig, fetch func(context.Context, netip.AddrPort) deviceReport) (http.Handler, *deviceList) {
	m := &Monitor{devices: c.open()}
	m.devices.fetch = fetch
	return m.Handler(history.Open(""), fstest.MapFS{}, Access{prefix: c.prefix}, "test"), &m.devices
}

func putDevices(revision, rows string) *http.Request {
	r := appRequest(localTestIP, localTestIP, "/api/devices")
	r.Method = "PUT"
	r.Header.Set("Content-Type", "application/json; charset=utf-8")
	r.Header.Set("Origin", "http://"+r.Host)
	r.Header.Set("X-Pulse-Devices", "1")
	r.Body = io.NopCloser(strings.NewReader(`{"revision":"` + revision + `","devices":` + rows + `}`))
	return r
}

func deviceRequest(t *testing.T, h http.Handler, r *http.Request, status int, code string) deviceView {
	t.Helper()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	var got struct {
		deviceView
		Error string
	}
	if w.Code != status || w.Header().Get("Content-Type") != "application/json" || w.Header().Get("Referrer-Policy") != "same-origin" || json.Unmarshal(w.Body.Bytes(), &got) != nil ||
		got.Error != code || (status == 200 && (got.Devices == nil || got.Revision == "")) {
		t.Fatalf("want %d %q, got %d %s", status, code, w.Code, w.Body)
	}
	return got.deviceView
}

func TestDeviceAccess(t *testing.T) {
	h, d := testDashboard(testConfig(t), nil)
	for _, tc := range []struct {
		from, here, host, header string
		can                      bool
	}{
		{localTestIP, localTestIP, localTestIP, "", true},
		{"127.0.0.1", "127.0.0.1", "localhost", "", true},
		{"127.0.0.1", "127.0.0.1", "127.0.0.1", "", true},
		{testPeerIP, localTestIP, localTestIP, "", false},
		{testPeerIP, localTestIP, "localhost", "", false},
		{"127.0.0.1", "127.0.0.1", localTestIP, "", false},
		{localTestIP, localTestIP, "localhost", "", false},
		{localTestIP, localTestIP, testPeerIP, "", false},
		{localTestIP, localTestIP, localTestIP, "X-Forwarded-For", false},
		{localTestIP, localTestIP, localTestIP, "Forwarded", false},
		{"127.0.0.1", "127.0.0.1", "localhost", "X-Real-IP", false},
		{"127.0.0.1", "127.0.0.1", "localhost", "Via", false},
	} {
		t.Run(tc.from+"-"+tc.host+tc.header, func(t *testing.T) {
			get := appRequest(tc.from, tc.here, "/api/devices")
			get.Host = tc.host + ":9610"
			if tc.header != "" {
				get.Header.Set(tc.header, "127.0.0.1")
			}
			view := deviceRequest(t, h, get, 200, "")
			if view.CanManage != tc.can || (view.Prefix == d.config.prefix.String()) != tc.can {
				t.Fatalf("unexpected permissions: %+v", view)
			}
			put := putDevices(view.Revision, "[]").WithContext(get.Context())
			put.Host, put.RemoteAddr = get.Host, get.RemoteAddr
			put.Header.Set("Origin", "http://"+get.Host)
			put.Header.Set("Sec-Fetch-Site", "same-origin")
			if tc.header != "" {
				put.Header.Set(tc.header, "127.0.0.1")
			}
			if tc.can {
				deviceRequest(t, h, put, 200, "")
			} else {
				deviceRequest(t, h, put, 403, "forbidden")
			}
		})
	}
	for _, f := range []func(*http.Request){
		func(r *http.Request) { r.Header.Del("Origin") },
		func(r *http.Request) { r.Header.Set("Origin", "null") },
		func(r *http.Request) { r.Header.Set("Origin", "http://"+localTestIP+":9620") },
		func(r *http.Request) { r.Host = localTestIP + ":9620"; r.Header.Set("Origin", "http://"+r.Host) },
		func(r *http.Request) { r.Header.Add("Origin", "http://example.invalid") },
		func(r *http.Request) { r.Header.Del("X-Pulse-Devices") },
		func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "same-site") },
		func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "cross-site") },
		func(r *http.Request) { r.RemoteAddr = "10.1.9.12:50203" },
		func(r *http.Request) { r.Host = "example.invalid:9610" },
		func(r *http.Request) { *r = *r.WithContext(context.Background()) },
	} {
		r := putDevices(d.revision, "[]")
		f(r)
		deviceRequest(t, h, r, 403, "forbidden")
	}
	proxy := appRequest("127.0.0.1", "127.0.0.1", "/api/devices")
	proxy.Host = "127.0.0.1:5173"
	if !deviceRequest(t, h, proxy, 200, "").CanManage {
		t.Fatal("loopback dev server cannot edit")
	}
	r := putDevices(d.revision, "[]")
	r.Header.Set("Content-Type", "text/plain")
	deviceRequest(t, h, r, 415, "invalid")
	r = putDevices(d.revision, "[]")
	r.URL.RawQuery = "addr=host"
	deviceRequest(t, h, r, 400, "invalid")
	deviceRequest(t, h, putDevices(d.revision, strings.Repeat(" ", deviceConfigLimit)+"[]"), 413, "invalid")
	for _, test := range []struct{ method, path string }{
		{"POST", "/api/devices"}, {"DELETE", "/api/devices"}, {"PUT", "/api/snapshot"}, {"PUT", "/api/devices/"}, {"PUT", "/api/other"},
	} {
		r := putDevices(d.revision, "[]")
		r.Method, r.URL.Path = test.method, test.path
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != 405 {
			t.Fatalf("%s %s got %d", test.method, test.path, w.Code)
		}
	}
}

func TestDeviceValidation(t *testing.T) {
	h, d := testDashboard(testConfig(t), nil)
	const row = `{"address":"192.168.234.42:9610"}`
	for _, tc := range []struct{ rows, reason string }{
		{"null", "invalid"},
		{"{}", "invalid"},
		{"[]} {}", "invalid"},
		{`[{"address":"192.168.234.42:9610","token":1}]`, "invalid"},
		{`[{"address":"http://192.168.234.42:9610"}]`, "invalid"},
		{`[{"address":"192.168.234.42:0"}]`, "invalid"},
		{`[{"address":"192.168.234.42:65536"}]`, "invalid"},
		{`[{"address":"example.test:9610"}]`, "invalid"},
		{`[{"address":"127.0.0.1:9610"}]`, "invalid"},
		{`[{"address":"[fd00::1]:9610"}]`, "invalid"},
		{`[{"address":"8.8.8.8:9610"}]`, "invalid"},
		{`[{"address":"192.168.234.41:1234"}]`, "self"},
		{`[{"address":"10.0.0.9:9610"}]`, "subnet"},
		{`[{"address":"192.168.234.42:9610","alias":"line\nbreak"}]`, "invalid"},
		{`[{"address":"192.168.234.42:9610","alias":"` + strings.Repeat("云", 33) + `"}]`, "invalid"},
		{"[" + row + "," + row + "]", "duplicate"},
		{"[" + strings.Repeat(row+",", 8) + row + "]", "limit"},
	} {
		deviceRequest(t, h, putDevices(d.revision, tc.rows), 400, tc.reason)
	}
	if _, err := os.Stat(d.config.path); !os.IsNotExist(err) {
		t.Fatal("invalid requests wrote a file")
	}
}

func TestDeviceLifecycle(t *testing.T) {
	c := testConfig(t)
	const legacy = `["192.168.234.42:9610"]`
	if err := os.WriteFile(c.legacy, []byte(legacy), 0600); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	fetch := func(_ context.Context, addr netip.AddrPort) deviceReport {
		calls.Add(1)
		r := deviceReport{Address: addr.String(), Version: "test"}
		if addr.Port() == 9611 {
			r.Live = &briefHost{Time: 123}
		}
		return r
	}
	h, d := testDashboard(c, fetch)
	get := func() deviceView {
		return deviceRequest(t, h, appRequest(localTestIP, localTestIP, "/api/devices"), 200, "")
	}
	first := get()
	if len(first.Devices) != 1 || first.Devices[0].Live != nil || calls.Load() != 1 {
		t.Fatal(first)
	}
	const rename = `{"address":"192.168.234.42:9610","alias":"  图形主机  "}`
	a := deviceRequest(t, h, putDevices(first.Revision, "["+rename+"]"), 200, "")
	if a.Revision == first.Revision || a.Devices[0].Alias != "图形主机" || calls.Load() != 1 {
		t.Fatal(a)
	}
	deviceRequest(t, h, putDevices(first.Revision, "[]"), 409, "conflict")
	const add = `{"address":"192.168.234.42:9611","alias":"计算"}`
	b := deviceRequest(t, h, putDevices(a.Revision, "["+add+","+rename+"]"), 200, "")
	if len(b.Devices) != 2 || b.Devices[0].Live == nil || b.Devices[1].Live != nil || b.Devices[1].Alias != "图形主机" || calls.Load() != 2 {
		t.Fatal(b)
	}
	if got := get(); got.Revision != b.Revision || calls.Load() != 2 {
		t.Fatal("verified snapshot not cached")
	}
	before, _ := os.ReadFile(c.path)
	deviceRequest(t, h, putDevices(b.Revision, `[{"address":"192.168.234.42:9612"}]`), 422, "unreachable")
	after, _ := os.ReadFile(c.path)
	if len(after) == 0 || string(before) != string(after) || d.revision != b.Revision || calls.Load() != 3 {
		t.Fatal("failed verification changed saved devices")
	}
	h, d = testDashboard(c, fetch)
	reloaded := get()
	if len(reloaded.Devices) != 2 || reloaded.Devices[0].Alias != "计算" || reloaded.Devices[1].Alias != "图形主机" || calls.Load() != 5 {
		t.Fatal(reloaded)
	}
	d.at = time.Time{}
	empty := deviceRequest(t, h, putDevices(reloaded.Revision, "[]"), 200, "")
	if len(empty.Devices) != 0 || calls.Load() != 5 {
		t.Fatal("removing devices should not contact them")
	}
	h, _ = testDashboard(c, fetch)
	if got := get(); len(got.Devices) != 0 || got.Invalid {
		t.Fatal("empty list must override legacy file")
	}
	if data, err := os.ReadFile(c.legacy); err != nil || string(data) != legacy {
		t.Fatal("legacy file modified")
	}
}

func TestInvalidDeviceStorage(t *testing.T) {
	c := testConfig(t)
	h, d := testDashboard(c, nil)
	if err := os.WriteFile(c.path, []byte(`[{"address":"192.168.234.42:9610"}]`), 0600); err != nil {
		t.Fatal(err)
	}
	deviceRequest(t, h, putDevices(d.revision, "[]"), 409, "external")
	if err := os.WriteFile(c.path, []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	deviceRequest(t, h, putDevices(d.revision, "[]"), 409, "external")
	h, d = testDashboard(c, nil)
	view := deviceRequest(t, h, appRequest(localTestIP, localTestIP, "/api/devices"), 200, "")
	if !view.Invalid || view.CanManage {
		t.Fatal(view)
	}
	deviceRequest(t, h, putDevices(d.revision, "[]"), 500, "storage")
	if raw, err := os.ReadFile(c.path); err != nil || string(raw) != "broken" {
		t.Fatal("corrupt list overwritten")
	}
	c.path = filepath.Join(t.TempDir(), "missing", "config.json")
	h, d = testDashboard(c, nil)
	before := d.revision
	deviceRequest(t, h, putDevices(before, "[]"), 500, "storage")
	if d.revision != before {
		t.Fatal("failed write changed revision")
	}
}
