package dashboard

import (
	"crypto/rand"
	"errors"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"strconv"
	"sync"
)

// Explicit command lines own the binding. An installer may delegate changes
// below its administrator-approved ceiling with -network-ui.
type NetworkOptions struct {
	Listen, Allow, Directory string
	Managed                  bool
	LegacyLocal              bool // Pre-8.1 bare -service meant loopback only.
}

type networkPreference struct {
	Mode string `json:"mode"`
	CIDR string `json:"cidr"`
}

type networkView struct {
	networkPreference
	Active   string          `json:"active"`
	Managed  bool            `json:"managed"`
	Auto     bool            `json:"auto"`
	Port     int             `json:"port"`
	Address  string          `json:"address"`
	Choices  []NetworkChoice `json:"choices"`
	Revision string          `json:"revision"`
	Warning  string          `json:"warning,omitempty"`
	Ceiling  string          `json:"ceiling,omitempty"`
}

// A single http.Server keeps serving while the listener is exchanged. Existing
// keep-alive connections also pass through the current ACL on every request.
type NetworkListener struct {
	mu      sync.RWMutex
	ln      net.Listener
	bind    func(string, string) (net.Listener, error)
	choices func() []NetworkChoice
	path    string
	ceiling netip.Prefix
	active  netip.Prefix
	view    networkView
	closed  bool
}

func ListenDashboard(opt NetworkOptions) (*NetworkListener, Access, error) {
	return listenDashboard(opt, networkChoices, net.Listen)
}

func listenDashboard(opt NetworkOptions, choices func() []NetworkChoice, bind func(string, string) (net.Listener, error)) (*NetworkListener, Access, error) {
	a, err := NewAccess(opt.Allow)
	if err != nil {
		return nil, Access{}, err
	}
	n := &NetworkListener{bind: bind, choices: choices, ceiling: a.prefix}
	n.view = networkView{Managed: opt.Managed, Revision: rand.Text()}
	address := opt.Listen
	if opt.Managed {
		// Preserve even explicit loopback and ephemeral ports used by tests,
		// development and local helpers. Never read preferences for these.
		n.view.Mode = "local"
		if a.prefix.IsValid() {
			n.view.Mode = "custom"
			n.view.CIDR = a.prefix.String()
		}
	} else {
		_, port, err := net.SplitHostPort(address)
		if err != nil {
			return nil, Access{}, err
		}
		n.path = filepath.Join(opt.Directory, ".pulse-network-v1.json")
		if n.ceiling.IsValid() {
			n.view.Ceiling = n.ceiling.String()
		}
		pref := networkPreference{Mode: "lan"}
		if opt.LegacyLocal {
			pref.Mode = "local"
		}
		// An installer with an explicit subnet already authorized that exact
		// range. Do not silently change its policy on upgrade.
		if n.ceiling.IsValid() {
			pref = networkPreference{Mode: "custom", CIDR: n.ceiling.String()}
			for _, choice := range n.available() {
				if choice.CIDR == pref.CIDR {
					pref.Mode = "lan"
					break
				}
			}
		}
		var fields struct {
			Mode string  `json:"mode"`
			CIDR *string `json:"cidr"`
		}
		readErr := readBoundedDeviceFile(n.path, &fields, 2048)
		stored := networkPreference{Mode: fields.Mode}
		if fields.CIDR != nil {
			stored.CIDR = *fields.CIDR
		}
		switch {
		case errors.Is(readErr, os.ErrNotExist):
		case readErr != nil || fields.CIDR == nil || !validNetwork(stored):
			pref = networkPreference{Mode: "local"}
			n.view.Warning = "storage"
		case !n.withinCeiling(stored.CIDR):
			pref = networkPreference{Mode: "local"}
			n.view.Warning = "network"
		default:
			pref = stored
		}
		n.view, n.active = n.resolve(n.view, pref)
		address = bindAddress(port, n.active)
	}
	n.ln, err = bind("tcp4", address)
	if err != nil {
		return nil, Access{}, err
	}
	addr := n.ln.Addr().(*net.TCPAddr)
	n.view.Port = addr.Port
	if opt.Managed {
		n.view.Active = "local"
		n.view.Choices = n.available()
		if a.prefix.IsValid() && !addr.IP.IsLoopback() {
			n.active = a.prefix
			n.view.Active = "custom"
			n.view.Address = chooseAddress(a.prefix, n.view.Choices)
			if !addr.IP.IsUnspecified() {
				n.view.Address = addr.IP.String()
			}
		}
	}
	a.network = n
	return n, a, nil
}

