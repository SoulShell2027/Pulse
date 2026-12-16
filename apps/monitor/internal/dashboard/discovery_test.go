package dashboard

import (
	"bytes"
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"slices"
	"testing"
	"time"
)

const discoverPath = "/api/devices/discovery"
const upLAN = net.FlagUp | net.FlagMulticast | net.FlagBroadcast

func TestDiscoveryRejectsMissingAuthorization(t *testing.T) {
	for _, tc := range []struct{ cidr, bind string }{
		{"", "0.0.0.0:9610"},
		{"192.168.234.0/24", "127.0.0.1:9610"},
		{"192.168.234.0/24", "192.168.235.7:9610"},
		{"192.168.234.0/24", "[::]:9610"},
		{"192.168.234.0/24", "0.0.0.0:0"},
	} {
		cfg := testConfig(t)
		access, err := NewAccess(tc.cidr)
		if err != nil {
			t.Fatal(err)
		}
		cfg.prefix = access.prefix
		m := &Monitor{devices: cfg.open()}
		// Pre-cancel even though these cases must return before creating a socket.
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		stop := m.StartDiscovery(ctx, netip.MustParseAddrPort(tc.bind))
		v := m.devices.discovery.view(nil, 0)
		stop()
		if !v.Enabled || v.Status != "no_lan" || len(v.Candidates) != 0 {
			t.Fatalf("%+v: %+v", tc, v)
		}
	}
}

func TestDiscoveryInterfacePolicy(t *testing.T) {
	allow := netip.MustParsePrefix("192.168.234.0/24")
	for _, tc := range []struct {
		local, bind string
		flags       net.Flags
		ok          bool
	}{
		{localTestIP + "/24", "0.0.0.0", upLAN, true},
		{localTestIP + "/24", localTestIP, upLAN, true},
		{localTestIP + "/24", testPeerIP, upLAN, false},
		{localTestIP + "/24", "0.0.0.0", upLAN &^ net.FlagUp, false},
		{localTestIP + "/24", "0.0.0.0", upLAN &^ net.FlagMulticast, false},
		{localTestIP + "/24", "0.0.0.0", upLAN | net.FlagPointToPoint, false},
		{localTestIP + "/24", "0.0.0.0", upLAN | net.FlagLoopback, false},
		{localTestIP + "/16", "0.0.0.0", upLAN, false},
		{localTestIP + "/32", "0.0.0.0", upLAN, false},
		{"192.168.235.99/24", "0.0.0.0", upLAN, false},
		{"203.0.113.4/24", "0.0.0.0", upLAN, false},
	} {
		s := lanScope{self: make(map[netip.Addr]bool)}
		s.consider(1, tc.flags, netip.MustParsePrefix(tc.local), allow, netip.MustParseAddr(tc.bind))
		if s.subnet.IsValid() != tc.ok {
			t.Fatalf("%+v: %+v", tc, s)
		}
	}
}

func simulatedLAN() lanScope {
	s := lanScope{self: make(map[netip.Addr]bool)}
	for i, ip := range []string{"192.168.234.90", "192.168.234.92", localTestIP} {
		s.consider(5-i, upLAN, netip.MustParsePrefix(ip+"/24"), netip.MustParsePrefix("192.168.0.0/16"), netip.IPv4Unspecified())
	}
	return s
}

