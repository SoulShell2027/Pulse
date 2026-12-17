package dashboard

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"time"
)

// Network management is narrower than device management: require a
// loopback TCP connection, a loopback Host and the actual dashboard port.
func networkLocal(r *http.Request) bool {
	if !localDeviceRequest(r) {
		return false
	}
	here := r.Context().Value(http.LocalAddrContextKey).(*net.TCPAddr)
	host, port, err := net.SplitHostPort(r.Host)
	if err != nil {
		host, port = r.Host, "80"
	}
	return here.IP.IsLoopback() && (host == "127.0.0.1" || strings.EqualFold(host, "localhost")) && port == strconv.Itoa(here.Port)
}

func (n *NetworkListener) serveNetwork(w http.ResponseWriter, r *http.Request) {
	if !networkLocal(r) {
		deviceError(w, 403, "forbidden")
		return
	}
	if r.URL.RawQuery != "" {
		deviceError(w, 400, "invalid")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if r.Method == http.MethodGet {
		n.refresh()
		n.mu.RLock()
		view := n.view
		n.mu.RUnlock()
		json.NewEncoder(w).Encode(view)
		return
	}
	if r.Method != http.MethodPut {
		deviceError(w, 405, "invalid")
		return
	}
	origin, marker := r.Header.Values("Origin"), r.Header.Values("X-Pulse-Network")
	if len(origin) != 1 || origin[0] != "http://"+r.Host || len(marker) != 1 || marker[0] != "1" {
		deviceError(w, 403, "forbidden")
		return
	}
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
		deviceError(w, 415, "invalid")
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, 2049))
	var req struct {
		Mode     string  `json:"mode"`
		CIDR     *string `json:"cidr"`
		Revision string  `json:"revision"`
	}
	if err != nil || len(raw) > 2048 || !decodeDeviceJSON(raw, &req) || req.CIDR == nil || req.Revision == "" {
		deviceError(w, 400, "invalid")
		return
	}
	view, status, reason := n.change(networkPreference{req.Mode, *req.CIDR}, req.Revision)
	if reason != "" {
		deviceError(w, status, reason)
		return
	}
	json.NewEncoder(w).Encode(view)
}

func (n *NetworkListener) change(p networkPreference, revision string) (networkView, int, string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.view.Managed {
		return networkView{}, 403, "managed"
	}
	if revision != n.view.Revision {
		return networkView{}, 409, "conflict"
	}
	if !validNetwork(p) {
		return networkView{}, 400, "invalid"
	}
	if !n.withinCeiling(p.CIDR) {
		return networkView{}, 400, "subnet"
	}
	v := n.view
	v.Warning = ""
	next, prefix := n.resolve(v, p)
	if p.Mode == "lan" && !next.Auto && !prefix.IsValid() {
		return networkView{}, 409, "network"
	}
	next.Revision = rand.Text()
	if reason := n.apply(next, prefix, &p); reason != "" {
		return networkView{}, 500, reason
	}
	return next, 200, ""
}

// Check for DHCP and interface changes without restarting collection or
// opening any network connection. A pinned subnet never follows another NIC.
func (n *NetworkListener) refresh() {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.closed {
		return
	}
	if n.view.Managed {
		n.view.Choices = n.available()
		return
	}
	p := n.view.networkPreference
	if n.view.Auto {
		p.CIDR = ""
	}
	if p.Mode != "lan" {
		n.view.Choices = n.available()
		if p.Mode == "custom" {
			n.view.Address = chooseAddress(n.active, n.view.Choices)
		}
		return
	}
	v := n.view
	v.Warning = ""
	next, prefix := n.resolve(v, p)
	if next.Active != v.Active || next.CIDR != v.CIDR || next.Address != v.Address {
		next.Revision = rand.Text()
	}
	if reason := n.apply(next, prefix, nil); reason != "" {
		n.active = netip.Prefix{}
		n.view.Active = "local"
		n.view.Warning = "network"
	}
}

func (n *NetworkListener) Watch(ctx context.Context) {
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			n.refresh()
		}
	}
}
