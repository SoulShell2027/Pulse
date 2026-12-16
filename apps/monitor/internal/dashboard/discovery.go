package dashboard

import (
	"encoding/binary"
	"encoding/json"
	"maps"
	"net"
	"net/http"
	"net/netip"
	"slices"
	"sync"
	"time"
)

// The entire packet is a magic number, a wire version and the TCP port.
// No addresses, names, host identifiers or URLs can be supplied in the payload.
const (
	beaconHeader   = "PULSE\x01"
	beaconEvery    = 20 * time.Second
	candidateAge   = 75 * time.Second
	candidateLimit = 64
)

// Administratively scoped IPv4 multicast, sent with TTL 1.
var beaconGroup = netip.MustParseAddrPort("239.255.96.10:49610")

type candidate struct {
	Address  netip.AddrPort `json:"address"`
	LastSeen int64          `json:"lastSeen"`
}

type discoveryView struct {
	Enabled    bool        `json:"enabled"`
	Status     string      `json:"status"`
	Candidates []candidate `json:"candidates"`
}

type deviceDiscovery struct {
	mu     sync.Mutex
	status string
	seen   map[netip.Addr]candidate
}

type lanLink struct {
	index  int
	subnet netip.Prefix // unmasked, preserving the selected interface address
}

// All local IPv4 addresses are excluded, including secondary and inactive ones.
type lanScope struct {
	lanLink
	self map[netip.Addr]bool
}

func (s *lanScope) consider(index int, flags net.Flags, network netip.Prefix, allow netip.Prefix, bind netip.Addr) {
	ip := network.Addr()
	if !ip.Is4() {
		return
	}
	s.self[ip] = true
	// Multicast can be heard by the entire local link. Do not use a
	// subnet wider than the operator's authorization or a tunnel.
	const required = net.FlagUp | net.FlagMulticast | net.FlagBroadcast
	if flags&required != required || flags&(net.FlagLoopback|net.FlagPointToPoint) != 0 ||
		!ip.IsPrivate() || !allow.Contains(ip) || network.Bits() < allow.Bits() || network.Bits() > 30 ||
		(!bind.IsUnspecified() && bind != ip) {
		return
	}
	// Use just one matching link. An explicit HTTP bind takes precedence
	// over wildcard selection and pins the announcement to that address.
	if !s.subnet.IsValid() || index < s.index || index == s.index && ip.Less(s.subnet.Addr()) {
		s.lanLink = lanLink{index, network}
	}
}

func activeLAN(allow netip.Prefix, bind netip.Addr) (lanScope, error) {
	s := lanScope{self: make(map[netip.Addr]bool)}
	interfaces, err := net.Interfaces()
	if err != nil {
		return lanScope{}, err
	}
	for _, nic := range interfaces {
		entries, err := nic.Addrs()
		if err != nil {
			return lanScope{}, err
		}
		for _, a := range entries {
			if n, ok := a.(*net.IPNet); ok {
				ip, ok := netip.AddrFromSlice(n.IP)
				bits, size := n.Mask.Size()
				if ok && size == 32 {
					s.consider(nic.Index, nic.Flags, netip.PrefixFrom(ip.Unmap(), bits), allow, bind)
				}
			}
		}
	}
	return s, nil
}

func beacon(port uint16) []byte {
	return binary.BigEndian.AppendUint16([]byte(beaconHeader), port)
}

func (s lanScope) accept(remote netip.AddrPort, packet []byte) (netip.AddrPort, bool) {
	ip := remote.Addr()
	if remote.Port() != beaconGroup.Port() || !ip.Is4() || !ip.IsPrivate() || s.self[ip] ||
		!s.subnet.Contains(ip) || ip == s.subnet.Masked().Addr() || !s.subnet.Contains(ip.Next()) ||
		len(packet) != len(beaconHeader)+2 || string(packet[:len(beaconHeader)]) != beaconHeader {
		return netip.AddrPort{}, false
	}
	port := binary.BigEndian.Uint16(packet[len(beaconHeader):])
	return netip.AddrPortFrom(ip, port), port != 0
}

func (d *deviceDiscovery) setStatus(status string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.status = status
	if status != "listening" {
		d.seen = nil
	} else {
		d.expire(time.Now().UnixMilli())
	}
}

func (d *deviceDiscovery) expire(now int64) {
	for ip, c := range d.seen {
		if now < c.LastSeen || now-c.LastSeen >= candidateAge.Milliseconds() {
			delete(d.seen, ip)
		}
	}
}

func (d *deviceDiscovery) record(address netip.AddrPort, now int64) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.seen == nil {
		d.seen = make(map[netip.Addr]candidate)
	}
	// Only the most recent port from a given source occupies space.
	if _, ok := d.seen[address.Addr()]; !ok && len(d.seen) >= candidateLimit {
		d.expire(now)
		if len(d.seen) >= candidateLimit {
			return
		}
	}
	d.seen[address.Addr()] = candidate{address, now}
}

func (d *deviceDiscovery) view(targets []deviceTarget, now int64) discoveryView {
	d.mu.Lock()
	v := discoveryView{Enabled: d.status != "", Status: d.status, Candidates: []candidate{}}
	if !v.Enabled {
		v.Status = "disabled"
	}
	d.expire(now)
	pending := maps.Clone(d.seen)
	d.mu.Unlock()
	if v.Status != "listening" || len(pending) == 0 {
		return v
	}
	// The suggestion set is bounded, whereas the saved device list is not.
	for _, t := range targets {
		if pending[t.Address.Addr()].Address == t.Address {
			delete(pending, t.Address.Addr())
		}
	}
	for _, c := range pending {
		v.Candidates = append(v.Candidates, c)
	}
	slices.SortFunc(v.Candidates, func(a, b candidate) int {
		if a.LastSeen > b.LastSeen {
			return -1
		}
		if a.LastSeen < b.LastSeen {
			return 1
		}
		return a.Address.Compare(b.Address)
	})
	return v
}

// A read only returns untrusted, in-memory suggestions. Only the existing,
// explicit device save path may validate a peer or grant access.
func (d *deviceList) serveDiscovery(w http.ResponseWriter, r *http.Request) {
	if !localDeviceRequest(r) || r.Method != http.MethodGet {
		deviceError(w, 403, "forbidden")
		return
	}
	if r.URL.RawQuery != "" {
		deviceError(w, 400, "invalid")
		return
	}
	d.mu.Lock()
	if d.invalid || d.config.path == "" {
		d.mu.Unlock()
		deviceError(w, 500, "storage")
		return
	}
	targets := d.targets // published slices are immutable
	d.mu.Unlock()
	v := d.discovery.view(targets, time.Now().UnixMilli())
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}
