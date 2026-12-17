package dashboard

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"os"
	"strings"
	"time"

	"pulse.local/monitor/internal/applications"
)

type appSource interface {
	Snapshot() (applications.Sample, error)
	Refresh() (applications.Sample, error)
}

type appBinding struct {
	applications.Listener
	App     *appIdentity `json:"app,omitempty"`
	Target  string       `json:"target,omitempty"`
	Current bool         `json:"current,omitempty"`
	Check   string       `json:"check,omitempty"`
	Runtime *appRuntime  `json:"runtime,omitempty"`
}
type appList struct {
	Time      int64          `json:"time"`
	Local     bool           `json:"local"`
	Partial   bool           `json:"partial"`
	Listeners []appBinding   `json:"listeners"`
	Stopped   []stoppedApp   `json:"stopped,omitempty"`
	Storage   appStorageView `json:"storage"`
}

// Use the actual transport addresses. Host and forwarding headers may refer to
// a proxy or a different adapter; neither is a safe substitute for a binding.
func appView(r *http.Request, access Access, sample applications.Sample) appList {
	access = access.current()
	from, _ := netip.ParseAddrPort(r.RemoteAddr)
	var here netip.AddrPort
	if a, ok := r.Context().Value(http.LocalAddrContextKey).(*net.TCPAddr); ok {
		here = a.AddrPort()
	}
	ip := here.Addr().Unmap()
	host, _, err := net.SplitHostPort(r.Host)
	if err != nil {
		host = r.Host
	}
	h, _ := netip.ParseAddr(strings.Trim(host, "[]"))
	local := from.Addr().IsLoopback() && ip.IsLoopback() &&
		(h.IsLoopback() || strings.EqualFold(host, "localhost"))
	out := appList{Time: sample.Time, Partial: sample.Partial, Local: local, Listeners: make([]appBinding, 0, len(sample.Listeners))}
	showVersion := localDeviceRequest(r)
	for _, l := range sample.Listeners {
		if !showVersion {
			l.FileVersion = ""
		}
		b := appBinding{Listener: l}
		a, err := netip.ParseAddr(l.Address)
		if err != nil || l.Port < 1 || l.Port > 65535 {
			out.Partial = true
			continue
		}
		a = a.Unmap()
		switch {
		case a.IsUnspecified():
			// Listening on :: does not establish that IPv4 is accepted.
			if local && a.Is6() {
				a = netip.IPv6Loopback()
			} else if ip.IsValid() && ip.Is4() == a.Is4() {
				a = ip
			}
		case a.IsLoopback() && !local:
			a = netip.Addr{}
		}
		if a.IsValid() && !a.IsUnspecified() && a.Zone() == "" && !a.IsLinkLocalUnicast() &&
			((local && (a.IsLoopback() || a.IsGlobalUnicast())) || (!local && !a.IsLoopback() && access.prefix.Contains(a))) {
			b.Target = a.String()
			b.Current = l.PID == os.Getpid() && l.Port == int(here.Port()) && a == ip
			// Only an explicit action on a local preview can check a single
			// existing loopback Web listener. No client-supplied URL or port.
			if local && a.IsLoopback() && !b.Current && applications.IsApplicationPID(l.PID) && l.Started > 0 {
				sum := sha256.Sum256([]byte(fmt.Sprintf("%d/%d/%s/%d", l.PID, l.Started, l.Address, l.Port)))
				b.Check = fmt.Sprintf("%x", sum[:16])
			}
		}
		out.Listeners = append(out.Listeners, b)
	}
	return out
}

type webCheck struct {
	Task    *taskWork `json:"-"`
	Time    int64     `json:"time"`
	Code    int       `json:"code,omitempty"`
	Latency float64   `json:"latencyMs"`
	Work    *workload `json:"work,omitempty"`
}

func checkBinding(ctx context.Context, b appBinding, scheme string) webCheck {
	result := webCheck{Time: time.Now().UnixMilli()}
	a, err := netip.ParseAddr(b.Target)
	if err != nil || !a.IsLoopback() || (scheme != "http" && scheme != "https") || b.Port <= 0 || b.Port > 65535 {
		return result
	}
	// No proxy, redirects, cookies, response body, user input or insecure TLS.
	addr := netip.AddrPortFrom(a, uint16(b.Port)).String()
	transport := &http.Transport{DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: 16384}
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, scheme+"://"+addr+"/", nil)
	if err != nil {
		return result
	}
	req.Header.Set("User-Agent", "Pulse/5 (local web check)")
	start := time.Now()
	res, err := transport.RoundTrip(req)
	result.Latency = float64(time.Since(start).Microseconds()) / 1000
	if err == nil {
		result.Code = res.StatusCode
		res.Body.Close()
	}
	return result
}

func (m *Monitor) appRoutes(mux *http.ServeMux, access Access, source appSource, rules appRules) {
	mux.HandleFunc("GET /api/tasks", m.serveTasks)
	mux.HandleFunc("GET /api/apps/today", m.appsToday)
	mux.HandleFunc("GET /api/apps/history", m.history)
	mux.HandleFunc("GET /api/apps/at", m.appsAt)
	mux.HandleFunc("PUT /api/apps/storage", m.setAppStorage)
	mux.HandleFunc("GET /api/apps", func(w http.ResponseWriter, r *http.Request) {
		sample, err := m.snapshot(source)
		if err != nil {
			http.Error(w, "applications unavailable", 503)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		view := appView(r, access, sample)
		view.Storage = m.archive.view(r)
		rules.annotate(view.Listeners)
		m.annotate(&view)
		json.NewEncoder(w).Encode(view)
	})
	// At most one manual check at a time. Re-read the OS listener table to
	// prevent a stored shortcut from selecting a new owner after a restart.
	busy := make(chan struct{}, 1)
	mux.HandleFunc("GET /api/apps/check", func(w http.ResponseWriter, r *http.Request) {
		scheme, key := r.Header.Get("X-Pulse-Web"), r.Header.Get("X-Pulse-Binding")
		if r.Method != http.MethodGet || !appView(r, access, applications.Sample{}).Local ||
			(r.Header.Get("Sec-Fetch-Site") != "" && r.Header.Get("Sec-Fetch-Site") != "same-origin") {
			http.Error(w, "local preview only", 403)
			return
		}
		if len(key) != 32 || (scheme != "http" && scheme != "https") || r.URL.RawQuery != "" {
			http.Error(w, "invalid binding", 400)
			return
		}
		select {
		case busy <- struct{}{}:
			defer func() { <-busy }()
		default:
			http.Error(w, "check in progress", 429)
			return
		}
		sample, err := source.Refresh()
		if err != nil {
			http.Error(w, "applications unavailable", 503)
			return
		}
		for _, b := range appView(r, access, sample).Listeners {
			if b.Check != key {
				continue
			}
			ctx, cancel := context.WithTimeout(r.Context(), 2200*time.Millisecond)
			defer cancel()
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(checkBinding(ctx, b, scheme))
			return
		}
		http.Error(w, "listener changed", 409)
	})
}
