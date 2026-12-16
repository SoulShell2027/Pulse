package dashboard

import (
	"cmp"
	"encoding/json"
	"net/http"
	"slices"
	"time"

	"pulse.local/monitor/internal/applications"
)

const (
	maxTaskRecent  = 128
	maxTaskSamples = 64
)

type taskPeriod struct {
	Adapter  string        `json:"adapter"`
	Source   string        `json:"source"`
	Kind     string        `json:"kind"`
	PID      int           `json:"pid"`
	Started  int64         `json:"started"`
	ID       string        `json:"id,omitempty"`
	Start    int64         `json:"start"`
	End      int64         `json:"end"`
	Seconds  float64       `json:"seconds"`
	CPUPeak  *float64      `json:"cpuPeak,omitempty"`
	RAMPeak  *float64      `json:"ramPeak,omitempty"`
	GPUPeak  *float64      `json:"gpuPeak,omitempty"`
	VRAMPeak *float64      `json:"vramPeak,omitempty"`
	Cards    []boardEnergy `json:"cards"`
	through  int64
}

type currentTask struct {
	taskFact
	GPU    *float64    `json:"gpu,omitempty"`
	VRAM   *float64    `json:"vram,omitempty"`
	Period *taskPeriod `json:"period,omitempty"`
}

type taskReport struct {
	Time    int64         `json:"time"`
	At      int64         `json:"at"`
	Partial bool          `json:"partial"`
	Current []currentTask `json:"current"`
	Recent  []taskPeriod  `json:"recent"`
}

type taskPermit struct{ id, adapter, source string }
type taskKey struct {
	taskPermit
	started int64
}

func keyFor(f taskFact) taskKey {
	return taskKey{taskPermit{f.ID, f.Adapter, f.Source}, f.Started}
}

// A binding hash alone cannot grant permission after removing the rule,
// changing adapter or turning off a native/plugin monitor.
func taskGrants(rules appRules) map[taskPermit]bool {
	grants := make(map[taskPermit]bool, len(rules))
	for k, r := range rules {
		if r == nil {
			continue
		}
		if r.Monitor == "process" {
			grants[taskPermit{"", r.Adapter, "configured"}] = true
			continue
		}
		adapter := r.Adapter
		if adapter == "" {
			adapter = applications.TaskAdapter(k.process)
		}
		source := "configured"
		if nativeMode(r.Monitor) {
			adapter = r.Monitor
			source = "native"
		} else if r.Monitor == "metrics" {
			source = "metrics"
		}
		if supportedAdapter(adapter) {
			grants[taskPermit{bindingID(k), adapter, source}] = true
		}
	}
	return grants
}

type taskSample struct {
	at                  int64
	cpu, ram, gpu, vram *float64
	device              bool
}
type taskWindow struct {
	key         taskKey
	since, last int64
	samples     []taskSample
	gpu, vram   *float64
	period      *taskPeriod
}
type taskBook struct {
	windows map[int]*taskWindow
	frames  []powerFrame
	recent  []taskPeriod
}

func (w *taskWindow) add(point taskSample) {
	if len(w.samples) >= maxTaskSamples {
		w.samples = slices.Delete(w.samples, 0, 1)
	}
	w.samples = append(w.samples, point)
}

func (w *taskWindow) sample(f taskFact, frames []powerFrame) {
	w.last = f.At
	sample := taskSample{at: f.At, cpu: validPercent(f.CPU)}
	if f.RAM != nil {
		sample.ram = observed(*f.RAM)
	}
	w.add(sample)
	w.gpu, w.vram = nil, nil
	for i := len(frames) - 1; i >= 0; i-- {
		stamp := frames[i].at
		if stamp > f.At {
			continue
		}
		if f.At-stamp > taskPowerGap {
			return
		}
		for _, s := range w.samples {
			if s.device && s.at == stamp {
				w.gpu, w.vram = s.gpu, s.vram
				return
			}
		}
		// A newer frame missing this PID invalidates an earlier reading.
		return
	}
}

func (w *taskWindow) evidence(f taskFact) (string, int64) {
	if f.Status == "reported" && f.Work != nil && f.Work.Running != nil {
		// A new process cannot inherit an old successful poll. Repeated
		// display of one result must never extend a work interval.
		if *f.Work.Running > 0 && f.CheckedAt >= w.since && f.CheckedAt <= f.At && f.At-f.CheckedAt <= maxProbeGap {
			return "work", f.CheckedAt
		}
		return "", 0
	}
	// Match the app activity thresholds. Queued, remaining, loaded model,
	// service online and in-flight requests do not prove execution.
	if f.CPU != nil && *f.CPU >= 5 && *f.CPU <= 100 || w.gpu != nil && *w.gpu >= 10 {
		return "activity", f.At
	}
	return "", 0
}