func TestDiscoverySourceAndPayload(t *testing.T) {
	s := simulatedLAN()
	if s.subnet.Addr().String() != localTestIP {
		t.Fatal(s)
	}
	src := netip.MustParseAddrPort(testPeerIP + ":49610")
	for _, port := range []uint16{1, 9610, 65535} {
		packet := beacon(port)
		got, ok := s.accept(src, packet)
		if len(packet) != 8 || !ok || got != netip.AddrPortFrom(src.Addr(), port) {
			t.Fatalf("%x: %s", packet, got)
		}
	}
	for _, bad := range []string{
		localTestIP + ":49610", "192.168.234.90:49610", "192.168.234.0:49610", "192.168.234.255:49610",
		"192.168.235.1:49610", "127.0.0.1:49610", "203.0.113.4:49610", "[::ffff:192.168.234.42]:49610",
		"[::1]:49610", testPeerIP + ":5555",
	} {
		if _, ok := s.accept(netip.MustParseAddrPort(bad), beacon(9610)); ok {
			t.Fatal(bad)
		}
	}
	for _, bad := range [][]byte{nil, beacon(0), beacon(9610)[:7], append(beacon(9610), 0), []byte("OTHERv11"), []byte("PULSE\x02\x00\x01"), []byte("http://192.168.234.35:9610/")} {
		if _, ok := s.accept(src, bad); ok {
			t.Fatalf("accepted %x", bad)
		}
	}
}

func TestDiscoveryRetention(t *testing.T) {
	d := &deviceDiscovery{}
	d.setStatus("listening")
	ip := netip.MustParseAddr("192.168.234.1")
	const now = int64(1700000000000)
	for i := range candidateLimit + 5 {
		d.record(netip.AddrPortFrom(ip, 9610), now+int64(i))
		ip = ip.Next()
	}
	first := netip.MustParseAddrPort("192.168.234.1:9611")
	d.record(first, now+1000)
	got := d.view(nil, now+1000)
	if len(got.Candidates) != candidateLimit || got.Candidates[0] != (candidate{first, now + 1000}) {
		t.Fatal(got)
	}
	for _, c := range got.Candidates[1:] {
		if c.Address.Addr() == first.Addr() {
			t.Fatal("duplicate source")
		}
	}
	if got := d.view([]deviceTarget{{Address: first}}, now+candidateAge.Milliseconds()+100); len(got.Candidates) != 0 {
		t.Fatal(got)
	}
	if got := d.view(nil, now+candidateAge.Milliseconds()+1000); len(got.Candidates) != 0 {
		t.Fatal(got)
	}
	d.record(first, now)
	if got := d.view(nil, now-1); len(got.Candidates) != 0 {
		t.Fatal("clock rollback", got)
	}
}

func TestDiscoveryLocalReadOnly(t *testing.T) {
	cfg := testConfig(t)
	h, d := testDashboard(cfg, func(context.Context, netip.AddrPort) deviceReport { panic("discovery must never trigger a fetch") })
	read := func(r *http.Request, want int) discoveryView {
		t.Helper()
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		var v discoveryView
		if w.Code != want || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%d %v %s", w.Code, w.Header(), w.Body)
		}
		if want == 200 && (json.Unmarshal(w.Body.Bytes(), &v) != nil || v.Candidates == nil) {
			t.Fatal(w.Body)
		}
		return v
	}
	local := func() *http.Request { return appRequest(localTestIP, localTestIP, discoverPath) }
	if v := read(local(), 200); v.Enabled || v.Status != "disabled" || len(v.Candidates) != 0 {
		t.Fatal(v)
	}
	d.discovery.setStatus("listening")
	addr := netip.MustParseAddrPort(testPeerIP + ":9777")
	c := candidate{addr, time.Now().UnixMilli()}
	d.discovery.record(c.Address, c.LastSeen)
	read(appRequest(testPeerIP, localTestIP, discoverPath), 403)
	read(appRequest(localTestIP, localTestIP, discoverPath+"?run=1"), 400)
	for _, key := range []string{"X-Forwarded-For", "Forwarded", "Via", "X-Real-IP", "Sec-Fetch-Site"} {
		r := local()
		r.Header.Set(key, "same-site")
		read(r, 403)
	}
	r := local()
	r.Method = http.MethodHead
	read(r, 403)
	r.Method = http.MethodPut
	read(r, 405)
	if v := read(local(), 200); !v.Enabled || v.Status != "listening" || !slices.Equal(v.Candidates, []candidate{c}) {
		t.Fatal(v)
	}
	if _, err := os.Stat(cfg.path); !os.IsNotExist(err) || len(d.targets) != 0 {
		t.Fatal("discovery modified the device list")
	}
	d.targets = []deviceTarget{{Address: addr}}
	if v := read(local(), 200); len(v.Candidates) != 0 {
		t.Fatal(v)
	}
	d.invalid = true
	read(local(), 500)
}

