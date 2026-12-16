package dashboard

import (
	"crypto/rand"
	"encoding/json"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"slices"
	"strconv"
	"strings"
	"time"
)

// The read-only LAN ACL does not grant permission to change the target list.
// Match both ends of the actual TCP connection and the requested dashboard.
func localDeviceRequest(r *http.Request) bool {
	from, err := netip.ParseAddrPort(r.RemoteAddr)
	here, ok := r.Context().Value(http.LocalAddrContextKey).(*net.TCPAddr)
	if err != nil || !ok {
		return false
	}
	for key := range r.Header {
		switch k := strings.ToLower(key); {
		case k == "forwarded", k == "via", k == "x-real-ip", strings.HasPrefix(k, "x-forwarded-"):
			return false
		}
	}
	if site := r.Header.Values("Sec-Fetch-Site"); len(site) > 0 && (len(site) != 1 || site[0] != "same-origin") {
		return false
	}
	host, port, err := net.SplitHostPort(r.Host)
	if err != nil {
		host = strings.Trim(r.Host, "[]")
		port = "80"
	}
	ip, _ := netip.ParseAddr(host)
	src, dst := from.Addr().Unmap(), here.AddrPort().Addr().Unmap()
	if src.IsLoopback() && dst.IsLoopback() {
		// A local development origin can proxy to a second loopback port.
		return strings.EqualFold(host, "localhost") || ip.IsLoopback()
	}
	return src == dst && dst.IsPrivate() && ip == dst && port == strconv.Itoa(here.Port)
}

func deviceError(w http.ResponseWriter, status int, code string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]string{"error": code})
}

type deviceChange struct {
	Revision string         `json:"revision"`
	Devices  []deviceTarget `json:"devices"`
}

// The browser sends the entire list on every edit. Reserve space for all
// existing entries (including fully escaped 32-rune aliases) plus new data.
// Bound oversized individual requests without capping the stored device count.
func deviceRequestLimit(existing int) int64 {
	return (64 << 10) + 1024*int64(existing)
}

func (d *deviceList) update(w http.ResponseWriter, r *http.Request) {
	origin := r.Header.Values("Origin")
	if !localDeviceRequest(r) || len(origin) != 1 || origin[0] != "http://"+r.Host || r.Header.Get("X-Pulse-Devices") != "1" {
		deviceError(w, 403, "forbidden")
		return
	}
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
		deviceError(w, 415, "invalid")
		return
	}
	d.mu.Lock()
	limit := deviceRequestLimit(len(d.targets))
	d.mu.Unlock()
	raw, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	if int64(len(raw)) > limit {
		deviceError(w, 413, "invalid")
		return
	}
	var change deviceChange
	if err != nil || r.URL.RawQuery != "" || !decodeDeviceJSON(raw, &change) || change.Revision == "" {
		deviceError(w, 400, "invalid")
		return
	}
	if reason := validateDevices(change.Devices, d.config.prefix); reason != "" {
		deviceError(w, 400, reason)
		return
	}
	view, status, reason := d.apply(r, change)
	if reason != "" {
		deviceError(w, status, reason)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(view)
}

// Never turn a dashboard save into a request back to a local service, even
// through another interface. Only new destinations require a live snapshot.
func (d *deviceList) apply(r *http.Request, change deviceChange) (deviceView, int, string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.invalid || d.config.path == "" {
		return deviceView{}, 500, "storage"
	}
	if change.Revision != d.revision {
		return deviceView{}, 409, "conflict"
	}
	previous := make(map[netip.AddrPort]deviceReport, len(d.targets))
	for i, target := range d.targets {
		report := deviceReport{Address: target.Address.String()}
		if i < len(d.cached) {
			report = d.cached[i]
		}
		previous[target.Address] = report
	}
	var local map[netip.Addr]bool
	for _, target := range change.Devices {
		if _, known := previous[target.Address]; known {
			continue
		}
		if local == nil {
			here := r.Context().Value(http.LocalAddrContextKey).(*net.TCPAddr).AddrPort().Addr().Unmap()
			local = localDeviceAddresses(here)
		}
		if local == nil || local[target.Address.Addr()] {
			return deviceView{}, 400, "self"
		}
	}
	reports := d.reports(r.Context(), change.Devices, previous)
	for i, target := range change.Devices {
		if _, known := previous[target.Address]; !known && reports[i].Live == nil {
			return deviceView{}, 422, "unreachable"
		}
	}
	// If the file was edited out of band, do not replace it with stale data.
	current, err := d.config.read()
	if err != nil || !slices.Equal(current, d.targets) {
		return deviceView{}, 409, "external"
	}
	if r.Context().Err() != nil || d.config.save(change.Devices) != nil {
		return deviceView{}, 500, "storage"
	}
	if len(previous) == 0 {
		d.at = time.Now()
	}
	d.targets, d.cached, d.revision = change.Devices, reports, rand.Text()
	if d.events != nil {
		// Don't record a verification from a rejected or cancelled edit.
		d.events.setTargets(d.targets)
		now := time.Now().UnixMilli()
		for i, target := range d.targets {
			if _, known := previous[target.Address]; !known {
				d.events.observe(reports[i], now)
			}
		}
		d.events.flush(now)
	}
	return d.view(r), 200, ""
}

func localDeviceAddresses(here netip.Addr) map[netip.Addr]bool {
	addresses, err := net.InterfaceAddrs()
	if err != nil {
		return nil
	}
	local := map[netip.Addr]bool{here: true}
	for _, a := range addresses {
		if network, ok := a.(*net.IPNet); ok {
			if ip, ok := netip.AddrFromSlice(network.IP); ok {
				local[ip.Unmap()] = true
			}
		}
	}
	return local
}
