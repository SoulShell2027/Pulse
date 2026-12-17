package dashboard

import (
	"net"
	"net/netip"
	"sort"
	"strings"
	"unicode"
)

// NetworkChoice describes a local IPv4 attachment and its suggested LAN.
type NetworkChoice struct {
	Name    string `json:"name"`
	Address string `json:"address"`
	CIDR    string `json:"cidr"`
}

// RecommendedLAN lets the Windows installer use the dashboard's exact
// selection before creating a firewall rule. Never guess a missing subnet.
func RecommendedLAN() string {
	if choices := networkChoices(); len(choices) != 0 {
		return choices[0].CIDR
	}
	return ""
}

func networkChoices() []NetworkChoice {
	nics, err := net.Interfaces()
	if err != nil {
		return []NetworkChoice{}
	}
	return choicesForInterfaces(nics, (*net.Interface).Addrs, localNetworkHints(nics))
}

type networkHint struct {
	excluded bool // Additional platform evidence, e.g. a virtual driver.
	routed   bool
	metric   uint64
	gateway  netip.Addr
}

type networkHints map[int]networkHint

func (h networkHints) addDefault(index int, metric uint64, gateway netip.Addr) {
	old := h[index]
	if old.excluded || old.routed && (old.metric < metric || old.metric == metric && !gateway.Less(old.gateway)) {
		return
	}
	h[index] = networkHint{routed: true, metric: metric, gateway: gateway}
}

// Go exposes the interface name and flags, not a portable physical-adapter
// bit. Exclude recognizable host bridges and tunnels. A guest's ordinary
// eth0/ens*/en* remains eligible, including under WSL.
func lanCandidate(nic net.Interface) bool {
	if nic.Flags&net.FlagUp == 0 || nic.Flags&(net.FlagLoopback|net.FlagPointToPoint) != 0 {
		return false
	}
	name := strings.ToLower(strings.TrimSpace(nic.Name))
	if name == "" || strings.IndexFunc(nic.Name, unicode.IsControl) >= 0 {
		return false
	}
	return !virtualAdapter(name)
}

func virtualAdapter(name string) bool {
	for _, token := range []string{
		"virtual", "vbox", "vmware", "vmnet", "hyper-v", "vethernet", "host-only", "loopback",
		"vpn", "tunnel", "wireguard", "wintun", "tap-windows", "tailscale", "zerotier",
		"anyconnect", "openconnect", "hamachi", "netbird", "nordlynx", "cloudflare warp",
		"docker", "bridge", "wi-fi direct", "local area connection*", "本地连接*",
		"虚拟", "虛擬", "隧道", "环回", "回环", "网桥", "網橋",
	} {
		if strings.Contains(name, token) {
			return true
		}
	}
	for _, prefix := range []string{
		"veth", "virbr", "br-", "vmenet", "cni", "flannel", "cali", "podman", "lxcbr", "lxdbr", "kube-",
		"tun", "utun", "tap", "wg", "zt", "ppp", "ipsec", "awdl", "llw", "p2p", "gif", "stf", "vxlan",
	} {
		if strings.HasPrefix(name, prefix) {
			return true
		}
	}
	// Linux br0, br1, etc. Avoid treating all names beginning with "br" as bridges.
	return len(name) > 2 && name[:2] == "br" && name[2] >= '0' && name[2] <= '9'
}

func choicesForInterfaces(nics []net.Interface, addresses func(*net.Interface) ([]net.Addr, error), hints networkHints) []NetworkChoice {
	type candidate struct {
		index    int
		name     string
		ip       netip.Addr
		lan      netip.Prefix
		running  bool
		ethernet bool
		route    networkHint
		onLink   bool
	}
	var found []candidate
	for i := range nics {
		nic := &nics[i]
		hint := hints[nic.Index]
		if hint.excluded || !lanCandidate(*nic) {
			continue
		}
		entries, err := addresses(nic)
		if err != nil {
			continue // A disappearing interface must not hide other choices.
		}
		for _, a := range entries {
			network, ok := a.(*net.IPNet)
			if !ok || network == nil {
				continue
			}
			ip, ok := netip.AddrFromSlice(network.IP)
			ip = ip.Unmap()
			ones, width := network.Mask.Size()
			if !ok || !ip.Is4() || !ip.IsPrivate() || width != 32 || ones > 30 {
				continue
			}
			// Never recommend more than /24, or widen a smaller actual LAN.
			lan := netip.PrefixFrom(ip, max(24, ones)).Masked()
			found = append(found, candidate{
				index: nic.Index, name: nic.Name, ip: ip, lan: lan,
				running:  nic.Flags&net.FlagRunning != 0,
				ethernet: nic.Flags&net.FlagBroadcast != 0 && len(nic.HardwareAddr) == 6,
				route:    hint,
				onLink:   netip.PrefixFrom(ip, ones).Contains(hint.gateway),
			})
		}
	}
	// Sort before de-duplication: a stale device must not hide a working
	// attachment to the same subnet. Prefer an address on the gateway's LAN
	// when a single interface has aliases. Route hints are always optional.
	sort.Slice(found, func(i, j int) bool {
		a, b := found[i], found[j]
		if a.running != b.running {
			return a.running
		}
		if a.route.routed != b.route.routed {
			return a.route.routed
		}
		if a.route.metric != b.route.metric {
			return a.route.metric < b.route.metric
		}
		if a.onLink != b.onLink {
			return a.onLink
		}
		if a.ethernet != b.ethernet {
			return a.ethernet
		}
		if a.index != b.index {
			return a.index < b.index
		}
		if a.ip != b.ip {
			return a.ip.Less(b.ip)
		}
		if a.lan.Bits() != b.lan.Bits() {
			return a.lan.Bits() > b.lan.Bits()
		}
		return a.name < b.name
	})
	out := make([]NetworkChoice, 0, len(found))
	seen := make(map[netip.Prefix]bool)
	for _, c := range found {
		if !seen[c.lan] {
			seen[c.lan] = true
			out = append(out, NetworkChoice{Name: c.name, Address: c.ip.String(), CIDR: c.lan.String()})
		}
	}
	return out
}
