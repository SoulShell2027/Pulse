package dashboard

import (
	"cmp"
	"io"
	"math"
	"os"
	"slices"

	"pulse.local/monitor/internal/applications"
)

type taskFact struct {
	Adapter   string    `json:"adapter"`
	Source    string    `json:"source"`
	Status    string    `json:"status"`
	PID       int       `json:"pid"`
	Started   int64     `json:"started,omitempty"`
	ID        string    `json:"id,omitempty"`
	At        int64     `json:"at"`
	CheckedAt int64     `json:"checkedAt,omitempty"`
	Code      int       `json:"code,omitempty"`
	CPU       *float64  `json:"cpu,omitempty"`
	RAM       *float64  `json:"ram,omitempty"`
	Work      *taskWork `json:"work,omitempty"`
}

type taskWork struct {
	Running     *int     `json:"running,omitempty"`
	Queued      *int     `json:"queued,omitempty"`
	Completed   *int     `json:"completed,omitempty"`
	Progress    *float64 `json:"progress,omitempty"`
	LastSeconds *float64 `json:"lastSeconds,omitempty"`
	Remaining   *int     `json:"remaining,omitempty"` // ComfyUI: running + waiting together
	Requests    *int     `json:"requests,omitempty"`  // vLLM server_load; zero does not prove inactivity
}

func nativeMode(mode string) bool {
	return mode == "comfyui" || mode == "vllm" || mode == "ollama"
}

func supportedAdapter(id string) bool {
	return nativeMode(id) || id == "lmstudio" || id == "docker" || id == "blender" || id == "ffmpeg"
}

func processRuleKey(adapter string) appKey {
	return appKey{process: adapter}
}

func (rule appIdentity) taskOnly() bool {
	return nativeMode(rule.Monitor) || rule.Adapter != "" && rule.Monitor != ""
}

// A label change is harmless, but a different check mode, protocol or
// adapter cannot reuse private observations obtained for the previous one.
type probeScope struct{ adapter, monitor, protocol string }

func scopeFor(rule *appIdentity) probeScope {
	if rule == nil {
		return probeScope{}
	}
	return probeScope{rule.Adapter, rule.Monitor, rule.Protocol}
}

func validCount(v *int) bool {
	return v == nil || *v >= 0 && int64(*v) <= 1<<53-1
}

func metricsWork(w *workload) *taskWork {
	if w == nil || !validCount(w.Running) || !validCount(w.Queued) || !validCount(w.Completed) ||
		w.Progress != nil && !(*w.Progress >= 0 && *w.Progress <= 100) ||
		w.LastSeconds != nil && (!(*w.LastSeconds >= 0) || math.IsInf(*w.LastSeconds, 0)) {
		return nil
	}
	result := taskWork{Running: w.Running, Queued: w.Queued, Completed: w.Completed, Progress: w.Progress, LastSeconds: w.LastSeconds}
	if result == (taskWork{}) {
		return nil
	}
	return &result
}

// Read only documented count endpoints, never queue contents, model listings,
// Docker sockets, or URLs chosen in the browser. Extra fields fail closed.
func readTaskWork(mode string, r io.Reader) *taskWork {
	limit := int64(1024)
	if mode == "metrics" {
		limit = 8192
	}
	if mode != "metrics" && mode != "comfyui" && mode != "vllm" {
		return nil
	}
	raw, err := io.ReadAll(io.LimitReader(r, limit+1))
	if err != nil || int64(len(raw)) > limit {
		return nil
	}
	switch mode {
	case "comfyui":
		var info struct {
			Exec struct {
				Remaining *int `json:"queue_remaining"`
			} `json:"exec_info"`
		}
		if decodeDeviceJSON(raw, &info) && info.Exec.Remaining != nil && validCount(info.Exec.Remaining) {
			return &taskWork{Remaining: info.Exec.Remaining}
		}
	case "vllm":
		var info struct {
			Requests *int `json:"server_load"`
		}
		if decodeDeviceJSON(raw, &info) && info.Requests != nil && validCount(info.Requests) {
			return &taskWork{Requests: info.Requests}
		}
	case "metrics":
		var w workload
		if decodeDeviceJSON(raw, &w) {
			return metricsWork(&w)
		}
	}
	return nil
}

