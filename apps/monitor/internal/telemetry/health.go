package telemetry

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

// Only aggregate moments of prior completed minutes are kept. The key is a
// one-way digest of hardware type, model, index and load band. No raw sensor
// labels, serials, process names or network information enter this file.
const (
	healthFile  = ".pulse-health-v1.json"
	healthLimit = 2 << 20
	historyDays = 14
	maxProfiles = 512
	minMinutes  = 30
)

type HardwareHealth struct {
	Attention int              `json:"attention"`
	Storage   string           `json:"storage"`
	Profiles  []ThermalProfile `json:"profiles"`
	Signals   []HealthSignal   `json:"signals,omitempty"`
}
type HealthSignal struct {
	Kind  string `json:"kind"`
	Index int    `json:"index"`
}
type ThermalProfile struct {
	Kind      string  `json:"kind"`
	Index     int     `json:"index"`
	Band      string  `json:"band,omitempty"`
	Current   float64 `json:"current"`
	Minutes   int     `json:"minutes"`
	Mean      float64 `json:"mean,omitempty"`
	Threshold float64 `json:"threshold,omitempty"`
	Elevated  bool    `json:"elevated,omitempty"`
}
type moments struct {
	N       int     `json:"n"`
	Sum     float64 `json:"sum"`
	Squares float64 `json:"squares"`
}

func (m *moments) add(v float64) {
	m.N++
	m.Sum += v
	m.Squares += v * v
}

type thermalDay struct {
	Day int64 `json:"day"`
	moments
}
type healthArchive struct {
	file    string
	storage string
	stats   map[string][]thermalDay
	current map[string]moments
	minute  int64
	streak  map[string]time.Time
	last    time.Time
	pending chan bool
	dirty   bool
}

// SetHealthDirectory is optional. A missing or unreadable file never
// interrupts hardware sampling, and malformed files are not overwritten.
func (r *Reader) SetHealthDirectory(dir string) {
	if dir == "" {
		return
	}
	a := &r.health
	a.file = filepath.Join(dir, healthFile)
	a.storage = "pending"
	f, err := os.Open(a.file)
	if os.IsNotExist(err) {
		return
	}
	if err == nil {
		defer f.Close()
		var saved map[string][]thermalDay
		raw, readErr := io.ReadAll(io.LimitReader(f, healthLimit+1))
		if readErr == nil && len(raw) <= healthLimit && json.Unmarshal(raw, &saved) == nil && validHealth(saved) {
			a.stats = saved
			a.storage = "saved"
			return
		}
	}
	a.file = ""
	a.storage = "unavailable"
}

func validHealth(saved map[string][]thermalDay) bool {
	if saved == nil || len(saved) > maxProfiles {
		return false
	}
	for key, days := range saved {
		if _, err := hex.DecodeString(key); err != nil || len(key) != 32 || len(days) > historyDays {
			return false
		}
		var last int64
		for _, d := range days {
			if d.Day <= last || d.N <= 0 || d.N > 1440 || d.Sum <= 0 || d.Sum > 200*float64(d.N) || d.Squares < 0 || d.Squares > 40000*float64(d.N) || d.Squares+0.01 < d.Sum*d.Sum/float64(d.N) {
				return false
			}
			last = d.Day
		}
	}
	return true
}

