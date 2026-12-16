package dashboard

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"time"
)

const (
	deviceEventFile  = ".pulse-device-events-v1.json"
	deviceEventLimit = 1024
	deviceEventAge   = int64(7 * 24 * 60 * 60 * 1000)
	pollGap          = int64(60_000)
	sampleStall      = int64(30_000)
)

type deviceEvent struct {
	Address string `json:"address"`
	Kind    string `json:"kind"`
	At      int64  `json:"at"`
	Since   int64  `json:"since,omitempty"`
	Hint    string `json:"hint,omitempty"`
}

type deviceEventView struct {
	Time     int64         `json:"time"`
	Revision string        `json:"revision"`
	Events   []deviceEvent `json:"events"`
	Warning  string        `json:"warning,omitempty"`
}

// Observations use the observer's clock. Peer timestamps are only compared
// against earlier samples from the same peer, never the local wall clock.
type peerWatch struct {
	restored, offline, stale, seen    bool
	name                              string
	observed, changed, sample, uptime int64
	failed                            int64
	misses                            int
}

// Protected by deviceList.mu. Reading events never triggers requests and
// cached or skipped devices are never treated as fresh observations.
type deviceTimeline struct {
	path    string
	watches map[string]*peerWatch
	rows    []deviceEvent // chronological
	dirty   bool
	warning string
}

func (log *deviceTimeline) setTargets(targets []deviceTarget) {
	next := make(map[string]*peerWatch, len(targets))
	for _, target := range targets {
		address := target.Address.String()
		w := log.watches[address]
		if w == nil {
			w = &peerWatch{}
		}
		next[address] = w
	}
	log.watches = next
}

// A continuing boot after a confirmed outage is compatible with waking from
// sleep, but also with a network interruption. Never claim a definite wake.
func (w *peerWatch) recoveryHint(live *briefHost, at int64) string {
	if live == nil || w.uptime <= 0 || live.System.Uptime <= 0 || live.Time <= w.sample || live.System.Name != w.name {
		return ""
	}
	elapsed := (at - w.changed) / 1000
	if live.System.Uptime < w.uptime || live.System.Uptime <= elapsed {
		return "reboot"
	}
	seconds := live.System.Uptime - w.uptime
	sampleElapsed := (live.Time - w.sample) / 1000
	if at-w.failed >= 60_000 && w.misses >= 4 && seconds >= elapsed-10 && seconds <= elapsed+10 &&
		sampleElapsed >= elapsed-10 && sampleElapsed <= elapsed+10 {
		return "wake"
	}
	return ""
}

func (log *deviceTimeline) observe(r deviceReport, at int64) {
	w := log.watches[r.Address]
	if w == nil || at <= 0 || at == w.observed {
		return
	}
	emit := func(kind string, since int64, hint string) {
		log.rows = append(log.rows, deviceEvent{Address: r.Address, Kind: kind, At: at, Since: since, Hint: hint})
		log.dirty = true
	}
	gap := w.restored || (w.observed != 0 && (at-w.observed > pollGap || at < w.observed))
	if gap {
		// A dashboard restart has no reliable last-poll timestamp.
		since := w.observed
		if since > at {
			since = 0
		}
		emit("gap", since, "")
		*w = peerWatch{}
	}
	w.observed = at

	live := r.Live
	if live == nil && r.Version == "" && r.Latency == 0 {
		if w.offline {
			w.misses++
			return
		}
		if w.misses == 0 {
			w.failed = at
		}
		w.misses++
		if w.misses >= 3 && at-w.failed >= 8000 {
			w.offline, w.stale = true, false
			emit("offline", w.failed, "")
		}
		return
	}
	if w.offline {
		emit("recovered", w.failed, w.recoveryHint(live, at))
		w.offline = false
		w.seen = true
		w.changed = at
	}
	w.misses, w.failed = 0, 0

	// A live health endpoint with absent or frozen samples is a collection
	// interruption, distinct from a host that cannot be reached at all.
	if live == nil || live.Time <= 0 || live.Time == w.sample {
		if w.changed == 0 {
			w.changed = at
		}
		if !w.stale && at-w.changed >= sampleStall {
			w.stale = true
			emit("stale", w.changed, "")
		}
		return
	}
	if w.stale {
		emit("resumed", w.changed, "")
	} else if !w.seen && !gap {
		emit("online", 0, "")
	}
	w.stale = false
	w.seen = true
	w.changed, w.sample, w.uptime, w.name = at, live.Time, live.System.Uptime, live.System.Name
}

