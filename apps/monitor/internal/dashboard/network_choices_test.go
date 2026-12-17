package dashboard

import (
	"encoding/json"
	"errors"
	"net"
	"net/netip"
	"slices"
	"testing"
)

func choiceAddress(ip string, bits int) net.Addr {
	return &net.IPNet{IP: net.ParseIP(ip), Mask: net.CIDRMask(bits, 32)}
}

func TestNetworkChoicesStableAndScoped(t *testing.T) {
	nics := []net.Interface{
		{Index: 8, Name: "以太网 2", Flags: net.FlagUp},
		{Index: 4, Name: "Wi-Fi", Flags: net.FlagUp | net.FlagBroadcast},
		{Index: 1, Name: "en0", Flags: net.FlagUp},
		{Index: 6, Name: "eth0", Flags: net.FlagUp},
		{Index: 2, Name: "enp5s0", Flags: net.FlagUp},
	}
	addrs := map[int][]net.Addr{
		1: {choiceAddress("10.2.81.17", 8)},
		2: {choiceAddress("172.16.4.130", 25)},
		4: {choiceAddress("192.168.10.123", 24), choiceAddress("192.168.10.20", 24), choiceAddress("192.168.2.9", 20)},
		6: {choiceAddress("172.31.255.254", 30)},
		8: {choiceAddress("192.168.10.3", 24), choiceAddress("10.5.0.55", 28)},
	}
	lookup := func(n *net.Interface) ([]net.Addr, error) { return addrs[n.Index], nil }
	want := []NetworkChoice{
		{"en0", "10.2.81.17", "10.2.81.0/24"},
		{"enp5s0", "172.16.4.130", "172.16.4.128/25"},
		{"Wi-Fi", "192.168.2.9", "192.168.2.0/24"},
		{"Wi-Fi", "192.168.10.20", "192.168.10.0/24"},
		{"eth0", "172.31.255.254", "172.31.255.252/30"},
		{"以太网 2", "10.5.0.55", "10.5.0.48/28"},
	}
	for range 2 {
		if got := choicesForInterfaces(nics, lookup, nil); !slices.Equal(got, want) {
			t.Fatalf("got %+v, want %+v", got, want)
		}
		slices.Reverse(nics)
		for _, values := range addrs {
			slices.Reverse(values)
		}
	}
}

func TestNetworkChoicesSkipTunnelsAndHostBridges(t *testing.T) {
	nics := []net.Interface{
		{Name: "en0"},
		{Name: "Ethernet", Flags: net.FlagUp | net.FlagLoopback},
		{Name: "en1", Flags: net.FlagUp | net.FlagPointToPoint},
	}
	for _, name := range []string{
		"vEthernet (WSL)", "vEthernet (Default Switch)", "VMware Network Adapter VMnet8",
		"VirtualBox Host-Only Network", "Hyper-V", "本地连接* 12", "虚拟网卡",
		"TAP-Windows Adapter V9", "Office VPN", "WireGuard Tunnel", "Tailscale",
		"ZeroTier One", "utun3", "awdl0", "bridge0", "llw0", "vmenet1", "gif0",
		"docker0", "br-ad822", "br0", "virbr0", "veth1234", "cni0", "flannel.1",
		"tun0", "tap0", "wg0", "ztp3z7e", "ppp1", "vxlan0", "", "bad\nname",
	} {
		nics = append(nics, net.Interface{Name: name, Flags: net.FlagUp})
	}
	got := choicesForInterfaces(nics, func(n *net.Interface) ([]net.Addr, error) {
		t.Fatalf("unexpected address lookup for %q", n.Name)
		return nil, nil
	}, nil)
	if b, err := json.Marshal(got); err != nil || string(b) != "[]" {
		t.Fatalf("empty choices must serialize as [], got %s, %v", b, err)
	}
	for _, name := range []string{"eth0", "ens33", "eno1", "wlan0", "wlp2s0", "en0", "以太网", "Wi-Fi", "Broadcom Ethernet"} {
		if !lanCandidate(net.Interface{Name: name, Flags: net.FlagUp}) {
			t.Errorf("unexpectedly filtered %q", name)
		}
	}
}

