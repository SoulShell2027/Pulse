package history

import (
	"bufio"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"pulse.local/monitor/internal/telemetry"
)

const Day = 24 * time.Hour
const fileLayout = "20060102-15"
const suffix = ".pulse-v1.jsonl"

// Store only machine-level metrics, never process names or identifiers.
// The original s/v arrays are frozen. New metrics live in optional x arrays,
// indexed independently for hosts and cards. Append to each set in order.
// Old rows have no x array; never interpret a missing slot as a zero sample.
var hostKeys = [...]string{"cpu", "ram", "rx", "tx"}
var gpuKeys = [...]string{"gpu", "vram", "temp", "power", "clock", "fan", "bus"}
var hostExtra = [...]string{
	"cpuMHz", "cpuUtility", "available", "commit", "commitLimit", "cache", "pagesIn",
	"read", "write", "iops", "latency", "queue", "cpuTemp", "cpuPower",
	"pLoad", "eLoad", "dimmTemp", "driveTemp", "pchTemp", "vrmTemp", "netErrors", "netDiscards",
	"anePower", "memoryPSI",
}
var gpuExtra = [...]string{
	"memClock", "smClock", "videoClock", "pcieRx", "pcieTx", "encode", "decode",
	"instant", "powerCap", "thermal", "memTemp", "compute", "graphics", "copy",
	"pcieSpeed", "powerHeadroom", "pcieGen", "pcieWidth", "fanRPM", "powerBrake",
}

const hostOffset = len(hostKeys) + len(gpuKeys)
const gpuOffset = hostOffset + len(hostExtra)

var keys = func() []string {
	all := append(hostKeys[:], gpuKeys[:]...)
	all = append(all, hostExtra[:]...)
	return append(all, gpuExtra[:]...)
}()

type device struct {
	ExcludesReserved bool                  `json:"ex,omitempty"`
	Index            int                   `json:"i"`
	Name             string                `json:"name"`
	Values           [len(gpuKeys)]float32 `json:"v"`
	Extra            []float32             `json:"x,omitempty"`
	FreePct          *float32              `json:"freePct,omitempty"`
}
type frame struct {
	At    int64                  `json:"t"`
	Host  [len(hostKeys)]float32 `json:"s"`
	Extra []float32              `json:"x,omitempty"`
	Cards []device               `json:"g"`
	Parts map[string]partReading `json:"p,omitempty"`
}

func value(m telemetry.Metrics, id string) float32 {
	if x, ok := m[id]; ok {
		return float32(math.Round(x*100000) / 100000)
	}
	return -1
}

func extension(ids []string, values, engines telemetry.Metrics) []float32 {
	var extra []float32
	for i, k := range ids {
		source := values
		if k == "compute" || k == "graphics" || k == "copy" {
			source = engines
		}
		x := value(source, k)
		if x < 0 {
			continue
		}
		if extra == nil {
			extra = make([]float32, 0, len(ids))
		}
		for len(extra) < i {
			extra = append(extra, -1)
		}
		extra = append(extra, x)
	}
	return extra
}

func capture(s telemetry.Snapshot) frame {
	f := frame{At: s.Time, Extra: extension(hostExtra[:], s.System.Values, nil)}
	for i := range f.Host {
		f.Host[i] = value(s.System.Values, keys[i])
	}
	for _, g := range s.GPUs {
		_, v2 := g.Values["reserved"]
		d := device{Index: g.Index, Name: g.Name, ExcludesReserved: v2}
		d.Extra = extension(gpuExtra[:], g.Values, g.Engines)
		if free, ok := g.Values["free"]; ok && g.Total > 0 && free >= 0 && free <= g.Total {
			pct := float32(100 * free / g.Total)
			d.FreePct = &pct
		}
		for i := range d.Values {
			d.Values[i] = value(g.Values, keys[i+len(f.Host)])
		}
		f.Cards = append(f.Cards, d)
	}
	return f
}

type snapshotKey struct {
	seconds, index int
	local          bool
}

type Store struct {
	mu       sync.RWMutex
	dir      string
	frames   []frame
	tiers    [3]*tier
	live     telemetry.Snapshot
	lastHour string
	cache    map[snapshotKey][]byte
	persist  bool
}

