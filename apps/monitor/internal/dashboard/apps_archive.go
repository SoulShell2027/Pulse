package dashboard

import (
	"compress/gzip"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// A ten-minute shard contains at most 20 bins per binding. Checkpoint only
// the open shard, and seal the previous one at rollover. No writes by default.
const appShardMS int64 = 20 * bucketMS
const appMarker = "enabled.json"
const shardSuffix = ".apps.json.gz"

type appStorageView struct {
	Enabled   bool   `json:"enabled"`
	CanManage bool   `json:"canManage"`
	SavedAt   int64  `json:"savedAt,omitempty"`
	Warning   string `json:"warning,omitempty"`
}

type appArchive struct {
	// Never acquire this mutex while holding Monitor.mu. Readers can
	// still sample telemetry while a checkpoint is being compressed.
	mu         sync.Mutex
	path       string
	from       int64
	status     appStorageView
	incomplete bool
}

type storedApp struct {
	Endpoint stoppedApp `json:"endpoint"`
	LastSeen int64      `json:"lastSeen"`
	Online   bool       `json:"online"`
	Points   []appBin   `json:"points"`
	Events   []appEvent `json:"events,omitempty"`
}

func (a *appArchive) view(r *http.Request) appStorageView {
	a.mu.Lock()
	defer a.mu.Unlock()
	s := a.status
	s.CanManage = a.path != "" && localDeviceRequest(r)
	return s
}

func (m *Monitor) setAppStorage(w http.ResponseWriter, r *http.Request) {
	origin := r.Header.Values("Origin")
	if !localDeviceRequest(r) || len(origin) != 1 || origin[0] != "http://"+r.Host || r.Header.Get("X-Pulse-Storage") != "1" {
		deviceError(w, 403, "forbidden")
		return
	}
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
		deviceError(w, 415, "invalid")
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, 129))
	var change struct {
		Enabled *bool `json:"enabled"`
	}
	if err != nil || len(raw) > 128 || r.URL.RawQuery != "" || !decodeDeviceJSON(raw, &change) || change.Enabled == nil {
		deviceError(w, 400, "invalid")
		return
	}
	if m.changeStorage(*change.Enabled, time.Now().UnixMilli()) != nil {
		deviceError(w, 500, "storage")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(m.archive.view(r))
}

func (a *appArchive) checkDir() error {
	info, err := os.Lstat(a.path)
	if err != nil {
		return err
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return os.ErrInvalid
	}
	return nil
}

func (m *Monitor) changeStorage(enabled bool, now int64) error {
	a := &m.archive
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.path == "" {
		return os.ErrInvalid
	}
	if enabled {
		if a.status.Enabled {
			return nil
		}
		if err := os.Mkdir(a.path, 0700); err != nil && !os.IsExist(err) {
			return err
		}
		if err := a.checkDir(); err != nil {
			return err
		}
		from := now / bucketMS * bucketMS
		if err := a.write(appMarker, from, false); err != nil {
			return err
		}
		a.from, a.incomplete, a.status = from, false, appStorageView{Enabled: true}
		// The active sample can still belong to the previous 30-second
		// bucket if the user toggled the switch just after a boundary.
		m.mu.RLock()
		started := m.at >= from
		m.mu.RUnlock()
		if started {
			return m.saveApps(true)
		}
		return nil
	}
	if err := a.checkDir(); err != nil && !os.IsNotExist(err) {
		return err
	}
	if err := os.Remove(filepath.Join(a.path, appMarker)); err != nil && !os.IsNotExist(err) {
		return err
	}
	a.from, a.incomplete, a.status = 0, false, appStorageView{}
	if _, err := a.shards(0, true); err != nil && !os.IsNotExist(err) {
		a.status.Warning = "cleanup"
		return err
	}
	return nil
}