func TestNetworkChoicesRejectNonLANAndUnknownMasks(t *testing.T) {
	var missing *net.IPNet
	addrs := []net.Addr{
		nil, missing, &net.IPAddr{IP: net.ParseIP("10.1.1.2")},
		&net.IPNet{IP: net.ParseIP("fd00::1"), Mask: net.CIDRMask(64, 128)},
		&net.IPNet{IP: net.ParseIP("10.1.2.3"), Mask: net.IPMask{255, 0, 255, 0}},
		&net.IPNet{IP: net.IP{1}, Mask: net.CIDRMask(24, 32)},
		choiceAddress("10.0.0.8", 31), choiceAddress("192.168.1.99", 32),
	}
	for _, ip := range []string{"0.0.0.0", "127.0.0.1", "169.254.7.2", "100.64.3.2", "172.15.255.255",
		"172.32.0.1", "192.169.2.5", "192.0.2.5", "224.0.0.1", "255.255.255.255"} {
		addrs = append(addrs, choiceAddress(ip, 24))
	}
	nics := []net.Interface{{Name: "en0", Flags: net.FlagUp}, {Name: "eth0", Flags: net.FlagUp}}
	read := func(n *net.Interface) ([]net.Addr, error) {
		if n.Name == "en0" {
			return nil, errors.New("interface disappeared")
		}
		return addrs, nil
	}
	if got := choicesForInterfaces(nics, read, nil); got == nil || len(got) != 0 {
		t.Fatalf("unexpected choices: %+v", got)
	}
	addrs = append(addrs, &net.IPNet{IP: net.IP{10, 11, 12, 13}, Mask: net.CIDRMask(12, 32)})
	if got := choicesForInterfaces(nics, read, nil); len(got) != 1 || got[0].CIDR != "10.11.12.0/24" {
		t.Fatalf("adapter failure hid a valid network: %+v", got)
	}
}

func TestNetworkChoicesPreferActiveDefaultBeforeDedup(t *testing.T) {
	const live = net.FlagUp | net.FlagRunning
	nics := []net.Interface{
		{Index: 1, Name: "Ethernet", Flags: net.FlagUp},
		{Index: 2, Name: "Ethernet 2", Flags: live},
		{Index: 3, Name: "utun5", Flags: live},
		{Index: 4, Name: "Ethernet 4", Flags: live},
		{Index: 5, Name: "Wi-Fi", Flags: live},
		{Index: 6, Name: "en0", Flags: live},
	}
	addrs := map[int][]net.Addr{
		1: {choiceAddress("192.168.0.11", 24)},
		2: {choiceAddress("172.17.0.3", 24)},
		5: {choiceAddress("10.0.0.2", 24), choiceAddress("192.168.0.21", 24)},
		6: {choiceAddress("10.1.0.3", 24)},
	}
	read := func(n *net.Interface) ([]net.Addr, error) {
		if _, ok := addrs[n.Index]; !ok {
			t.Fatalf("unexpected lookup on %s", n.Name)
		}
		return addrs[n.Index], nil
	}
	hints := networkHints{4: {excluded: true}}
	hints.addDefault(1, 1, netip.MustParseAddr("192.168.0.1"))
	hints.addDefault(2, 30, netip.MustParseAddr("172.17.0.1"))
	hints.addDefault(3, 1, netip.Addr{})
	hints.addDefault(4, 1, netip.Addr{})
	hints.addDefault(5, 20, netip.MustParseAddr("192.168.0.1"))
	hints.addDefault(5, 40, netip.MustParseAddr("10.0.0.1"))
	want := []NetworkChoice{
		{"Wi-Fi", "192.168.0.21", "192.168.0.0/24"},
		{"Wi-Fi", "10.0.0.2", "10.0.0.0/24"},
		{"Ethernet 2", "172.17.0.3", "172.17.0.0/24"},
		{"en0", "10.1.0.3", "10.1.0.0/24"},
	}
	for range 2 {
		if got := choicesForInterfaces(nics, read, hints); !slices.Equal(got, want) {
			t.Fatalf("got %+v, want %+v", got, want)
		}
		slices.Reverse(nics)
	}
}

func TestNetworkChoicesFallbackPrefersLiveEthernet(t *testing.T) {
	nics := []net.Interface{
		{Index: 1, Name: "en1", Flags: net.FlagUp},
		{Index: 2, Name: "en2", Flags: net.FlagUp | net.FlagRunning},
		{Index: 3, Name: "en3", Flags: net.FlagUp | net.FlagRunning | net.FlagBroadcast, HardwareAddr: make(net.HardwareAddr, 6)},
	}
	read := func(n *net.Interface) ([]net.Addr, error) {
		return []net.Addr{choiceAddress("10.0.0.1", 24)}, nil
	}
	if got := choicesForInterfaces(nics, read, nil); len(got) != 1 || got[0].Name != "en3" {
		t.Fatalf("unexpected fallback: %+v", got)
	}
}