func saveHealth(file string, data []byte) bool {
	if len(data) > healthLimit {
		return false
	}
	f, err := os.CreateTemp(filepath.Dir(file), ".health-*")
	if err != nil {
		return false
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	_, err = f.Write(data)
	if f.Close() != nil || err != nil {
		return false
	}
	return os.Rename(tmp, file) == nil
}

func (a *healthArchive) flush() {
	if !a.dirty || a.file == "" || a.pending != nil {
		return
	}
	data, err := json.Marshal(a.stats)
	if err != nil {
		a.storage = "unavailable"
		return
	}
	a.dirty = false
	result := make(chan bool, 1)
	a.pending = result
	go func(file string) { result <- saveHealth(file, data) }(a.file)
}

func (a *healthArchive) saved(ok bool) {
	a.pending = nil
	if ok {
		a.storage = "saved"
	} else {
		a.storage = "unavailable"
		a.dirty = true
	}
}

func (a *healthArchive) close() {
	if a.pending != nil {
		a.saved(<-a.pending)
	}
	if a.dirty {
		a.flush()
		if a.pending != nil {
			a.saved(<-a.pending)
		}
	}
}

func (a *healthArchive) roll(minute int64) {
	day := minute / 1440
	if a.stats == nil {
		a.stats = make(map[string][]thermalDay)
	}
	for key, days := range a.stats {
		n := 0
		for _, d := range days {
			if d.Day > day-historyDays && d.Day <= day {
				days[n] = d
				n++
			}
		}
		if n != len(days) {
			a.dirty = true
		}
		if n == 0 {
			delete(a.stats, key)
		} else {
			a.stats[key] = days[:n]
		}
	}
	if minute > a.minute && a.minute/1440 > day-historyDays {
		for key, m := range a.current {
			// Do not treat a brief change in load or one late sample as a minute.
			if m.N < 5 {
				continue
			}
			days := a.stats[key]
			if len(days) == 0 && len(a.stats) >= maxProfiles {
				continue
			}
			if len(days) == 0 || days[len(days)-1].Day != a.minute/1440 {
				days = append(days, thermalDay{Day: a.minute / 1440})
			}
			d := &days[len(days)-1]
			if d.N < 1440 {
				d.add(m.Sum / float64(m.N))
			}
			a.stats[key] = days
			a.dirty = true
		}
	}
	a.current = make(map[string]moments)
	a.minute = minute
	a.flush()
}

func loadBand(m Metrics, key string) string {
	n, ok := m[key]
	if !ok || n < 0 || n > 100 || math.IsNaN(n) {
		return ""
	}
	if n < 20 {
		return "low"
	}
	if n < 60 {
		return "medium"
	}
	return "high"
}

func (a *healthArchive) observe(sys *System, gpus []GPU, now time.Time) {
	select {
	case ok := <-a.pending:
		a.saved(ok)
	default:
	}
	if a.storage == "" {
		a.storage = "session"
	}
	minute := now.Unix() / 60
	if a.current == nil || minute != a.minute {
		a.roll(minute)
	}
	if !now.After(a.last) || now.Sub(a.last) > 5*time.Second {
		a.streak = nil
	}
	a.last = now
	next := make(map[string]time.Time)
	h := &HardwareHealth{Storage: a.storage, Profiles: []ThermalProfile{}}
	sys.Health = h
	check := func(kind string, index int, model, band string, v float64) {
		if !(v > 0 && v <= 200) {
			return
		}
		p := ThermalProfile{Kind: kind, Index: index, Band: band, Current: v}
		// Load-dependent readings without a matching utilization sample can't
		// safely be compared to any band or incorporated into it.
		if band == "" {
			h.Profiles = append(h.Profiles, p)
			return
		}
		digest := sha256.Sum256([]byte(kind + "\x00" + strconv.Itoa(index) + "\x00" + model + "\x00" + band))
		key := hex.EncodeToString(digest[:16])
		var summary moments
		for _, d := range a.stats[key] {
			summary.N += d.N
			summary.Sum += d.Sum
			summary.Squares += d.Squares
		}
		p.Minutes = summary.N
		if p.Minutes >= minMinutes {
			mean := summary.Sum / float64(summary.N)
			sigma := math.Sqrt(max(0, summary.Squares/float64(summary.N)-mean*mean))
			limit := mean + max(8, 3*sigma)
			p.Mean = math.Round(mean*10) / 10
			p.Threshold = math.Round(limit*10) / 10
			if v >= limit {
				start, seen := a.streak[key]
				if !seen {
					start = now
				}
				next[key] = start
				p.Elevated = now.Sub(start) >= 30*time.Second
				if p.Elevated {
					h.Attention++
				}
			}
		}
		h.Profiles = append(h.Profiles, p)
		if len(a.current) < maxProfiles {
			m := a.current[key]
			m.add(v)
			a.current[key] = m
		}
	}
	signal := func(kind string, index int) {
		h.Signals = append(h.Signals, HealthSignal{Kind: kind, Index: index})
		h.Attention++
	}
	check("cpu", 0, sys.CPU, loadBand(sys.Values, "cpu"), sys.Values["cpuTemp"])
	for _, g := range gpus {
		m := g.Values
		band := loadBand(m, "gpu")
		check("gpu", g.Index, g.Name, band, m["temp"])
		check("vram", g.Index, g.Name, band, m["memTemp"])
		check("hotspot", g.Index, g.Name, band, m["hotSpot"])
		if m["thermal"] > 0 {
			signal("thermal", g.Index)
		}
		if m["powerBrake"] > 0 {
			signal("brake", g.Index)
		}
		if m["eccUncorrected"] > 0 {
			signal("ecc", g.Index)
		}
	}
	board := ""
	if sys.Board != nil {
		board = sys.Board.Product
	}
	check("dimm", 0, board+":"+strconv.FormatFloat(sys.Total, 'f', 1, 64), "all", sys.Values["dimmTemp"])
	check("pch", 0, board, "all", sys.Values["pchTemp"])
	check("vrm", 0, board, "all", sys.Values["vrmTemp"])
	for _, d := range sys.Drives {
		check("drive", d.ID, d.Model, "all", d.Values["temp"])
		if d.Health == "Warning" || d.Health == "Unhealthy" {
			signal("storage", d.ID)
		}
		if d.Values["mediaErrors"] > 0 {
			signal("media", d.ID)
		}
		if d.Values["wear"] >= 100 {
			signal("wear", d.ID)
		}
	}
	if sys.Values["netErrors"] > 0 {
		signal("network", 0)
	}
	a.streak = next
}
