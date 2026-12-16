package dashboard

import (
	"context"
	"net/netip"
	"os"
	"testing"
	"time"
)

func TestPeerNamesAcrossOperatingSystems(t *testing.T) {
	target := netip.MustParseAddrPort("192.168.0.37:9610")
	for _, tc := range []struct{ input, want string }{{"node", "node"}, {"Python.exe", "Python.exe"}, {"python3.13", "python3.13"}, {"/tmp/private", ""}, {`C:\Users\name\private.exe`, ""}, {"private\n.exe", ""}} {
		apps := fleetApps{Listeners: []fleetBinding{{Target: target.Addr().String(), Address: "0.0.0.0", Port: 8080, Process: tc.input}}}
		apps.narrow(target)
		if len(apps.Listeners) != 1 || apps.Listeners[0].Process != tc.want {
			t.Fatalf("name %q: %+v", tc.input, apps.Listeners)
		}
	}
}

// An opt-in package smoke test for the actual client and a second local
// Pulse process. It exercises the decoder without relaxing saved peer ACLs.
func TestLocalPlatformPeer(t *testing.T) {
	target := os.Getenv("PULSE_TEST_PEER")
	if target == "" {
		t.Skip("set PULSE_TEST_PEER to a loopback Pulse test server")
	}
	address, err := netip.ParseAddrPort(target)
	if err != nil || !address.Addr().IsLoopback() {
		t.Fatal("test requires a loopback endpoint")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	peer := fetchPeer(ctx, address)
	if peer.Live == nil || peer.Live.System.Platform != os.Getenv("PULSE_TEST_PLATFORM") || peer.Live.System.Architecture == "" || peer.Live.System.Values.RAM == nil {
		t.Fatalf("missing host or platform metadata: %+v", peer)
	}
	t.Logf("decoded peer %s %s %s", peer.Version, peer.Live.System.Platform, peer.Live.System.Architecture)
}
