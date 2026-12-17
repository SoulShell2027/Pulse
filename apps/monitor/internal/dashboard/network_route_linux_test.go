package dashboard

import (
	"encoding/binary"
	"fmt"
	"net"
	"net/netip"
	"testing"
)

func TestLinuxDefaultRoutes(t *testing.T) {
	gateway := netip.MustParseAddr("192.168.0.1")
	table := fmt.Sprintf("eth0 00000000 %08X 0003 0 0 10 00000000\n", binary.NativeEndian.Uint32(gateway.AsSlice())) +
		"eth0 00000000 00000000 0001 0 0 20 00000000\n" +
		"eth0 00000000 00000000 0001 0 0 1 00FFFFFF\n" +
		"eth1 00000000 00000000 0001 0 0 1 00000000\n" +
		"eth0 00000000 00000000 0201 0 0 1 00000000\n" +
		"eth0 00000000 00000000 0000 0 0 1 00000000\n" +
		"eth0 00000000 00000000 0003 0 0 X 00000000\n" +
		"bad line\n"
	got := linuxNetworkHints([]net.Interface{{Name: "eth0", Index: 2}}, table)
	if len(got) != 1 || got[2].metric != 10 || got[2].gateway != gateway {
		t.Fatalf("unexpected Linux route preferences: %+v", got)
	}
}
