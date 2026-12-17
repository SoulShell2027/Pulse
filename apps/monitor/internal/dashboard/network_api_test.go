package dashboard

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"pulse.local/monitor/internal/history"
)

func testLAN() []NetworkChoice {
	return []NetworkChoice{{"Ethernet", "192.168.54.20", "192.168.54.0/24"}, {"Wi-Fi", "10.1.5.20", "10.1.5.0/24"}}
}

func listenForTest(t *testing.T, opts NetworkOptions, choices func() []NetworkChoice) (*NetworkListener, Access) {
	t.Helper()
	if opts.Listen == "" {
		opts.Listen = "127.0.0.1:0"
	}
	if opts.Directory == "" {
		opts.Directory = t.TempDir()
	}
	l, a, err := listenDashboard(opts, choices, net.Listen)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	return l, a
}

func testRequest(method, from, here, host, path, body string) *http.Request {
	req := httptest.NewRequest(method, "http://"+host+path, strings.NewReader(body))
	req.RemoteAddr = from + ":47123"
	req.Header.Set("Origin", "http://"+host)
	req.Header.Set("X-Pulse-Network", "1")
	req.Header.Set("Content-Type", "application/json")
	ctx := context.WithValue(req.Context(), http.LocalAddrContextKey, &net.TCPAddr{IP: net.ParseIP(here), Port: 9610})
	return req.WithContext(ctx)
}