func bindAddress(port string, prefix netip.Prefix) string {
	if prefix.IsValid() {
		return "0.0.0.0:" + port
	}
	return "127.0.0.1:" + port
}

func validNetwork(p networkPreference) bool {
	switch p.Mode {
	case "local":
		return p.CIDR == ""
	case "lan":
		if p.CIDR == "" {
			return true
		}
	case "custom":
	default:
		return false
	}
	prefix, err := netip.ParsePrefix(p.CIDR)
	return err == nil && prefix.Addr().Is4() && prefix.Addr().IsPrivate() && prefix.Bits() >= 16 && prefix.Masked().String() == p.CIDR
}

func (n *NetworkListener) withinCeiling(cidr string) bool {
	if !n.ceiling.IsValid() || cidr == "" {
		return true
	}
	p, err := netip.ParsePrefix(cidr)
	return err == nil && n.ceiling.Contains(p.Addr()) && p.Bits() >= n.ceiling.Bits()
}

func (n *NetworkListener) available() []NetworkChoice {
	out := []NetworkChoice{}
	for _, c := range n.choices() {
		// A narrower administrator grant (including a single client /32)
		// still belongs to this interface, even if it excludes our own IP.
		if n.ceiling.IsValid() && netip.MustParsePrefix(c.CIDR).Contains(n.ceiling.Addr()) && !n.withinCeiling(c.CIDR) {
			c.CIDR = n.ceiling.String()
		}
		if n.withinCeiling(c.CIDR) {
			out = append(out, c)
		}
	}
	return out
}

func chooseAddress(prefix netip.Prefix, choices []NetworkChoice) string {
	for _, c := range choices {
		if ip, err := netip.ParseAddr(c.Address); err == nil && prefix.Contains(ip) {
			return c.Address
		}
	}
	if len(choices) > 0 {
		return choices[0].Address
	}
	return ""
}

func (n *NetworkListener) resolve(v networkView, p networkPreference) (networkView, netip.Prefix) {
	v.networkPreference = p
	v.Auto = p.Mode == "lan" && p.CIDR == ""
	v.Active = "local"
	v.Address = ""
	v.Choices = n.available()
	var prefix netip.Prefix
	switch p.Mode {
	case "lan":
		for _, c := range v.Choices {
			if p.CIDR != "" && c.CIDR != p.CIDR {
				continue
			}
			v.Active = "lan"
			v.Address = c.Address
			v.CIDR = c.CIDR
			prefix = netip.MustParsePrefix(c.CIDR)
			return v, prefix
		}
		v.Warning = "network"
	case "custom":
		prefix = netip.MustParsePrefix(p.CIDR)
		v.Address = chooseAddress(prefix, v.Choices)
		v.Active = "custom"
	}
	return v, prefix
}

func (n *NetworkListener) Addr() net.Addr {
	n.mu.RLock()
	defer n.mu.RUnlock()
	return n.ln.Addr()
}
func (n *NetworkListener) Close() error {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.closed = true
	return n.ln.Close()
}
func (n *NetworkListener) Accept() (net.Conn, error) {
	for {
		n.mu.RLock()
		ln := n.ln
		n.mu.RUnlock()
		conn, err := ln.Accept()
		if err == nil {
			return conn, nil
		}
		n.mu.RLock()
		changed := !n.closed && n.ln != ln
		n.mu.RUnlock()
		if !changed {
			return nil, err
		}
	}
}

// Lock across rebind, durable write and policy publication. A new connection
// cannot receive data under a speculative grant, even if saving fails.
func (n *NetworkListener) apply(next networkView, prefix netip.Prefix, save *networkPreference) string {
	if n.closed {
		return "listen"
	}
	old := n.ln.Addr().String()
	target := bindAddress(strconv.Itoa(n.view.Port), prefix)
	rollback := func() {
		ln, err := n.bind("tcp4", old)
		if err == nil {
			n.ln = ln
			return
		}
		n.closed = true
		n.active = netip.Prefix{}
	}
	if target != old {
		n.ln.Close()
		ln, err := n.bind("tcp4", target)
		if err != nil {
			rollback()
			return "listen"
		}
		n.ln = ln
	}
	if save != nil && writeDeviceJSON(n.path, *save) != nil {
		if target != old {
			n.ln.Close()
			rollback()
		}
		return "storage"
	}
	n.view = next
	n.active = prefix
	return ""
}
