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

// Stable on-disk schema. Samples have no process names or identifiers.
var keys = [...]string{"cpu", "ram", "rx", "tx", "gpu", "vram", "temp", "power", "clock", "fan", "bus"}

type device struct {
	ExcludesReserved bool       `json:"ex,omitempty"`
	Index            int        `json:"i"`
	Name             string     `json:"name"`
	Values           [7]float32 `json:"v"`
}
type frame struct {
	At    int64      `json:"t"`
	Host  [4]float32 `json:"s"`
	Cards []device   `json:"g"`
}

func value(m telemetry.Metrics, id string) float32 {
	if x, ok := m[id]; ok {
		return float32(math.Round(x*100000) / 100000)
	}
	return -1
}
func capture(s telemetry.Snapshot) frame {
	f := frame{At: s.Time}
	for i := range f.Host {
		f.Host[i] = value(s.System.Values, keys[i])
	}
	for _, g := range s.GPUs {
		_, v2 := g.Values["reserved"]
		d := device{Index: g.Index, Name: g.Name, ExcludesReserved: v2}
		for i := range d.Values {
			d.Values[i] = value(g.Values, keys[i+len(f.Host)])
		}
		f.Cards = append(f.Cards, d)
	}
	return f
}

type Store struct {
	mu       sync.RWMutex
	dir      string
	frames   []frame
	live     telemetry.Snapshot
	lastHour string
	cache    map[[2]int][]byte
	persist  bool
}

func Open(dir string) *Store {
	st := &Store{dir: dir, cache: make(map[[2]int][]byte)}
	if dir == "" {
		return st
	}
	if err := os.MkdirAll(dir, 0750); err != nil {
		return st
	}
	now := time.Now().UTC()
	start := now.Add(-Day)
	var prev int64
	for t := start.Truncate(time.Hour); !t.After(now); t = t.Add(time.Hour) {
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

// Prune only our hourly segments, leaving unrelated files untouched.
func (st *Store) save(f frame) bool {
	if st.dir == "" {
		return false
	}
	t := time.UnixMilli(f.At).UTC()
	hour := t.Format(fileLayout)
	if hour != st.lastHour {
		if err := os.MkdirAll(st.dir, 0750); err != nil {
			return false
		}
		files, _ := os.ReadDir(st.dir)
		for _, p := range files {
			if !p.Type().IsRegular() || !strings.HasSuffix(p.Name(), suffix) {
				continue
			}
			start, err := time.Parse(fileLayout, strings.TrimSuffix(p.Name(), suffix))
			if err == nil && !start.Add(time.Hour).After(t.Add(-Day)) {
				_ = os.Remove(filepath.Join(st.dir, p.Name()))
			}
		}
		st.lastHour = hour
	}
	file, err := os.OpenFile(filepath.Join(st.dir, hour+suffix), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0640)
	if err != nil {
		return false
	}
	err = json.NewEncoder(file).Encode(f)
	return file.Close() == nil && err == nil
}
func (st *Store) Push(s telemetry.Snapshot) {
	f := capture(s)
	ok := st.save(f)
	st.mu.Lock()
	defer st.mu.Unlock()
	st.persist = ok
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
	Step   int64           `json:"step"`
	Start  int64           `json:"start"`
	Points []Point         `json:"points"`
	Stats  map[string]Stat `json:"stats"`
}
type Response struct {
	Live       telemetry.Snapshot `json:"live"`
	History    Report             `json:"history"`
	Persistent bool               `json:"persistent"`
}
type bucket [len(keys)]Stat

func (b *bucket) update(f frame, index int, name string, reserved float32) {
	for i, x := range f.Host {
		b[i].add(x, f.At)
	}
	for _, d := range f.Cards {
		if d.Index == index && d.Name == name {
			for i, x := range d.Values {
				// v1.0.0 used NVML's original counter, including the driver reserve.
				if !d.ExcludesReserved && keys[len(f.Host)+i] == "vram" && x >= 0 && reserved > 0 {
					x = max(0, x-reserved)
				}
				b[len(f.Host)+i].add(x, f.At)
			}
			break
		}
	}
}
func rounded(x float64) float64 { return math.Round(x*1e5) / 1e5 }
func report(frames []frame, end int64, seconds int, index int, name string, reserved float32) Report {
	start := end - int64(seconds)*1000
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
	h := Report{Start: start, Step: step, Points: make([]Point, 0, 182), Stats: map[string]Stat{}}
	var totals, bin bucket
	var t int64
	flush := func() {
		if t == 0 {
			return
		}
		p := Point{T: t, Values: telemetry.Metrics{}}
		for i, s := range bin {
			if s.Count > 0 {
				p.Values[keys[i]] = rounded(s.Avg)
			}
		}
		h.Points = append(h.Points, p)
		bin = bucket{}
	}
	for _, f := range frames {
		if t > 0 && (step == 2000 || f.At/step != t/step) {
			flush()
		}
		totals.update(f, index, name, reserved)
		bin.update(f, index, name, reserved)
		t = f.At
	}
	flush()
	for i, v := range totals {
		if v.Count > 0 {
			v.Avg = rounded(v.Avg)
			v.Min = rounded(v.Min)
			v.Max = rounded(v.Max)
			h.Stats[keys[i]] = v
		}
	}
	return h
}

// Cache one immutable response per GPU and range between sensor samples.
func (st *Store) JSON(seconds int, index int) ([]byte, bool) {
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
	key := [2]int{seconds, index}
	if b := st.cache[key]; b != nil {
		return b, true
	}
	resp := Response{s, report(st.frames, s.Time, seconds, index, name, reserved), st.persist}
	data, err := json.Marshal(resp)
	if err != nil {
		return nil, false
	}
	st.cache[key] = data
	return data, true
}