func (f *taskFact) report(rule *appIdentity, tr *track, verified bool, now int64) {
	mode := rule.Monitor
	if mode == "" || mode == "process" {
		return
	}
	if mode == "metrics" {
		f.Source = "metrics"
	} else if nativeMode(mode) {
		f.Source = "native"
	}
	if !verified {
		f.Status = "unverified"
		return
	}
	check := tr.live.Probe
	if rule.taskOnly() {
		check = tr.taskProbe
	}
	if check == nil {
		f.Status = "pending"
		if tr.lastAttempt != 0 && now-tr.lastAttempt > 8000 {
			f.Status = "unverified"
		}
		return
	}
	f.CheckedAt = check.Time
	if check.Time <= 0 || check.Time > now || now-check.Time > 45000 || check.Time < f.Started {
		f.Status = "stale"
		return
	}
	f.Code = check.Code
	switch {
	case f.Code == 401 || f.Code == 403:
		f.Status = "forbidden"
	case f.Code == 404 || f.Code == 405 || f.Code == 501:
		f.Status = "unsupported"
	case f.Code < 200 || f.Code >= 300:
		f.Status = "unavailable"
	case mode == "ollama" || mode == "head" || mode == "get":
		f.Status = "health" // A successful HEAD is evidence of a response only.
	default:
		f.Work = check.Task
		if !rule.taskOnly() {
			f.Work = metricsWork(check.Work)
		}
		if f.Work != nil {
			f.Status = "reported"
		} else {
			f.Status = "invalid"
		}
	}
}

// Collapse duplicate IPv4/IPv6 listeners so that a PID's resources are never
// counted more than once. Prefer a fresh numeric observation to an inference.
func (f taskFact) rank() int {
	switch {
	case f.Status == "reported":
		return 5
	case f.Status == "health":
		return 4
	case f.Source == "native" || f.Source == "metrics":
		return 3
	case f.Source == "configured":
		return 2
	default:
		return 1
	}
}

func (m *Monitor) taskFacts(now int64) []taskFact {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.taskFactsLocked(now)
}

func (m *Monitor) taskFactsLocked(now int64) []taskFact {
	s := m.current
	out := []taskFact{}
	if s.Time <= 0 || now < s.Time || now-s.Time > (3*appInterval).Milliseconds() {
		return out
	}
	rows := make(map[int]taskFact)
	own := os.Getpid()
	for _, p := range s.TaskProcesses {
		if p.PID == own || !applications.IsApplicationPID(p.PID) || p.Started > s.Time || !supportedAdapter(p.Adapter) {
			continue
		}
		if rule := m.rules[processRuleKey(p.Adapter)]; rule == nil || rule.Monitor != "process" {
			continue
		}
		rows[p.PID] = taskFact{Adapter: p.Adapter, Source: "configured", Status: "process", PID: p.PID, Started: p.Started, At: s.Time, CPU: p.CPU, RAM: p.RAM}
	}
	for _, l := range s.Listeners {
		if l.PID == own || !applications.IsApplicationPID(l.PID) || l.Started > s.Time {
			continue
		}
		key := bindingKey(l)
		rule := m.rules[key]
		adapter := applications.TaskAdapter(l.Process)
		if rule != nil {
			if nativeMode(rule.Monitor) {
				adapter = rule.Monitor
			} else if rule.Adapter != "" {
				adapter = rule.Adapter
			}
		}
		if !supportedAdapter(adapter) {
			continue
		}
		id := bindingID(key)
		tr := m.tracks[id]
		f := taskFact{Adapter: adapter, Source: "process", Status: "process", PID: l.PID, Started: l.Started, ID: id, At: s.Time, CPU: l.CPU, RAM: l.RAM}
		if rule != nil {
			f.Source = "configured"
			verified := !s.Partial && l.Started > 0 && tr != nil && tr.online && tr.lastSeen == s.Time && tr.pid == l.PID && tr.started == l.Started && tr.probeScope == scopeFor(rule)
			if verified && rule.Monitor != "" {
				addr, ok := probeTarget(l, s.Listeners)
				verified = ok && (!rule.taskOnly() || addr.Addr().IsLoopback())
			}
			f.report(rule, tr, verified, now)
		}
		old, found := rows[f.PID]
		if !found || f.rank() > old.rank() || f.rank() == old.rank() && (old.ID == "" || f.ID < old.ID) {
			rows[f.PID] = f
		}
	}
	for _, f := range rows {
		out = append(out, f)
	}
	slices.SortFunc(out, func(a, b taskFact) int {
		if a.Adapter != b.Adapter {
			return cmp.Compare(a.Adapter, b.Adapter)
		}
		return cmp.Compare(a.PID, b.PID)
	})
	return out
}