func TestLiveNetworkSwitch(t *testing.T) {
	dir := t.TempDir()
	l, a := listenForTest(t, NetworkOptions{Directory: dir}, testLAN)
	if !l.ln.Addr().(*net.TCPAddr).IP.IsUnspecified() {
		t.Fatal("LAN not active by default")
	}
	handler := (&Monitor{}).Handler(history.Open(""), fstest.MapFS{}, a, "test")
	server := &http.Server{Handler: handler, ReadHeaderTimeout: 3 * time.Second}
	done := make(chan error, 1)
	go func() { done <- server.Serve(l) }()
	defer func() {
		server.Close()
		select {
		case err := <-done:
			if !errors.Is(err, http.ErrServerClosed) {
				t.Error(err)
			}
		case <-time.After(3 * time.Second):
			t.Error("stuck on close")
		}
	}()
	base := "http://127.0.0.1:" + fmt.Sprint(l.view.Port)
	client := &http.Client{Timeout: 5 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
	call := func(body string, want int) networkView {
		t.Helper()
		method := "GET"
		if body != "" {
			method = "PUT"
		}
		req, _ := http.NewRequest(method, base+"/api/network", strings.NewReader(body))
		req.Header.Set("Origin", base)
		req.Header.Set("X-Pulse-Network", "1")
		req.Header.Set("Content-Type", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		raw, err := io.ReadAll(resp.Body)
		if err != nil || resp.StatusCode != want {
			t.Fatalf("network: %d %q %v", resp.StatusCode, raw, err)
		}
		var view networkView
		if want == 200 && json.Unmarshal(raw, &view) != nil {
			t.Fatal("invalid response")
		}
		return view
	}
	source := testRequest("GET", "192.168.54.3", "192.168.54.20", "192.168.54.20:9610", "/", "")
	v := call("", 200)
	if !v.Auto || v.Managed || v.Mode != "lan" || v.Active != "lan" || v.CIDR != "192.168.54.0/24" || !a.accepts(source) {
		t.Fatalf("default %+v", v)
	}
	if a.accepts(testRequest("GET", "192.168.54.3", "10.1.5.20", "192.168.54.20:9610", "/", "")) {
		t.Fatal("LAN accepted a request on a different adapter")
	}
	if _, err := os.Stat(l.path); !os.IsNotExist(err) {
		t.Fatal("reading configuration should not write")
	}
	change := func(mode, cidr, rev string) string {
		return fmt.Sprintf(`{"mode":%q,"cidr":%q,"revision":%q}`, mode, cidr, rev)
	}
	body := change("local", "", v.Revision)
	v = call(body, 200)
	if v.Active != "local" || !l.Addr().(*net.TCPAddr).IP.IsLoopback() || a.accepts(source) {
		t.Fatal("revoked LAN still authorized")
	}
	call(body, 409)
	call(change("custom", "0.0.0.0/0", v.Revision), 400)
	other, _ := listenForTest(t, NetworkOptions{Directory: dir}, testLAN)
	if other.view.Mode != "local" || !other.Addr().(*net.TCPAddr).IP.IsLoopback() {
		t.Fatal("lost local preference on restart")
	}
	other.Close()
	v = call(change("custom", "192.168.54.3/32", v.Revision), 200)
	if !a.accepts(source) || a.accepts(testRequest("GET", "192.168.54.4", "192.168.54.20", "192.168.54.20:9610", "/", "")) {
		t.Fatal("single device grant")
	}
	if v.Active != "custom" || v.Address != "192.168.54.20" {
		t.Fatal(v)
	}
	for i := 0; i < 3; i++ {
		v = call(change("local", "", v.Revision), 200)
		v = call(change("lan", "", v.Revision), 200)
		if !a.accepts(source) || call("", 200).Revision != v.Revision {
			t.Fatal("failed to resume LAN")
		}
	}
}

func TestNetworkLocalManagementOnly(t *testing.T) {
	n, a := listenForTest(t, NetworkOptions{}, testLAN)
	h := (&Monitor{}).Handler(history.Open(""), fstest.MapFS{}, a, "test")
	okRequest := func() *http.Request {
		return testRequest("PUT", "127.0.0.1", "127.0.0.1", "127.0.0.1:9610", "/api/network", fmt.Sprintf(`{"mode":"local","cidr":"","revision":%q}`, n.view.Revision))
	}
	run := func(req *http.Request, code int) {
		t.Helper()
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != code {
			t.Fatalf("%d != %d %s", w.Code, code, w.Body.String())
		}
	}
	for _, method := range []string{"GET", "PUT"} {
		run(testRequest(method, "192.168.54.3", "192.168.54.20", "192.168.54.20:9610", "/api/network", ""), 403)
		run(testRequest(method, "192.168.54.20", "192.168.54.20", "192.168.54.20:9610", "/api/network", ""), 403)
		run(testRequest(method, "127.0.0.1", "127.0.0.1", "localhost:9999", "/api/network", ""), 403)
	}
	for k, v := range map[string]string{"Via": "gateway", "X-Forwarded-For": "192.168.54.3", "Sec-Fetch-Site": "cross-site", "Origin": "http://external.invalid", "X-Pulse-Network": "0"} {
		r := okRequest()
		r.Header.Set(k, v)
		run(r, 403)
	}
	req := okRequest()
	req.Header.Add("Origin", "http://localhost")
	run(req, 403)
	req = okRequest()
	req.Header.Set("Content-Type", "text/plain")
	run(req, 415)
	req = okRequest()
	req.Body = io.NopCloser(strings.NewReader(strings.Repeat(" ", 2050)))
	run(req, 400)
	if n.view.Active != "lan" {
		t.Fatal("unauthorized change")
	}
}

func TestNetworkTransitions(t *testing.T) {
	choices := []NetworkChoice{}
	n, a := listenForTest(t, NetworkOptions{}, func() []NetworkChoice { return choices })
	if n.view.Active != "local" || !n.view.Auto || n.view.Warning != "network" {
		t.Fatal(n.view)
	}
	choices = testLAN()
	n.refresh()
	if n.view.Active != "lan" || n.view.Warning != "" {
		t.Fatal(n.view)
	}
	if _, status, _ := n.change(networkPreference{"lan", "10.1.5.0/24"}, n.view.Revision); status != 200 {
		t.Fatal(status)
	}
	choices = choices[:1]
	n.refresh()
	if n.view.Active != "local" || a.current().prefix.IsValid() {
		t.Fatal("pinned subnet followed another interface")
	}
	choices = testLAN()
	n.refresh()
	if n.view.Active != "lan" || n.view.Address != "10.1.5.20" {
		t.Fatal(n.view)
	}
	if _, _, why := n.change(networkPreference{"lan", "10.2.0.0/24"}, n.view.Revision); why != "network" {
		t.Fatal(why)
	}
}

func TestNetworkInstallerAndManualFlags(t *testing.T) {
	n, _ := listenForTest(t, NetworkOptions{Allow: "192.168.54.0/24"}, testLAN)
	if n.view.Active != "lan" || len(n.view.Choices) != 1 || n.view.Ceiling != "192.168.54.0/24" {
		t.Fatal(n.view)
	}
	if _, _, why := n.change(networkPreference{"custom", "192.168.0.0/16"}, n.view.Revision); why != "subnet" {
		t.Fatal(why)
	}
	if _, _, why := n.change(networkPreference{"custom", "192.168.54.30/32"}, n.view.Revision); why != "" {
		t.Fatal(why)
	}
	fixed, _ := listenForTest(t, NetworkOptions{Managed: true}, testLAN)
	if !fixed.view.Managed || fixed.view.Active != "local" {
		t.Fatal(fixed.view)
	}
	if _, _, why := fixed.change(networkPreference{Mode: "lan"}, fixed.view.Revision); why != "managed" {
		t.Fatal(why)
	}
	for _, p := range []networkPreference{{"local", "10.1.0.0/16"}, {"bad", ""}, {"custom", "192.168.0.0/15"}, {"custom", "::1/128"}, {"custom", "192.168.0.5/24"}, {"custom", "8.8.8.8/32"}, {"custom", ""}} {
		if validNetwork(p) {
			t.Fatalf("invalid setting: %+v", p)
		}
	}
}

func TestNetworkSaveRollback(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, ".pulse-network-v1.json")
	if err := os.WriteFile(path, []byte("not valid"), 0600); err != nil {
		t.Fatal(err)
	}
	n, _ := listenForTest(t, NetworkOptions{Directory: dir}, testLAN)
	if n.view.Active != "local" || n.view.Warning != "storage" {
		t.Fatal(n.view)
	}
	orig := n.Addr().String()
	n.path = filepath.Join(dir, "missing", "network.json")
	if _, _, why := n.change(networkPreference{Mode: "lan"}, n.view.Revision); why != "storage" || n.Addr().String() != orig || n.active.IsValid() {
		t.Fatal(why)
	}
	n.path = path
	n.bind = func(kind, addr string) (net.Listener, error) {
		if strings.HasPrefix(addr, "0.0.0.0:") {
			return nil, errors.New("busy")
		}
		return net.Listen(kind, addr)
	}
	if _, _, why := n.change(networkPreference{Mode: "lan"}, n.view.Revision); why != "listen" || n.Addr().String() != orig || n.active.IsValid() {
		t.Fatal(why)
	}
	b, err := os.ReadFile(path)
	if err != nil || string(b) != "not valid" {
		t.Fatal("preference changed on failure")
	}
}

func TestNetworkPreferenceMigration(t *testing.T) {
	dir := t.TempDir()
	opts := NetworkOptions{Directory: dir, LegacyLocal: true}
	n, _ := listenForTest(t, opts, testLAN)
	if n.view.Active != "local" || n.view.Managed {
		t.Fatal("old loopback-only service must remain local and editable")
	}
	if _, status, _ := n.change(networkPreference{Mode: "lan"}, n.view.Revision); status != 200 {
		t.Fatal(status)
	}
	n.Close()
	restarted, _ := listenForTest(t, opts, testLAN)
	if restarted.view.Active != "lan" || !restarted.view.Auto {
		t.Fatal("explicit preference lost after restart")
	}
	restarted.Close()
	for _, raw := range []string{`{"mode":"lan"}`, `{"mode":"lan","cidr":null}`, `{"mode":"lan","cidr":"","extra":1}`} {
		if err := os.WriteFile(n.path, []byte(raw), 0600); err != nil {
			t.Fatal(err)
		}
		bad, _ := listenForTest(t, NetworkOptions{Directory: dir}, testLAN)
		if bad.view.Active != "local" || bad.view.Warning != "storage" {
			t.Fatal("incomplete configuration must not enable LAN")
		}
	}
}

func TestNetworkSingleClientCeiling(t *testing.T) {
	grant := "192.168.54.3/32"
	n, a := listenForTest(t, NetworkOptions{Allow: grant}, testLAN)
	v, status, _ := n.change(networkPreference{Mode: "lan"}, n.view.Revision)
	if status != 200 || v.CIDR != grant || v.Address != "192.168.54.20" || len(v.Choices) != 1 {
		t.Fatal(v)
	}
	for _, client := range []string{"192.168.54.3", "192.168.54.4"} {
		if a.accepts(testRequest("GET", client, v.Address, v.Address+":9610", "/", "")) != (client == "192.168.54.3") {
			t.Fatal("invalid access under /32 ceiling")
		}
	}
}