func Open(dir string) *Store {
	st := &Store{dir: dir, cache: make(map[snapshotKey][]byte), tiers: [3]*tier{
		newTier(30*time.Second, 7, "30s"),
		newTier(5*time.Minute, 30, "5m"),
		newTier(time.Hour, 365, "1h"),
	}}
	if dir == "" {
		return st
	}
	if err := os.MkdirAll(dir, 0750); err != nil {
		return st
	}
	now := time.Now().UTC()
	files, _ := os.ReadDir(dir)
	for _, t := range st.tiers {
		t.load(dir, files, now.UnixMilli())
	}
	// The last unsealed bucket exists only in the raw log. If Pulse has
	// been off longer than a day, recover that tail before normal rotation
	// removes it. Push trims the raw view to 24h before serving any data.
	start := now.Add(-Day)
	end := now
	for i := len(files) - 1; i >= 0; i-- {
		stem, ok := strings.CutSuffix(files[i].Name(), suffix)
		if !ok || !files[i].Type().IsRegular() {
			continue
		}
		hour, err := time.Parse(fileLayout, stem)
		if err != nil || hour.After(now) {
			continue
		}
		if hour.Before(start) && hour.Add(time.Hour).After(now.Add(-365*Day)) {
			start, end = hour.Add(-Day), hour
		}
		break
	}
	var prev int64
	for t := start.Truncate(time.Hour); !t.After(end); t = t.Add(time.Hour) {
		f, err := os.Open(filepath.Join(dir, t.Format(fileLayout)+suffix))
		if err != nil {
			continue
		}
		scanner := bufio.NewScanner(f)
		for scanner.Scan() {
			var item frame
			if json.Unmarshal(scanner.Bytes(), &item) == nil && item.At > prev && item.At >= start.UnixMilli() && item.At <= now.UnixMilli() {
				st.frames = append(st.frames, item)
				prev = item.At
			}
		}
		f.Close()
	}
	return st
}

// Prune only our own hourly and daily segments, leaving unrelated files untouched.
func (st *Store) save(f frame) bool {
	if st.dir == "" {
		return false
	}
	t := time.UnixMilli(f.At).UTC()
	hour := t.Format(fileLayout)
	rotate := hour != st.lastHour
	if rotate {
		if err := os.MkdirAll(st.dir, 0750); err != nil {
			return false
		}
		files, _ := os.ReadDir(st.dir)
		for _, archive := range st.tiers {
			archive.prune(st.dir, files, f.At)
		}
		for _, p := range files {
			if !p.Type().IsRegular() || !strings.HasSuffix(p.Name(), suffix) {
				continue
			}
			start, err := time.Parse(fileLayout, strings.TrimSuffix(p.Name(), suffix))
			if err == nil && !start.Add(time.Hour).After(t.Add(-Day)) {
				_ = os.Remove(filepath.Join(st.dir, p.Name()))
			}
		}
	}
	file, err := appendLog(filepath.Join(st.dir, hour+suffix), rotate)
	if err != nil {
		return false
	}
	err = json.NewEncoder(file).Encode(f)
	if file.Close() != nil || err != nil {
		st.lastHour = ""
		return false
	}
	st.lastHour = hour
	return true
}
func (st *Store) Push(s telemetry.Snapshot) {
	f := capture(s)
	st.mu.Lock()
	defer st.mu.Unlock()
	f.Parts = captureParts(st.frames, f.At, s.System)
	ok := true
	for _, archive := range st.tiers {
		archive.update(st.frames, &f, s.GPUs)
		if st.dir != "" && !archive.save(st.dir) {
			ok = false
		}
	}
	st.persist = st.save(f) && ok
	st.live = s
	for len(st.frames) > 0 && st.frames[len(st.frames)-1].At >= f.At {
		st.frames = st.frames[:len(st.frames)-1]
	}
	for len(st.frames) > 0 && st.frames[0].At < f.At-Day.Milliseconds() {
		st.frames = st.frames[1:]
	}
	st.frames = append(st.frames, f)
	clear(st.cache)
}

type Stat struct {
	Avg    float64 `json:"avg"`
	Min    float64 `json:"min"`
	Max    float64 `json:"max"`
	Count  int     `json:"n"`
	PeakAt int64   `json:"peakAt"`
}

func (s *Stat) add(x float32, at int64) {
	if x < 0 {
		return
	}
	v := float64(x)
	if s.Count == 0 || v < s.Min {
		s.Min = v
	}
	if s.Count == 0 || v > s.Max {
		s.Max = v
		s.PeakAt = at
	}
	s.Count++
	s.Avg += (v - s.Avg) / float64(s.Count)
}

type Point struct {
	T      int64             `json:"t"`
	Values telemetry.Metrics `json:"v"`
}
type Report struct {
	SourceStep int64           `json:"sourceStep"`
	Step       int64           `json:"step"`
	Start      int64           `json:"start"`
	Points     []Point         `json:"points"`
	Stats      map[string]Stat `json:"stats"`
	Insights   Insights        `json:"insights"`
}
type Response struct {
	Live       telemetry.Snapshot `json:"live"`
	History    Report             `json:"history"`
	Persistent bool               `json:"persistent"`
}
type bucket [gpuOffset + len(gpuExtra)]Stat