// No test opens a UDP socket. Fake one peer, then block on read until closed.
type simulatedBeacon struct {
	sent            []byte
	dest            netip.AddrPort
	calls           int
	reads           int
	blocked, closed chan struct{}
}

func (f *simulatedBeacon) Close() error                { close(f.closed); return nil }
func (f *simulatedBeacon) SetDeadline(time.Time) error { return nil }
func (f *simulatedBeacon) WriteToUDPAddrPort(p []byte, to netip.AddrPort) (int, error) {
	f.sent = bytes.Clone(p)
	f.dest = to
	f.calls++
	return len(p), nil
}
func (f *simulatedBeacon) ReadFromUDPAddrPort(p []byte) (int, netip.AddrPort, error) {
	f.reads++
	if f.reads == 1 {
		return copy(p, beacon(9611)), netip.MustParseAddrPort(testPeerIP + ":49610"), nil
	}
	close(f.blocked)
	<-f.closed
	return 0, netip.AddrPort{}, net.ErrClosed
}

func TestDiscoveryCancellationAndNoReplies(t *testing.T) {
	d := &deviceDiscovery{}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	f := &simulatedBeacon{blocked: make(chan struct{}), closed: make(chan struct{})}
	go func() {
		defer close(done)
		d.run(ctx, 9610, func() (lanScope, error) { return simulatedLAN(), nil },
			func(local netip.Addr) (beaconSocket, error) {
				if local.String() != localTestIP {
					t.Errorf("selected %s", local)
				}
				return f, nil
			})
	}()
	select {
	case <-f.blocked:
	case <-time.After(2 * time.Second):
		t.Fatal("receiver not reached")
	}
	if v := d.view(nil, time.Now().UnixMilli()); v.Status != "listening" || len(v.Candidates) != 1 || v.Candidates[0].Address.String() != testPeerIP+":9611" {
		t.Fatal(v)
	}
	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("receiver leaked")
	}
	if f.calls != 1 || f.dest != beaconGroup || !f.dest.Addr().IsMulticast() || !bytes.Equal(f.sent, beacon(9610)) {
		t.Fatal(f)
	}
	if v := d.view(nil, time.Now().UnixMilli()); v.Enabled || len(v.Candidates) != 0 {
		t.Fatal(v)
	}
}

func TestDiscoveryUnavailableDoesNotFallBack(t *testing.T) {
	for _, tc := range []struct {
		name, status string
		link         lanScope
		err          error
	}{
		{"no licensed interface", "no_lan", lanScope{}, nil},
		{"failed to enumerate", "unavailable", lanScope{}, os.ErrPermission},
		{"join denied", "unavailable", simulatedLAN(), nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			done := make(chan struct{})
			d := &deviceDiscovery{}
			d.setStatus("listening")
			d.record(netip.MustParseAddrPort(testPeerIP+":9610"), time.Now().UnixMilli())
			go func() {
				defer close(done)
				d.run(ctx, 9610, func() (lanScope, error) { return tc.link, tc.err }, func(ip netip.Addr) (beaconSocket, error) {
					if !tc.link.subnet.IsValid() || ip != tc.link.subnet.Addr() {
						t.Errorf("unauthorized multicast selection %s", ip)
					}
					return nil, os.ErrPermission
				})
			}()
			limit := time.Now().Add(time.Second)
			for {
				v := d.view(nil, time.Now().UnixMilli())
				if v.Status == tc.status && len(v.Candidates) == 0 {
					break
				}
				if time.Now().After(limit) {
					t.Fatalf("status %+v", v)
				}
				time.Sleep(time.Millisecond)
			}
			cancel()
			select {
			case <-done:
			case <-time.After(time.Second):
				t.Fatal("worker did not stop")
			}
		})
	}
}