// Only a digest is written to disk. It can be resolved against the current
// list, but cannot introduce a destination or grant access to peer details.
func deviceEventKey(address string) string {
	sum := sha256.Sum256([]byte("pulse-peer-v1\x00" + address))
	return hex.EncodeToString(sum[:16])
}

func (e deviceEvent) valid() bool {
	if e.At <= 0 || e.Since < 0 || e.Since > e.At {
		return false
	}
	switch e.Kind {
	case "online", "offline", "gap", "stale", "resumed":
		return e.Hint == ""
	case "recovered":
		return e.Hint == "" || e.Hint == "wake" || e.Hint == "reboot"
	}
	return false
}

func loadDeviceTimeline(dir string, targets []deviceTarget) *deviceTimeline {
	log := &deviceTimeline{path: filepath.Join(dir, deviceEventFile)}
	log.setTargets(targets)
	var rows []deviceEvent
	err := readBoundedDeviceFile(log.path, &rows, 256<<10)
	if os.IsNotExist(err) {
		return log
	}
	if err != nil || rows == nil || len(rows) > deviceEventLimit {
		log.warning = "load"
		return log
	}
	keys := make(map[string]string, len(targets))
	for address := range log.watches {
		keys[deviceEventKey(address)] = address
	}
	for _, row := range rows {
		addr := keys[row.Address]
		if !row.valid() || addr == "" {
			log.dirty = true
			continue
		}
		row.Address = addr
		log.rows = append(log.rows, row)
	}
	log.flush(time.Now().UnixMilli())
	for _, row := range log.rows {
		log.watches[row.Address].restored = true
	}
	return log
}

// Forget records on removal, including changes made while Pulse was stopped.
// Persist transitions only; neither an idle tab nor polling causes a heartbeat
// write. A bad or linked file stays untouched and is flagged in the response.
func (log *deviceTimeline) flush(now int64) {
	n := len(log.rows)
	log.rows = slices.DeleteFunc(log.rows, func(e deviceEvent) bool {
		return log.watches[e.Address] == nil || e.At < now-deviceEventAge || e.At > now
	})
	if len(log.rows) > deviceEventLimit {
		log.rows = log.rows[len(log.rows)-deviceEventLimit:]
	}
	if n != len(log.rows) {
		log.dirty = true
	}
	if !log.dirty || log.path == "" || log.warning == "load" {
		return
	}
	saved := make([]deviceEvent, len(log.rows))
	for i, row := range log.rows {
		row.Address = deviceEventKey(row.Address)
		saved[i] = row
	}
	if writeDeviceJSON(log.path, saved) != nil {
		log.warning = "write"
		return
	}
	log.warning = ""
	log.dirty = false
}

func (d *deviceList) serveEvents(w http.ResponseWriter, r *http.Request) {
	if !localDeviceRequest(r) || r.Method != http.MethodGet {
		deviceError(w, 403, "forbidden")
		return
	}
	if r.URL.RawQuery != "" {
		deviceError(w, 400, "invalid")
		return
	}
	d.mu.Lock()
	if d.invalid || d.config.path == "" || d.events == nil {
		d.mu.Unlock()
		deviceError(w, 500, "storage")
		return
	}
	now := time.Now().UnixMilli()
	d.events.flush(now)
	v := deviceEventView{Time: now, Revision: d.revision, Warning: d.events.warning, Events: make([]deviceEvent, len(d.events.rows))}
	for i, row := range d.events.rows {
		v.Events[len(v.Events)-1-i] = row
	}
	d.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}
