package dashboard

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/netip"
	"time"

	"pulse.local/monitor/internal/applications"
)

// Optional, generic, read-only application integration. There is no freeform
// payload in the output: only known numeric fields can leave the host.
type workload struct {
	Running     *int     `json:"running,omitempty"`
	Queued      *int     `json:"queued,omitempty"`
	Progress    *float64 `json:"progress,omitempty"`
	Completed   *int     `json:"completed,omitempty"`
	LastSeconds *float64 `json:"lastSeconds,omitempty"`
	RxBytes     *uint64  `json:"rxBytes,omitempty"`
	TxBytes     *uint64  `json:"txBytes,omitempty"`
}

type probeJob struct {
	id     string
	rule   appIdentity
	addr   netip.AddrPort
	sample int64
}

func probeTarget(l applications.Listener, all []applications.Listener) (netip.AddrPort, bool) {
	ip, err := netip.ParseAddr(l.Address)
	if err != nil || ip.Zone() != "" || l.Port < 1 || l.Port > 65535 {
		return netip.AddrPort{}, false
	}
	ip = ip.Unmap()
	if ip.IsUnspecified() {
		if ip.Is4() {
			ip = netip.MustParseAddr("127.0.0.1")
		} else {
			ip = netip.IPv6Loopback()
		}
	}
	if !ip.IsPrivate() && !ip.IsLoopback() {
		return netip.AddrPort{}, false
	}
	for _, other := range all {
		if other.Port != l.Port || other.PID == l.PID {
			continue
		}
		a, err := netip.ParseAddr(other.Address)
		if err != nil || a.Unmap() == ip || a.IsUnspecified() && a.Is4() == ip.Is4() {
			return netip.AddrPort{}, false
		}
	}
	return netip.AddrPortFrom(ip, uint16(l.Port)), true
}

// No proxy, redirect following, authentication, cookies, or unverified TLS.
var direct = &http.Transport{DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: 16384}

func decodeLimited(r io.Reader, limit int64, out any) bool {
	data, err := io.ReadAll(io.LimitReader(r, limit+1))
	return err == nil && int64(len(data)) <= limit && json.Unmarshal(data, out) == nil
}

func (j probeJob) check(ctx context.Context) webCheck {
	result := webCheck{Time: time.Now().UnixMilli()}
	if j.rule.taskOnly() && (!j.addr.Addr().IsLoopback() || j.addr.Port() == 0 || j.addr.Addr().Zone() != "" || (j.rule.Protocol != "http" && j.rule.Protocol != "https")) {
		return result
	}
	path, method := "/", http.MethodHead
	switch j.rule.Monitor {
	case "get":
		method = http.MethodGet
	case "metrics":
		method, path = http.MethodGet, "/pulse-metrics"
	case "comfyui":
		method, path = http.MethodGet, "/prompt"
	case "vllm":
		method, path = http.MethodGet, "/load"
	case "ollama":
		method, path = http.MethodHead, "/api/version"
	case "head":
	default:
		return result
	}
	req, err := http.NewRequestWithContext(ctx, method, j.rule.Protocol+"://"+j.addr.String()+path, nil)
	if err != nil {
		return result
	}
	req.Header.Set("User-Agent", "Pulse/5 (configured local monitor)")
	start := time.Now()
	res, err := direct.RoundTrip(req)
	result.Latency = float64(time.Since(start).Microseconds()) / 1000
	if err != nil {
		return result
	}
	defer res.Body.Close()
	result.Code = res.StatusCode
	if j.rule.taskOnly() {
		if result.Code == 200 && method == http.MethodGet {
			result.Task = readTaskWork(j.rule.Monitor, res.Body)
		}
		return result
	}
	if j.rule.Monitor == "metrics" && result.Code == 200 {
		var w workload
		if decodeLimited(res.Body, 8192, &w) && w != (workload{}) &&
			(w.Progress == nil || *w.Progress >= 0 && *w.Progress <= 100) &&
			(w.Running == nil || *w.Running >= 0) && (w.Queued == nil || *w.Queued >= 0) &&
			(w.Completed == nil || *w.Completed >= 0) && (w.LastSeconds == nil || *w.LastSeconds >= 0) {
			result.Work = &w
		}
	}
	return result
}

func (m *Monitor) probe(ctx context.Context, j probeJob) {
	// Recheck socket ownership before a scheduled request. A replacement
	// process must never inherit the previous process's probe or its result.
	s, err := m.source.Refresh()
	if err != nil || s.Partial {
		return
	}
	m.mu.RLock()
	current := m.tracks[j.id]
	valid := current != nil && current.online && current.lastAttempt == j.sample && current.lastSeen == j.sample && current.probeScope == scopeFor(&j.rule)
	var match bool
	var key appKey
	if valid {
		for _, l := range s.Listeners {
			if l.PID == current.pid && l.Started == current.started && bindingID(bindingKey(l)) == j.id {
				addr, ok := probeTarget(l, s.Listeners)
				key = bindingKey(l)
				match = ok && addr == j.addr && scopeFor(m.rules[key]) == current.probeScope
				break
			}
		}
	}
	m.mu.RUnlock()
	if !match {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 2200*time.Millisecond)
	defer cancel()
	result := j.check(ctx)
	m.mu.Lock()
	defer m.mu.Unlock()
	tr := m.tracks[j.id]
	if tr == nil || !tr.online || tr.lastAttempt != j.sample || tr.lastSeen != j.sample || tr.probeScope != scopeFor(&j.rule) || scopeFor(m.rules[key]) != tr.probeScope {
		return
	}
	if j.rule.taskOnly() {
		// Native and explicit adapter observations are volatile. Never attach
		// them to public /api/apps responses or application archives.
		tr.taskProbe = &result
		return
	}
	if old := tr.live.Probe; old != nil && (old.Code == 0) != (result.Code == 0) {
		kind := "response"
		if result.Code == 0 {
			kind = "timeout"
		}
		tr.event(result.Time, kind)
	}
	tr.live.Probe = &result
	tr.points[len(tr.points)-1].Probe = &result
}
