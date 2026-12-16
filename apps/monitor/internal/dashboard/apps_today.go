package dashboard

import (
	"cmp"
	"encoding/json"
	"net/http"
	"slices"
	"sort"
	"time"

	"pulse.local/monitor/internal/applications"
)

const (
	maxAppGap    = int64(appInterval * 3 / 2 / time.Millisecond)
	maxProbeGap  = 45_000 // the scheduled probe period is 30 s, with sampling jitter
	maxAppIssues = 50
)

func appMidnight(at int64) int64 {
	t := time.UnixMilli(at)
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, t.Location()).UnixMilli()
}

// Use the same scope as a service card. IPv4 and IPv6 listeners owned by one
// process share its CPU/GPU counters. Independently configured health checks
// and history links still belong to their specific socket.
type serviceID struct {
	pid, port int
	started   int64
}

func serviceKey(l *applications.Listener) serviceID {
	return serviceID{l.PID, l.Port, l.Started}
}

func (m *Monitor) primaryBindings(entries map[string]*applications.Listener) map[serviceID]string {
	priority := func(l *applications.Listener) int {
		rule := m.rules[bindingKey(*l)]
		if rule == nil {
			return 0
		}
		if rule.Monitor == "" {
			return 1
		}
		return 2
	}
	owners := make(map[serviceID]string, len(entries))
	for id, l := range entries {
		if l == nil {
			continue
		}
		k := serviceKey(l)
		if prev := owners[k]; prev != "" {
			a, b := priority(l), priority(entries[prev])
			if a < b || a == b && id > prev {
				continue
			}
		}
		owners[k] = id
	}
	return owners
}

// Keep only the last sample's observed and busy flags in memory. A restart,
// missing owner or telemetry gap cannot contribute a duration. Never infer
// activity from the 30-second peaks stored by older versions.
type appLoad struct {
	at          int64
	valid, busy uint8
}

func (v *appLoad) add(bit uint8, value *float64, threshold float64) {
	if value != nil && *value >= 0 && *value <= 100 {
		v.valid |= bit
		if *value >= threshold {
			v.busy |= bit
		}
	}
}

func (tr *track) observeActivity(previous, midnight int64, l applications.Listener, primary, ambiguous bool) {
	b := &tr.points[len(tr.points)-1]
	if b.Listening == 1 || primary {
		b.Secondary = !primary
	}
	if !primary || ambiguous {
		tr.load = appLoad{}
		return
	}
	prev, cur := tr.load, appLoad{at: b.At}
	if l.TreeSize == 0 {
		cur.add(1, l.CPU, 5)
	} else {
		cur.add(2, l.TreeCPU, 5)
	}
	cur.add(4, tr.live.GPU, 10)
	tr.load = cur
	common := prev.valid & cur.valid
	if common == 0 || prev.at != previous || cur.at <= previous || cur.at-previous > maxAppGap {
		return
	}
	// Give each observation half of its adjacent interval. Attribute it to
	// the closing bin, clipping the first interval at host-local midnight.
	start := max(previous, midnight)
	mid := max(start, previous+(cur.at-previous)/2)
	b.ObservedMS += int32(cur.at - start)
	if prev.busy&common != 0 {
		b.ActiveMS += int32(mid - start)
	}
	if cur.busy&common != 0 {
		b.ActiveMS += int32(cur.at - mid)
	}
}

type serviceLabel struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Port int    `json:"port"`
}

type dailyApp struct {
	serviceLabel
	ObservedSec float64 `json:"observedSec"`
	ActiveSec   float64 `json:"activeSec"`
	Restarts    int     `json:"restarts"`
	Checks      int     `json:"checks"`
	Failed      int     `json:"failed"`
}

type appIssue struct {
	serviceLabel
	Kind        string `json:"kind"`
	Start       int64  `json:"start"`
	End         int64  `json:"end"`
	Count       int    `json:"count"`
	Code        int    `json:"code,omitempty"`
	RecoveredAt int64  `json:"recoveredAt,omitempty"`
	Approximate bool   `json:"approximate,omitempty"`
}

type dailyApps struct {
	Time      int64          `json:"time"`
	From      int64          `json:"from"`
	Date      string         `json:"date"`
	Storage   appStorageView `json:"storage"`
	Partial   bool           `json:"partial"`
	Apps      []dailyApp     `json:"apps"`
	Issues    []appIssue     `json:"issues"`
	Truncated bool           `json:"truncated"`
}

