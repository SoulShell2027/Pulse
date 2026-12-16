package dashboard

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/netip"
	"os"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"pulse.local/monitor/internal/applications"
	"pulse.local/monitor/internal/telemetry"
	"pulse.local/monitor/internal/update"
)

// Application records never enter the host telemetry store. Disk storage
// is opt-in and independent of the system/GPU archive.
const (
	appInterval = 4 * time.Second
	bucketMS    = 30_000
	dayMS       = 86_400_000
	maxTracks   = 256
)

type Monitor struct {
	Updates update.Watch
	archive appArchive
	source  appSource
	rules   appRules
	devices deviceList
	gpu     atomic.Pointer[telemetry.Snapshot]
	mu      sync.RWMutex
	tasks   taskBook
	tracks  map[string]*track
	at      int64
	current applications.Sample
}

func NewMonitor(access Access, data string) *Monitor {
	rules := hostAppRules()
	var adapters []string
	for _, rule := range rules {
		if rule.Monitor == "process" {
			adapters = append(adapters, rule.Adapter)
		}
	}
	m := &Monitor{source: applications.New(adapters...), rules: rules, devices: hostDevices(access, data), tracks: make(map[string]*track)}
	m.loadApps(data, time.Now().UnixMilli())
	return m
}

func (m *Monitor) ObserveGPU(s telemetry.Snapshot) {
	m.gpu.Store(&s)
	m.mu.Lock()
	defer m.mu.Unlock()
	m.tasks.observeGPU(s, m.current.Listeners)
}

type appRuntime struct {
	ID            string    `json:"id"`
	GPU           *float64  `json:"gpu,omitempty"`
	VRAM          *float64  `json:"vram,omitempty"`
	Probe         *webCheck `json:"probe,omitempty"`
	ResidentSince int64     `json:"residentSince,omitempty"`
}
type stoppedApp struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Address string `json:"address"`
	Port    int    `json:"port"`
	At      int64  `json:"at"`
}

type appEvent struct {
	Time int64  `json:"time"`
	Kind string `json:"kind"`
}

type appBin struct {
	At          int64     `json:"t"`
	Samples     int       `json:"samples"`
	Listening   int       `json:"listening"`
	Restarts    int       `json:"restarts,omitempty"`
	CPU         *float64  `json:"cpu,omitempty"`
	RAM         *float64  `json:"ram,omitempty"`
	GPU         *float64  `json:"gpu,omitempty"`
	VRAM        *float64  `json:"vram,omitempty"`
	Connections *int      `json:"connections,omitempty"`
	Probe       *webCheck `json:"probe,omitempty"`
	ObservedMS  int32     `json:"observedMs,omitempty"`
	ActiveMS    int32     `json:"activeMs,omitempty"`
	Secondary   bool      `json:"secondary,omitempty"`
}

type track struct {
	taskProbe   *webCheck
	probeScope  probeScope
	live        appRuntime
	endpoint    stoppedApp
	pid         int
	started     int64
	lastSeen    int64
	lastAttempt int64
	quietSince  int64
	load        appLoad
	configured  bool
	online      bool
	points      []appBin
	events      []appEvent
}

func bindingKey(l applications.Listener) appKey {
	ip, _ := netip.ParseAddr(l.Address)
	return appKey{strings.ToLower(l.Process), ip.Unmap(), l.Port}
}

func bindingID(k appKey) string {
	hash := sha256.Sum256([]byte(fmt.Sprintf("%s\x00%s\x00%d", k.process, k.address, k.port)))
	return hex.EncodeToString(hash[:16])
}

// A process may have several engines and a tree may share an engine.
// Report the busiest observed process engine, never add percentages.
func measuredGPU(l applications.Listener, processes map[int]telemetry.Process) (load, vram *float64) {
	pids := l.TreePIDs
	if len(pids) == 0 {
		pids = []int{l.PID}
	}
	var total float64
	for _, id := range pids {
		p, ok := processes[id]
		if !ok || id == l.PID && !strings.EqualFold(strings.TrimSuffix(strings.ToLower(p.Name), ".exe"), strings.TrimSuffix(strings.ToLower(l.Process), ".exe")) {
			continue
		}
		if p.Memory > 0 {
			total += p.Memory
			vram = &total
		}
		load = peak(load, p.GPU)
	}
	return
}

func peak[T int | float64](a, b *T) *T {
	if b != nil && (a == nil || *b > *a) {
		return b
	}
	return a
}

func (tr *track) event(at int64, kind string) {
	if len(tr.events) >= 64 {
		tr.events = tr.events[1:]
	}
	tr.events = append(tr.events, appEvent{at, kind})
}