func (b *taskBook) finish(w *taskWindow) {
	if w.period == nil {
		return
	}
	p := w.period
	w.period = nil
	if p.End <= p.Start {
		return
	}
	p.integrate(b.frames)
	b.recent = append(b.recent, *p)
	slices.SortFunc(b.recent, func(a, c taskPeriod) int {
		if c.End != a.End {
			return cmp.Compare(c.End, a.End)
		}
		return cmp.Compare(a.PID, c.PID)
	})
	if len(b.recent) > maxTaskRecent {
		b.recent = slices.Delete(b.recent, maxTaskRecent, len(b.recent))
	}
}

func (b *taskBook) advance(w *taskWindow, f taskFact) {
	w.sample(f, b.frames)
	kind, end := w.evidence(f)
	if p := w.period; p != nil && (p.Kind != kind || end < p.End || (kind == "work" && end-p.End > maxProbeGap)) {
		b.finish(w)
	}
	if kind == "" {
		return
	}
	if w.period == nil {
		w.period = &taskPeriod{Adapter: f.Adapter, Source: f.Source, Kind: kind, PID: f.PID, Started: f.Started, ID: f.ID, Start: end, Cards: []boardEnergy{}}
	}
	p := w.period
	p.End = end
	p.Seconds = float64(p.End-p.Start) / 1000
	for _, s := range w.samples {
		if s.at < p.Start || s.at > p.End {
			continue
		}
		p.CPUPeak = peak(p.CPUPeak, s.cpu)
		p.RAMPeak = peak(p.RAMPeak, s.ram)
		p.GPUPeak = peak(p.GPUPeak, s.gpu)
		p.VRAMPeak = peak(p.VRAMPeak, s.vram)
	}
	p.integrate(b.frames)
}

// All updates run under Monitor.mu. Each new app sample verifies the
// process generation before accepting any intervening PDH observations.
func (b *taskBook) observe(now int64, facts []taskFact, rules appRules) {
	if b.windows == nil && len(facts) == 0 && len(b.recent) == 0 {
		return
	}
	next := make(map[int]*taskWindow, min(len(facts), maxTracks))
	for _, f := range facts[:min(len(facts), maxTracks)] {
		if f.Started <= 0 || f.Started > f.At {
			continue
		}
		key := keyFor(f)
		w := b.windows[f.PID]
		if w == nil || w.key != key || now <= w.last || now-w.last > maxAppGap {
			w = &taskWindow{key: key, since: f.At}
		}
		next[f.PID] = w
		b.advance(w, f)
	}
	for pid, w := range b.windows {
		if next[pid] != w {
			b.finish(w)
		}
	}
	b.windows = next
	if len(next) == 0 {
		b.frames = nil
		b.windows = nil
	}
	if len(b.recent) > 0 {
		grants := taskGrants(rules)
		b.recent = slices.DeleteFunc(b.recent, func(p taskPeriod) bool {
			return p.End > now || now-p.End >= dayMS || p.Source != "process" && !grants[taskPermit{p.ID, p.Adapter, p.Source}]
		})
	}
}

func (m *Monitor) taskView(now int64) taskReport {
	m.mu.Lock()
	defer m.mu.Unlock()
	report := taskReport{Time: now, At: m.at, Partial: m.current.Partial, Current: []currentTask{}, Recent: []taskPeriod{}}
	facts := m.taskFactsLocked(now)
	if m.at <= 0 || now < m.at || now-m.at > (3*appInterval).Milliseconds() {
		report.Partial = true
		m.tasks.observe(now, nil, m.rules)
	}
	if len(facts) > maxTracks {
		facts = facts[:maxTracks]
		report.Partial = true
	}
	for _, f := range facts {
		row := currentTask{taskFact: f}
		if w := m.tasks.windows[f.PID]; w != nil && w.key == keyFor(f) && w.last == f.At {
			row.GPU, row.VRAM = w.gpu, w.vram
			if kind, _ := w.evidence(f); w.period != nil && w.period.Kind == kind {
				p := *w.period
				p.Cards = slices.Clone(p.Cards)
				row.Period = &p
			}
		}
		report.Current = append(report.Current, row)
	}
	grants := taskGrants(m.rules)
	for _, p := range m.tasks.recent {
		if p.End <= now && now-p.End < dayMS && (p.Source == "process" || grants[taskPermit{p.ID, p.Adapter, p.Source}]) {
			report.Recent = append(report.Recent, p)
		}
	}
	return report
}

func (m *Monitor) serveTasks(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet || !localDeviceRequest(r) {
		deviceError(w, 403, "forbidden")
		return
	}
	if r.URL.RawQuery != "" {
		deviceError(w, 400, "invalid")
		return
	}
	view := m.taskView(time.Now().UnixMilli())
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(view)
}