func (b *bucket) update(f *frame, index int, name string, reserved float32) {
	for i, x := range f.Host {
		b[i].add(x, f.At)
	}
	for i, x := range f.Extra[:min(len(f.Extra), len(hostExtra))] {
		b[hostOffset+i].add(x, f.At)
	}
	for n := range f.Cards {
		d := &f.Cards[n]
		if d.Index == index && d.Name == name {
			for i := range d.Values {
				b[len(f.Host)+i].add(d.base(i, reserved), f.At)
			}
			for i, x := range d.Extra[:min(len(d.Extra), len(gpuExtra))] {
				b[gpuOffset+i].add(x, f.At)
			}
			break
		}
	}
}
func rounded(x float64) float64 { return math.Round(x*1e5) / 1e5 }
func report(frames []frame, end int64, seconds int, index int, name string, reserved float32) Report {
	start := end - int64(seconds)*1000
	insights := analyze(frames, start, end, index, name, true)
	begin := sort.Search(len(frames), func(i int) bool { return frames[i].At >= start })
	frames = frames[begin:]
	// On a fresh install a 24h view may only have minutes of data.
	// Preserve useful resolution until the selected time window fills up.
	step := int64(2000)
	if seconds > 300 && len(frames) > 1 {
		duration := end - frames[0].At
		for _, ms := range []int64{2000, 5000, 10000, 20000, 30000, 60000, 120000, 240000, 480000} {
			step = ms
			if duration <= step*180 {
				break
			}
		}
	}
	h := Report{Start: start, SourceStep: 2000, Step: step, Points: make([]Point, 0, 182), Stats: map[string]Stat{}, Insights: insights}
	var totals, bin bucket
	var t int64
	flush := func() {
		if t == 0 {
			return
		}
		h.point(t, &bin)
		bin = bucket{}
	}
	for j := range frames {
		f := &frames[j]
		if t > 0 && (step == 2000 || f.At/step != t/step) {
			flush()
		}
		totals.update(f, index, name, reserved)
		bin.update(f, index, name, reserved)
		t = f.At
	}
	flush()
	h.totals(&totals)
	return h
}

func (h *Report) point(t int64, bin *bucket) {
	p := Point{T: t, Values: telemetry.Metrics{}}
	for i, s := range bin {
		if s.Count > 0 {
			p.Values[keys[i]] = rounded(s.Avg)
		}
	}
	h.Points = append(h.Points, p)
}

func (h *Report) totals(totals *bucket) {
	for i, v := range totals {
		if v.Count > 0 {
			v.Avg = rounded(v.Avg)
			v.Min = rounded(v.Min)
			v.Max = rounded(v.Max)
			h.Stats[keys[i]] = v
		}
	}
}

func (st *Store) report(end int64, seconds, index int, name string, reserved float32) Report {
	if seconds > int(Day/time.Second) {
		for _, t := range st.tiers {
			if int64(seconds)*1000 <= t.keep {
				return t.report(st.frames, end, seconds, index, name)
			}
		}
	}
	return report(st.frames, end, seconds, index, name, reserved)
}

// Default to the established LAN-visible fields for callers without request context.
func (st *Store) JSON(seconds int, index int) ([]byte, bool) {
	return st.SnapshotJSON(seconds, index, false)
}

// Never reuse a local response with extra hardware inventory for a LAN peer.
func (st *Store) SnapshotJSON(seconds int, index int, local bool) ([]byte, bool) {
	st.mu.Lock()
	defer st.mu.Unlock()
	s := st.live
	if s.Time == 0 {
		return nil, false
	}
	name := ""
	var reserved float32
	if len(s.GPUs) > 0 {
		card := s.GPUs[0]
		for _, g := range s.GPUs {
			if g.Index == index {
				card = g
			}
		}
		index = card.Index
		name = card.Name
		reserved = float32(card.Values["reserved"])
	} else {
		index = -1
	}
	key := snapshotKey{seconds, index, local}
	if b := st.cache[key]; b != nil {
		return b, true
	}
	if !local {
		s.System = s.System.Shared()
	}
	resp := Response{s, st.report(s.Time, seconds, index, name, reserved), st.persist}
	data, err := json.Marshal(resp)
	if err != nil {
		return nil, false
	}
	st.cache[key] = data
	return data, true
}
