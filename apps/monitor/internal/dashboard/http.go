package dashboard

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"net/netip"
	"os"
	"strconv"
	"strings"

	"pulse.local/monitor/internal/history"
)

type Access struct {
	network *NetworkListener
	prefix  netip.Prefix
	lanIP   string
	host    string
}

func NewAccess(cidr string) (Access, error) {
	name, _ := os.Hostname()
	a := Access{host: name}
	if cidr == "" {
		return a, nil
	}
	p, err := netip.ParsePrefix(cidr)
	if err != nil || !p.Addr().Is4() || !p.Addr().IsPrivate() || p.Bits() < 16 {
		return a, fmt.Errorf("choose a private IPv4 LAN prefix, /16 or narrower")
	}
	a.prefix = p.Masked()
	return a, nil
}
func (a Access) current() Access {
	if a.network != nil {
		a.network.mu.RLock()
		a.prefix = a.network.active
		if a.network.view.Active == "lan" {
			a.lanIP = a.network.view.Address
		} else {
			a.lanIP = ""
		}
		a.network.mu.RUnlock()
	}
	return a
}

func (a Access) allowed(ip netip.Addr) bool {
	ip = ip.Unmap()
	return ip.IsLoopback() || a.prefix.Contains(ip)
}
func (a Access) accepts(r *http.Request) bool {
	a = a.current()
	from, e := netip.ParseAddrPort(r.RemoteAddr)
	if e != nil || !a.allowed(from.Addr()) {
		return false
	}
	if a.lanIP != "" && !from.Addr().Unmap().IsLoopback() {
		here, ok := r.Context().Value(http.LocalAddrContextKey).(*net.TCPAddr)
		if !ok || here.IP.String() != a.lanIP {
			return false
		}
	}
	host, _, err := net.SplitHostPort(r.Host)
	if err != nil {
		host = strings.Trim(r.Host, "[]")
	}
	if strings.EqualFold(host, "localhost") || strings.EqualFold(host, a.host) {
		return true
	}
	ip, err := netip.ParseAddr(host)
	if err != nil {
		return false
	}
	// A custom source range can be a /32 that excludes the dashboard's own IP.
	// In that case accept only the real local destination as a numeric Host.
	if here, ok := r.Context().Value(http.LocalAddrContextKey).(*net.TCPAddr); ok && ip.IsPrivate() && ip == here.AddrPort().Addr().Unmap() {
		return true
	}
	return a.allowed(ip)
}
func (m *Monitor) Handler(st *history.Store, assets fs.FS, access Access, version string) http.Handler {
	mux := http.NewServeMux()
	if access.network != nil {
		mux.HandleFunc("GET /api/network", access.network.serveNetwork)
		mux.HandleFunc("PUT /api/network", access.network.serveNetwork)
	}
	m.appRoutes(mux, access, m.source, m.rules)
	registerReviews(mux, st)
	mux.HandleFunc("GET /api/devices", m.devices.serve)
	mux.HandleFunc("GET /api/devices/events", m.devices.serveEvents)
	mux.HandleFunc("GET /api/devices/discovery", m.devices.serveDiscovery)
	mux.HandleFunc("PUT /api/devices", m.devices.update)
	mux.HandleFunc("GET /api/fleet/{kind}", m.devices.detail)
	mux.HandleFunc("GET /api/updates", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || !localDeviceRequest(r) {
			deviceError(w, 403, "forbidden")
			return
		}
		if r.URL.RawQuery != "" {
			deviceError(w, 400, "invalid")
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(m.Updates.Status())
	})
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if _, ok := st.JSON(300, 0); !ok {
			http.Error(w, "starting", 503)
			return
		}
		fmt.Fprintf(w, `{"app":"pulse","version":%q}`, version)
	})
	mux.HandleFunc("GET /api/snapshot", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		seconds := map[string]int{"": 300, "5m": 300, "1h": 3600, "6h": 21600, "24h": 86400, "7d": 604800, "30d": 2592000, "1y": 31536000}[q.Get("range")]
		index, err := strconv.Atoi(q.Get("gpu"))
		if q.Get("gpu") == "" {
			index = 0
			err = nil
		}
		if seconds == 0 || err != nil || index < 0 || index > 31 {
			http.Error(w, "invalid query", 400)
			return
		}
		b, ok := st.SnapshotJSON(seconds, index, localDeviceRequest(r))
		if !ok {
			http.Error(w, "starting", 503)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(b)
	})
	mux.HandleFunc("GET /api/energy", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		from, e1 := strconv.ParseInt(q.Get("from"), 10, 64)
		to, e2 := strconv.ParseInt(q.Get("to"), 10, 64)
		index, e3 := strconv.Atoi(q.Get("gpu"))
		if e1 != nil || e2 != nil || e3 != nil || index < 0 || index > 31 || from <= 0 || to <= from || to-from > history.Day.Milliseconds() {
			http.Error(w, "invalid interval", 400)
			return
		}
		measurement, ok := st.Measure(from, to, index)
		if !ok {
			http.Error(w, "no data for GPU", 404)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(measurement)
	})
	mux.HandleFunc("GET /api/", http.NotFound)
	files := http.FileServer(http.FS(assets))
	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" && (strings.HasSuffix(r.URL.Path, "/") || strings.HasPrefix(r.URL.Path, "/.")) {
			http.NotFound(w, r)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		// Keep the install manifest and root worker fresh, independent of
		// platform MIME registrations (including Windows file associations).
		switch r.URL.Path {
		case "/manifest.webmanifest":
			w.Header().Set("Content-Type", "application/manifest+json")
		case "/pulse-sw.js":
			w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		}
		files.ServeHTTP(w, r)
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		// Keep the browser's Origin on same-origin PUTs, never leak a
		// dashboard URL when following a link to another device.
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		configPath := (access.network != nil && r.URL.EscapedPath() == "/api/network") || r.URL.EscapedPath() == "/api/devices" || r.URL.EscapedPath() == "/api/apps/storage"
		edit := r.Method == http.MethodPut && configPath
		if !access.accepts(r) || (strings.HasPrefix(r.URL.Path, "/api/") && r.Header.Get("Sec-Fetch-Site") == "cross-site") {
			if edit {
				deviceError(w, 403, "forbidden")
				return
			}
			http.Error(w, "forbidden", 403)
			return
		}
		if r.Method != "GET" && r.Method != "HEAD" && !edit {
			allow := "GET, HEAD"
			if configPath && localDeviceRequest(r) {
				allow += ", PUT"
			}
			w.Header().Set("Allow", allow)
			http.Error(w, "read only", 405)
			return
		}
		mux.ServeHTTP(w, r)
	})
}
