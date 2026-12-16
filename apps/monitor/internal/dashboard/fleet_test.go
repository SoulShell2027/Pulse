package dashboard

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
)

func TestFleetLocalGrants(t *testing.T) {
	c := testConfig(t)
	h, d := testDashboard(c, func(_ context.Context, _ netip.AddrPort) deviceReport {
		return deviceReport{Live: &briefHost{Time: 123}}
	})
	const address = "192.168.234.42:9610"
	const original = `[{"address":"192.168.234.42:9610","alias":"Existing"}]`
	const enabled = `[{"address":"192.168.234.42:9610","alias":"Existing","group":" 渲染 ","apps":true}]`
	initial := deviceRequest(t, h, putDevices(d.revision, original), 200, "")
	if _, granted := d.grant(address, "apps", initial.Revision); granted {
		t.Fatal("implicit grant on legacy devices")
	}
	after := deviceRequest(t, h, putDevices(initial.Revision, enabled), 200, "")
	if len(after.Devices) != 1 || after.Devices[0].Group != "渲染" || !after.Devices[0].Apps || after.Devices[0].History {
		t.Fatal(after)
	}
	saved, err := c.read()
	if err != nil || !saved[0].Apps || saved[0].Group != "渲染" {
		t.Fatal("lost grants")
	}
	remote := deviceRequest(t, h, appRequest(testPeerIP, localTestIP, "/api/devices"), 200, "")
	if remote.CanManage || remote.Devices[0].Apps || remote.Devices[0].History {
		t.Fatal("remote grant leaked")
	}
	if _, ok := d.grant(address, "apps", after.Revision); !ok {
		t.Fatal("missing grant")
	}
	for _, tc := range []struct{ from, addr, kind, revision string }{
		{testPeerIP, address, "apps", after.Revision},
		{localTestIP, address, "history", after.Revision},
		{localTestIP, address, "anything", after.Revision},
		{localTestIP, address, "apps", initial.Revision},
		{localTestIP, "192.168.234.1:9610", "apps", after.Revision},
	} {
		deviceRequest(t, h, appRequest(tc.from, localTestIP, "/api/fleet/"+tc.kind+"?address="+tc.addr+"&revision="+tc.revision), 403, "forbidden")
	}
	deviceRequest(t, h, putDevices(after.Revision, original), 200, "")
	if _, ok := d.grant(address, "apps", after.Revision); ok {
		t.Fatal("stale grant after revocation")
	}
	if _, ok := d.grant(address, "apps", d.revision); ok {
		t.Fatal("grant after revocation")
	}
	deviceRequest(t, h, putDevices(d.revision, `[{"address":"192.168.234.42:9610","group":"`+strings.Repeat("大", 25)+`"}]`), 400, "invalid")
}

func TestFleetResponseScope(t *testing.T) {
	const raw = `{"time":123,"storage":{"canManage":true},"listeners":[
 {"target":"192.168.234.42","address":"0.0.0.0","process":"Python.exe","pid":100,"port":8188,"runtime":{"id":"secret","probe":{"latencyMs":48}}},
 {"target":"192.168.234.42","address":"192.168.234.42","process":"C:\\secret\\hidden.exe","port":8003,"app":{"name":"service","protocol":"http"}},
 {"target":"192.168.234.42","address":"192.168.234.42","port":8004,"app":{"name":"secret","protocol":"file"}},
 {"target":"192.168.234.41","address":"0.0.0.0","port":8188},
 {"target":"127.0.0.1","address":"127.0.0.1","port":8188},
 {"target":"192.168.234.42","address":"0.0.0.0","port":12345}]}`
	var apps fleetApps
	if err := json.Unmarshal([]byte(raw), &apps); err != nil {
		t.Fatal(err)
	}
	apps.narrow(netip.MustParseAddrPort(testPeerIP + ":9610"))
	out, _ := json.Marshal(apps)
	if len(apps.Listeners) != 2 || strings.Contains(string(out), "secret") || strings.Contains(string(out), "pid") || strings.Contains(string(out), "storage") || apps.Listeners[0].Process != "Python.exe" {
		t.Fatal(string(out))
	}
}

func TestFleetHistoryFieldsAndRequest(t *testing.T) {
	// Set the target directly for a loopback-only test server. Actual saved
	// addresses must pass validateDevices, which rejects loopback.
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.RequestURI() != "/api/snapshot?range=7d&gpu=1" || r.Header.Get("Cookie") != "" || r.Header.Get("Authorization") != "" {
			t.Errorf("unexpected request")
		}
		w.Write([]byte(`{"live":{"time":100,"system":{"drives":[{"model":"private","health":"Warning"}]},"processes":[{"name":"private"}]},"history":{"stats":{"gpu":{"n":7},"cpu":{"n":3}},"points":[{"t":5,"v":{"gpu":42,"cpu":77}}]}}`))
	}))
	defer api.Close()
	addr := netip.MustParseAddrPort(api.Listener.Addr().String())
	h, d := testDashboard(testConfig(t), nil)
	d.targets = []deviceTarget{{Address: addr, History: true}}
	q := "/api/fleet/history?address=" + addr.String() + "&revision=" + d.revision
	deviceRequest(t, h, appRequest(localTestIP, localTestIP, q+"&range=7d&gpu=-1"), 400, "invalid")
	req := appRequest(localTestIP, localTestIP, q+"&range=7d&gpu=1")
	req.Header.Set("Cookie", "private")
	req.Header.Set("Authorization", "private")
	result := httptest.NewRecorder()
	h.ServeHTTP(result, req)
	body := result.Body.String()
	if result.Code != 200 || strings.Contains(body, "private") || strings.Contains(body, "cpu") || !strings.Contains(body, "Warning") || !strings.Contains(body, `"gpu":42`) {
		t.Fatal(result.Code, body)
	}
}