// Keep a bounded, deterministic timeline even when failures alternate.
func (day *dailyApps) note(e appIssue) {
	i, _ := slices.BinarySearchFunc(day.Issues, e, func(a, b appIssue) int {
		return cmp.Or(cmp.Compare(b.End, a.End), cmp.Compare(a.ID, b.ID), cmp.Compare(a.Kind, b.Kind))
	})
	if len(day.Issues) == maxAppIssues {
		day.Truncated = true
		if i == maxAppIssues {
			return
		}
		day.Issues = day.Issues[:maxAppIssues-1]
	}
	day.Issues = slices.Insert(day.Issues, i, e)
}

func (day *dailyApps) summarize(tr *track) {
	e := tr.endpoint
	app := dailyApp{serviceLabel: serviceLabel{e.ID, e.Name, e.Port}}
	var observed, active int64
	var seen bool
	var failure appIssue
	flush := func() {
		if failure.Count > 0 {
			day.note(failure)
			failure = appIssue{}
		}
	}
	i := sort.Search(len(tr.points), func(i int) bool { return tr.points[i].At >= day.From })
	for j := i; j < len(tr.points); j++ {
		b := &tr.points[j]
		if b.At > day.Time {
			break
		}
		if !b.Secondary && b.Listening > 0 {
			seen = true
			active += int64(b.ActiveMS)
			observed += int64(b.ObservedMS)
			app.Restarts += b.Restarts
			if b.Restarts > 0 {
				// Events are capped at 64 per binding. Preserve the bin count
				// and explicitly flag an approximate time if details expired.
				issue := appIssue{serviceLabel: app.serviceLabel, Kind: "restart"}
				for _, ev := range tr.events {
					if ev.Kind != "restart" || ev.Time/bucketMS != b.At/bucketMS {
						continue
					}
					if issue.Count == 0 {
						issue.Start = ev.Time
					}
					issue.End = ev.Time
					issue.Count++
				}
				if issue.Count != b.Restarts {
					issue.Start, issue.End, issue.Count, issue.Approximate = b.At, b.At, b.Restarts, true
				}
				day.note(issue)
			}
		}
		if b.Restarts > 0 || b.Listening < b.Samples {
			flush()
		}
		p := b.Probe
		if p == nil || p.Time < day.From || p.Time > day.Time || p.Time <= 0 {
			continue
		}
		if failure.Count > 0 && (p.Time <= failure.End || p.Time-failure.End > maxProbeGap) {
			flush()
		}
		app.Checks++
		kind := ""
		switch {
		case p.Code == 0:
			kind = "noResponse"
		case p.Code >= 500 && p.Code < 600:
			kind = "httpError"
		default:
			if p.Code >= 200 && p.Code < 400 {
				failure.RecoveredAt = p.Time
			}
			flush()
			continue
		}
		app.Failed++
		if failure.Count == 0 || failure.Code != p.Code {
			flush()
			failure = appIssue{serviceLabel: app.serviceLabel, Kind: kind, Start: p.Time, Code: p.Code}
		}
		failure.End = p.Time
		failure.Count++
	}
	flush()
	if seen || app.Checks > 0 {
		app.ActiveSec = float64(active) / 1000
		app.ObservedSec = float64(observed) / 1000
		day.Apps = append(day.Apps, app)
	}
}

func (m *Monitor) appReport() dailyApps {
	m.mu.RLock()
	defer m.mu.RUnlock()
	day := dailyApps{
		Time: m.at, From: max(appMidnight(m.at), m.at-dayMS),
		Date:    time.UnixMilli(m.at).Format("2006-01-02"),
		Partial: m.current.Partial, Apps: []dailyApp{}, Issues: []appIssue{},
	}
	for _, tr := range m.tracks {
		day.summarize(tr)
	}
	slices.SortFunc(day.Apps, func(a, b dailyApp) int {
		return cmp.Or(cmp.Compare(b.ActiveSec, a.ActiveSec), cmp.Compare(b.ObservedSec, a.ObservedSec),
			cmp.Compare(a.Name, b.Name), cmp.Compare(a.Port, b.Port), cmp.Compare(a.ID, b.ID))
	})
	return day
}

func (m *Monitor) appsToday(w http.ResponseWriter, r *http.Request) {
	if r.URL.RawQuery != "" {
		http.Error(w, "invalid day", http.StatusBadRequest)
		return
	}
	day := m.appReport()
	if day.Time <= 0 {
		http.Error(w, "waiting for application samples", http.StatusServiceUnavailable)
		return
	}
	day.Storage = m.archive.view(r)
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(day)
}
