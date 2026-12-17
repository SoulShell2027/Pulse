package dashboard

import (
	"net/netip"
	"testing"

	"golang.org/x/sys/windows"
)

func TestWindowsDefaultRouteMetrics(t *testing.T) {
	hints := make(networkHints)
	addWindowsRoutes(hints, map[int]uint32{2: 40, 3: 15}, []windows.MibIpForwardRow2{
		{InterfaceIndex: 1, ValidLifetime: 0},
		{InterfaceIndex: 2, ValidLifetime: 100, Metric: 5},
		{InterfaceIndex: 3, ValidLifetime: 100, Metric: 8},
		{InterfaceIndex: 3, ValidLifetime: 100, Metric: 7, NextHop: windows.RawSockaddrInet{Family: windows.AF_INET, Data: [6]uint32{0x0100a8c0}}},
		{InterfaceIndex: 4, ValidLifetime: 100, DestinationPrefix: windows.IpAddressPrefix{PrefixLength: 24}},
		{InterfaceIndex: 5, ValidLifetime: 100, Loopback: 1},
	})
	if len(hints) != 2 || hints[2].metric != 45 || hints[3].metric != 22 || hints[3].gateway != netip.MustParseAddr("192.168.0.1") {
		t.Fatalf("unexpected Windows route preferences: %+v", hints)
	}
}