func (tr *track) record(at int64, l *applications.Listener, procs map[int]telemetry.Process) {
	cutoff := at - dayMS
	for len(tr.points) > 0 && tr.points[0].At < cutoff {
		tr.points = tr.points[1:]
	}
	for len(tr.events) > 0 && tr.events[0].Time < cutoff {
		tr.events = tr.events[1:]
	}
	if len(tr.points) == 0 || tr.points[len(tr.points)-1].At/bucketMS != at/bucketMS {
		tr.points = append(tr.points, appBin{})
	}
	b := &tr.points[len(tr.points)-1]
	b.At = at
	b.Samples++
	if l == nil {
		if tr.online {
			tr.endpoint.At = at
			tr.event(at, "stop")
			tr.online = false
			tr.live.Probe = nil
			tr.taskProbe = nil
		}
		return
	}
	// Restored history contains no PID. Do not invent a process restart
	// solely because the dashboard was restarted.
	changed := tr.pid != 0 && tr.pid != l.PID || tr.started != 0 && l.Started != 0 && tr.started != l.Started
	if !tr.online || changed {
		tr.load = appLoad{}
		kind := "start"
		if tr.pid != 0 && changed {
			kind = "restart"
			b.Restarts++
		}
		tr.event(at, kind)
		tr.live.Probe = nil
		tr.taskProbe = nil
		tr.lastAttempt = 0
	}
	if !tr.online || changed || at-tr.lastSeen > appInterval.Milliseconds()*3/2 {
		tr.quietSince = 0
	}
	tr.online = true
	tr.pid = l.PID
	if changed || l.Started != 0 {
		tr.started = l.Started
	}
	tr.lastSeen = at
	tr.live.GPU, tr.live.VRAM = measuredGPU(*l, procs)
	tr.live.ResidentSince = 0
	if tr.live.GPU == nil || *tr.live.GPU >= 1 || tr.live.VRAM == nil || *tr.live.VRAM < 256 {
		tr.quietSince = 0
	} else if tr.quietSince == 0 {
		tr.quietSince = at
	} else if at-tr.quietSince >= 60000 {
		tr.live.ResidentSince = tr.quietSince
	}
	b.Listening++
	if l.TreeSize == 0 {
		b.CPU = peak(b.CPU, l.CPU)
		b.RAM = peak(b.RAM, l.RAM)
	} else {
		b.CPU = peak(b.CPU, l.TreeCPU)
		b.RAM = peak(b.RAM, l.TreeRAM)
	}
	b.GPU = peak(b.GPU, tr.live.GPU)
	b.VRAM = peak(b.VRAM, tr.live.VRAM)
	b.Connections = peak(b.Connections, l.Connections)
}