func (a *appArchive) write(name string, data any, compressed bool) error {
	tmp, err := os.CreateTemp(a.path, ".save-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if compressed {
		gz, _ := gzip.NewWriterLevel(tmp, gzip.BestSpeed)
		err = json.NewEncoder(gz).Encode(data)
		if e := gz.Close(); err == nil {
			err = e
		}
	} else {
		err = json.NewEncoder(tmp).Encode(data)
	}
	if err == nil {
		err = tmp.Sync()
	}
	if e := tmp.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	return os.Rename(tmp.Name(), filepath.Join(a.path, name))
}

func (m *Monitor) flushApps(force bool) {
	m.archive.mu.Lock()
	defer m.archive.mu.Unlock()
	if m.archive.status.Enabled {
		_ = m.saveApps(force)
	}
}

func (m *Monitor) saveApps(force bool) (err error) {
	a := &m.archive
	defer func() {
		if err != nil {
			a.status.Warning = "write"
		} else if a.incomplete {
			a.status.Warning = "load"
		} else {
			a.status.Warning = ""
		}
	}()
	m.mu.RLock()
	now := m.at
	m.mu.RUnlock()
	prev := a.status.SavedAt
	if now == 0 || !force && now/bucketMS == prev/bucketMS {
		return nil
	}
	if now < a.from {
		return errors.New("clock before archive start")
	}
	if err = a.checkDir(); err != nil {
		return err
	}
	current := now / appShardMS * appShardMS
	if prev/appShardMS != now/appShardMS {
		if prev >= a.from && prev < now {
			if err = m.writeApps(prev / appShardMS * appShardMS); err != nil {
				return err
			}
		}
		if _, err = a.shards(now, false); err != nil {
			return err
		}
	}
	if err = m.writeApps(current); err != nil {
		return err
	}
	a.status.SavedAt = now
	return nil
}

// Clone the small active time slice, not the entire day. Do not serialize
// command lines, paths, PIDs, live verification keys or launch targets.
func (m *Monitor) writeApps(start int64) error {
	from := max(start, m.archive.from)
	until := start + appShardMS
	m.mu.RLock()
	rows := make([]storedApp, 0, len(m.tracks))
	for _, tr := range m.tracks {
		i := sort.Search(len(tr.points), func(i int) bool { return tr.points[i].At >= from })
		j := sort.Search(len(tr.points), func(i int) bool { return tr.points[i].At >= until })
		if i >= j {
			continue
		}
		row := storedApp{tr.endpoint, tr.lastSeen, tr.online, slices.Clone(tr.points[i:j]), nil}
		for _, e := range tr.events {
			if e.Time >= from && e.Time < until {
				row.Events = append(row.Events, e)
			}
		}
		rows = append(rows, row)
	}
	m.mu.RUnlock()
	return m.archive.write(strconv.FormatInt(start, 10)+shardSuffix, rows, true)
}

func (a *appArchive) shards(now int64, clearAll bool) ([]int64, error) {
	files, err := os.ReadDir(a.path)
	if err != nil {
		return nil, err
	}
	var dates []int64
	for _, f := range files {
		s, ok := strings.CutSuffix(f.Name(), shardSuffix)
		if !ok || !f.Type().IsRegular() {
			continue
		}
		d, err := strconv.ParseInt(s, 10, 64)
		if err != nil || d <= 0 || d%appShardMS != 0 || strconv.FormatInt(d, 10) != s {
			continue
		}
		if clearAll || d <= max(now-dayMS, a.from)-appShardMS {
			if err = os.Remove(filepath.Join(a.path, f.Name())); err != nil {
				return nil, err
			}
			continue
		}
		if d > now {
			// A backwards clock adjustment is not a reason to erase files.
			continue
		}
		dates = append(dates, d)
	}
	slices.Sort(dates)
	return dates, nil
}