// Ignore ambiguous shared sockets. A partial OS snapshot cannot prove that
// a service stopped. Gaps and missing metrics contribute no downtime or zeros.
func (m *Monitor) update(s applications.Sample) []probeJob {
	m.mu.Lock()
	defer m.mu.Unlock()
	if s.Time == m.at || s.Time <= 0 {
		return nil
	}
	if s.Time < m.at {
		// In-memory points use wall-clock buckets. After a clock correction
		// don't keep serving a future process owner as the current one.
		clear(m.tracks)
		m.tasks = taskBook{}
	}
	previous := m.at
	m.current = s
	m.at = s.Time
	procs := map[int]telemetry.Process{}
	var gpuTime int64
	if g := m.gpu.Load(); g != nil && g.Time <= s.Time && s.Time-g.Time <= 4600 {
		gpuTime = g.Time
		for _, p := range g.Processes {
			procs[p.PID] = p
		}
	}
	entries := map[string]*applications.Listener{}
	unknown := map[netip.AddrPort]bool{}
	for i, l := range s.Listeners {
		if !applications.IsApplicationPID(l.PID) || l.Process == "" {
			if l.Process == "" {
				unknown[netip.AddrPortFrom(bindingKey(l).address, uint16(l.Port))] = true
			}
			continue
		}
		for j, pid := range l.TreePIDs {
			if j < len(l.TreeStarted) && l.TreeStarted[j] > gpuTime {
				delete(procs, pid)
			}
		}
		if l.Started > gpuTime {
			delete(procs, l.PID)
		}
		key := bindingKey(l)
		id := bindingID(key)
		if _, exists := entries[id]; exists {
			entries[id] = nil
			continue
		}
		entries[id] = &s.Listeners[i]
	}
	for id, tr := range m.tracks {
		if s.Time-tr.lastSeen > dayMS {
			delete(m.tracks, id)
			continue
		}
		if _, found := entries[id]; !found && !s.Partial {
			ip, _ := netip.ParseAddr(tr.endpoint.Address)
			if unknown[netip.AddrPortFrom(ip.Unmap(), uint16(tr.endpoint.Port))] {
				continue
			}
			tr.record(s.Time, nil, nil)
		}
	}
	primary := m.primaryBindings(entries)
	midnight := appMidnight(s.Time)
	jobs := []probeJob{}
	for id, l := range entries {
		if l == nil {
			continue
		}
		key := bindingKey(*l)
		rule := m.rules[key]
		tr := m.tracks[id]
		if tr == nil {
			if len(m.tracks) >= maxTracks {
				var oldest *track
				for k, t := range m.tracks {
					if _, present := entries[k]; (!present || rule != nil && !t.configured) && (oldest == nil || t.lastSeen < oldest.lastSeen) {
						oldest = t
					}
				}
				if oldest == nil {
					continue
				}
				delete(m.tracks, oldest.live.ID)
			}
			name := l.Process
			if rule != nil {
				name = rule.Name
			}
			tr = &track{live: appRuntime{ID: id}, endpoint: stoppedApp{id, name, l.Address, l.Port, 0}, configured: rule != nil}
			m.tracks[id] = tr
		} else if tr.pid == 0 {
			// A label from an archived binding is historical, never a live rule.
			tr.configured = rule != nil
			tr.endpoint.Name = l.Process
			if rule != nil {
				tr.endpoint.Name = rule.Name
			}
		}
		if scope := scopeFor(rule); scope != tr.probeScope {
			tr.probeScope = scope
			tr.taskProbe = nil
			tr.live.Probe = nil
			tr.lastAttempt = 0
		}
		if l.Started > gpuTime {
			tr.record(s.Time, l, nil)
		} else {
			tr.record(s.Time, l, procs)
		}
		tr.observeActivity(previous, midnight, *l, primary[serviceKey(l)] == id,
			unknown[netip.AddrPortFrom(key.address, uint16(l.Port))])
		if s.Partial {
			tr.quietSince, tr.live.ResidentSince = 0, 0
		}
		if !s.Partial && rule != nil && rule.Monitor != "" && (tr.lastAttempt == 0 || s.Time-tr.lastAttempt >= 30000) && l.PID != os.Getpid() && l.Started > 0 && len(jobs) < 4 {
			if addr, ok := probeTarget(*l, s.Listeners); ok && (!rule.taskOnly() || addr.Addr().IsLoopback()) {
				tr.lastAttempt = s.Time
				jobs = append(jobs, probeJob{id, *rule, addr, s.Time})
			}
		}
	}
	m.tasks.observe(s.Time, m.taskFactsLocked(s.Time), m.rules)
	return jobs
}

func (m *Monitor) Run(ctx context.Context) {
	ticker := time.NewTicker(appInterval)
	defer ticker.Stop()
	defer m.flushApps(true)
	for {
		if sample, err := m.source.Refresh(); err == nil {
			for _, job := range m.update(sample) {
				go m.probe(ctx, job)
			}
			m.flushApps(false)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (m *Monitor) snapshot(source appSource) (applications.Sample, error) {
	m.mu.RLock()
	s := m.current
	m.mu.RUnlock()
	if age := time.Since(time.UnixMilli(s.Time)); s.Time != 0 && age >= 0 && age < 2*appInterval {
		return s, nil
	}
	return source.Snapshot()
}

func (m *Monitor) annotate(view *appList) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	if view.Time != m.at {
		return
	}
	for i := range view.Listeners {
		b := &view.Listeners[i]
		if tr := m.tracks[bindingID(bindingKey(b.Listener))]; tr != nil && tr.pid == b.PID && tr.lastSeen == view.Time {
			runtime := tr.live
			b.Runtime = &runtime
		}
	}
	for _, tr := range m.tracks {
		if !tr.online && view.Time-tr.endpoint.At < dayMS {
			view.Stopped = append(view.Stopped, tr.endpoint)
		}
	}
	sort.Slice(view.Stopped, func(i, j int) bool { return view.Stopped[i].At > view.Stopped[j].At })
}

func (m *Monitor) history(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("id")
	m.mu.RLock()
	tr := m.tracks[id]
	if tr == nil {
		m.mu.RUnlock()
		http.NotFound(w, r)
		return
	}
	events := slices.Clone(tr.events)
	points := slices.Clone(tr.points)
	at := m.at
	m.mu.RUnlock()
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(struct {
		Time    int64          `json:"time"`
		Events  []appEvent     `json:"events"`
		Points  []appBin       `json:"points"`
		Storage appStorageView `json:"storage"`
	}{at, events, points, m.archive.view(r)})
}