func (m *Monitor) loadApps(data string, now int64) {
	if data == "" {
		return
	}
	a := &m.archive
	a.path = filepath.Join(data, "pulse-apps-v1")
	if err := a.checkDir(); err != nil {
		if !os.IsNotExist(err) {
			a.status.Warning = "load"
		}
		return
	}
	path := filepath.Join(a.path, appMarker)
	info, err := os.Lstat(path)
	if os.IsNotExist(err) {
		return
	}
	if err != nil || !info.Mode().IsRegular() || info.Size() > 64 {
		a.status.Warning = "load"
		return
	}
	b, err := os.ReadFile(path)
	if err != nil || json.Unmarshal(b, &a.from) != nil || a.from <= 0 || a.from > now || a.from%bucketMS != 0 {
		a.status.Warning = "load"
		return
	}
	a.status.Enabled = true
	dates, err := a.shards(now, false)
	if err != nil {
		a.incomplete = true
	}
	for _, d := range dates {
		if !m.readApps(d, now) {
			a.incomplete = true
		}
	}
	if a.incomplete {
		a.status.Warning = "load"
	}
}

// Cap both compressed input and decoded bytes. Invalid shards do not
// prevent a restart, nor can their state grant control or schedule probes.
func (m *Monitor) readApps(start, now int64) bool {
	a := &m.archive
	f, err := os.Open(filepath.Join(a.path, strconv.FormatInt(start, 10)+shardSuffix))
	if err != nil {
		return false
	}
	defer f.Close()
	gz, err := gzip.NewReader(io.LimitReader(f, 4<<20))
	if err != nil {
		return false
	}
	defer gz.Close()
	var rows []storedApp
	if !decodeLimited(gz, 8<<20, &rows) || len(rows) > maxTracks {
		return false
	}
	from := max(now-dayMS, a.from)
	seen := map[string]bool{}
	for _, row := range rows {
		e := row.Endpoint
		if _, err := netip.ParseAddr(e.Address); err != nil || e.Port < 1 || e.Port > 65535 || e.Name == "" || len(e.Name) > 1024 || seen[e.ID] || row.LastSeen > now || e.At > now {
			return false
		}
		if _, err := hex.DecodeString(e.ID); err != nil || len(e.ID) != 32 || len(row.Points) > 20 || len(row.Events) > 64 {
			return false
		}
		seen[e.ID] = true
		last := start - bucketMS
		for _, p := range row.Points {
			if p.ActiveMS < 0 || p.ActiveMS > p.ObservedMS || int64(p.ObservedMS) > bucketMS+maxAppGap ||
				(p.ObservedMS != 0 && (p.Secondary || p.Listening == 0)) {
				return false
			}
			if p.At/bucketMS <= last/bucketMS || p.At >= start+appShardMS || p.At > now || p.Samples < 1 || p.Listening < 0 || p.Listening > p.Samples || p.Restarts < 0 || p.Restarts > p.Listening {
				return false
			}
			last = p.At
		}
		for _, ev := range row.Events {
			if ev.Time < start || ev.Time >= start+appShardMS || ev.Time > now {
				return false
			}
			switch ev.Kind {
			case "start", "stop", "restart", "timeout", "response":
			default:
				return false
			}
		}
	}
	for _, row := range rows {
		if row.LastSeen < now-dayMS {
			continue
		}
		id := row.Endpoint.ID
		tr := m.tracks[id]
		if tr == nil {
			if len(m.tracks) >= maxTracks {
				var oldest *track
				for _, t := range m.tracks {
					if oldest == nil || t.lastSeen < oldest.lastSeen {
						oldest = t
					}
				}
				if oldest.lastSeen >= row.LastSeen {
					continue
				}
				delete(m.tracks, oldest.live.ID)
			}
			tr = &track{live: appRuntime{ID: id}}
			m.tracks[id] = tr
		}
		tr.endpoint, tr.lastSeen, tr.online = row.Endpoint, row.LastSeen, row.Online
		for _, b := range row.Points {
			if b.At >= from {
				tr.points = append(tr.points, b)
				a.status.SavedAt = max(a.status.SavedAt, b.At)
			}
		}
		for _, e := range row.Events {
			if e.Time >= from {
				tr.event(e.Time, e.Kind)
			}
		}
	}
	return true
}
