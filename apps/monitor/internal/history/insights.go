package history

import (
	"slices"
	"sort"
	"time"
)

// Two-second sampling, with the same 2.3× discontinuity rule as the chart.
const gapMS = 4600

type Hour struct {
	T     int64   `json:"t"`
	Label string  `json:"label"`
	Date  string  `json:"date"`
	Wh    float64 `json:"wh"`
	Sec   float64 `json:"sec"`
}

type Event struct {
	Kind   string  `json:"kind"`
	Start  int64   `json:"start"`
	End    int64   `json:"end"`
	Value  float64 `json:"value"`
	Active bool    `json:"active"`
}

// Energy is an estimate from board power, never whole-system consumption.
// Nil distinguishes missing coverage from a measured zero.
type Insights struct {
	EnergyWh      *float64 `json:"energyWh,omitempty"`
	EnergySec     float64  `json:"energySec"`
	ClassifiedWh  *float64 `json:"classifiedWh,omitempty"`
	IdleWh        *float64 `json:"idleWh,omitempty"`
	IdleEnergySec float64  `json:"idleEnergySec"`
	IdleSec       float64  `json:"idleSec"`
	BusySec       float64  `json:"busySec"`
	LoadSec       float64  `json:"loadSec"`
	TodayWh       *float64 `json:"todayWh,omitempty"`
	TodaySec      float64  `json:"todaySec"`
	Hours         []Hour   `json:"hours"`
	Events        []Event  `json:"events"`
}

// Measure limits a task window to one day and never attributes a different
// adapter's power (or an earlier adapter with the same index) to that task.
func (st *Store) Measure(from, to int64, index int) (Insights, bool) {
	if from <= 0 || to <= from || to-from > Day.Milliseconds() {
		return Insights{}, false
	}
	st.mu.RLock()
	defer st.mu.RUnlock()
	for _, card := range st.live.GPUs {
		if card.Index == index {
			return analyze(st.frames, from, to, index, card.Name, false), true
		}
	}
	return Insights{}, false
}

var (
	loadSlot    = slices.Index(gpuKeys[:], "gpu")
	powerSlot   = slices.Index(gpuKeys[:], "power")
	tempSlot    = slices.Index(gpuKeys[:], "temp")
	capSlot     = slices.Index(gpuExtra[:], "powerCap")
	thermalSlot = slices.Index(gpuExtra[:], "thermal")
)

type reading struct {
	at                      int64
	watts, load, temp, free float64
	capped, thermal         bool
}

func read(f *frame, index int, name string) reading {
	s := reading{at: f.At, watts: -1, load: -1, temp: -1, free: -1}
	for i := range f.Cards {
		d := &f.Cards[i]
		if d.Index != index || d.Name != name {
			continue
		}
		s.watts = float64(d.Values[powerSlot])
		s.load = float64(d.Values[loadSlot])
		s.temp = float64(d.Values[tempSlot])
		if d.FreePct != nil {
			s.free = float64(*d.FreePct)
		}
		s.capped = len(d.Extra) > capSlot && d.Extra[capSlot] == 1
		s.thermal = len(d.Extra) > thermalSlot && d.Extra[thermalSlot] == 1
		break
	}
	return s
}

// An interval is valid only when *both* bounding measurements are present.
// Linear interpolation clips the trapezoid exactly at a range/hour boundary.
type interval struct{ a, b reading }

func (i interval) wh(start, end int64) float64 {
	mean := (float64(start-i.a.at) + float64(end-i.a.at)) / (2 * float64(i.b.at-i.a.at))
	return (i.a.watts + (i.b.watts-i.a.watts)*mean) * float64(end-start) / 3600000
}

// Return the part of [start,end] for which the interpolated GPU load is below
// threshold. The same boundaries are used to calculate idle time and energy.
func (i interval) below(start, end int64, threshold float64) (int64, int64) {
	a, b := i.a.load, i.b.load
	if a < threshold && b < threshold {
		return start, end
	}
	if a >= threshold && b >= threshold {
		return start, start
	}
	at := i.a.at + int64((threshold-a)/(b-a)*float64(i.b.at-i.a.at)+0.5)
	at = max(start, min(at, end))
	if a < threshold {
		return start, at
	}
	return at, end
}

func (r *Insights) addPower(i interval, start, end int64) {
	for start < end {
		if len(r.Hours) == 0 || r.Hours[len(r.Hours)-1].T+3600000 <= start {
			// Subtract the elapsed part of the local hour so a clock change
			// repeating a wall-clock hour still produces two distinct bins.
			t := time.UnixMilli(start)
			hour := start - int64(t.Minute()*60000+t.Second()*1000+t.Nanosecond()/1e6)
			r.Hours = append(r.Hours, Hour{T: hour, Label: time.UnixMilli(hour).Format("15:04"), Date: time.UnixMilli(hour).Format("01-02")})
		}
		bin := &r.Hours[len(r.Hours)-1]
		stop := min(end, bin.T+3600000)
		bin.Wh += i.wh(start, stop)
		bin.Sec += float64(stop-start) / 1000
		start = stop
	}
}

func measured(wh float64) *float64 { v := rounded(wh); return &v }

func analyze(frames []frame, from, to int64, index int, name string, includeToday bool) Insights {
	r := Insights{Hours: []Hour{}, Events: []Event{}}
	if len(frames) == 0 {
		return r
	}
	begin, midnight := from, to
	if includeToday {
		end := time.UnixMilli(to)
		midnight = time.Date(end.Year(), end.Month(), end.Day(), 0, 0, 0, 0, end.Location()).UnixMilli()
		begin = min(begin, midnight)
	}
	// Include the closest preceding point so clipping is exact when the
	// selected window or local midnight starts between two samples.
	first := max(0, sort.Search(len(frames), func(i int) bool { return frames[i].At >= begin })-1)
	var prev reading
	var todayWh, idleWh, classifiedWh float64
	var joint bool
	var events episodes
	for j := first; j < len(frames); j++ {
		now := read(&frames[j], index, name)
		if j > first && now.at-prev.at > gapMS {
			events.flush(&r, false)
			start, end := max(from, prev.at), min(to, now.at)
			if start < end {
				r.event(Event{Kind: "gap", Start: start, End: end, Value: float64(end-start) / 1000})
			}
		} else if j > first && now.at > prev.at {
			i := interval{prev, now}
			start, end := max(from, prev.at), min(to, now.at)
			power := prev.watts >= 0 && now.watts >= 0
			if power && end > midnight {
				dayStart := max(prev.at, midnight)
				todayWh += i.wh(dayStart, end)
				r.TodaySec += float64(end-dayStart) / 1000
			}
			if start < end {
				if power {
					r.addPower(i, start, end)
				}
				if prev.load >= 0 && now.load >= 0 {
					a, b := i.below(start, end, 10)
					c, d := i.below(start, end, 90)
					r.LoadSec += float64(end-start) / 1000
					r.IdleSec += float64(b-a) / 1000
					r.BusySec += float64(end-start-(d-c)) / 1000
					if power {
						joint = true
						classifiedWh += i.wh(start, end)
						idleWh += i.wh(a, b)
						r.IdleEnergySec += float64(b-a) / 1000
					}
				}
			}
		}
		if now.at > to {
			break
		}
		if now.at >= from {
			events.observe(&r, now)
		}
		prev = now
	}
	events.flush(&r, prev.at == to)
	slices.Reverse(r.Events)
	var wh float64
	for n := range r.Hours {
		h := &r.Hours[n]
		wh += h.Wh
		r.EnergySec += h.Sec
		h.Wh, h.Sec = rounded(h.Wh), rounded(h.Sec)
	}
	if r.EnergySec > 0 {
		r.EnergyWh = measured(wh)
	}
	if r.TodaySec > 0 {
		r.TodayWh = measured(todayWh)
	}
	if joint {
		r.IdleWh = measured(idleWh)
		r.ClassifiedWh = measured(classifiedWh)
	}
	r.EnergySec, r.TodaySec = rounded(r.EnergySec), rounded(r.TodaySec)
	r.LoadSec, r.BusySec, r.IdleSec = rounded(r.LoadSec), rounded(r.BusySec), rounded(r.IdleSec)
	r.IdleEnergySec = rounded(r.IdleEnergySec)
	return r
}

// Limit response and working memory even if a flag toggles every other sample.
func (r *Insights) event(e Event) {
	if len(r.Events) == 50 {
		r.Events = r.Events[1:]
	}
	e.Value = rounded(e.Value)
	r.Events = append(r.Events, e)
}

type episodes struct{ hot, low, thermal, cap Event }

func (e *Event) finish(r *Insights, active bool) {
	if e.Kind == "" {
		return
	}
	d := e.End - e.Start
	if !(e.Kind == "hot" && d < 30000 || e.Kind == "lowVram" && d < 10000) {
		e.Active = active
		r.event(*e)
	}
	*e = Event{}
}

func (e *Event) track(r *Insights, kind string, at int64, on bool, value float64) {
	if !on {
		e.finish(r, false)
		return
	}
	if e.Kind == "" {
		*e = Event{Kind: kind, Start: at, Value: value}
	}
	e.End = at
	if kind == "lowVram" {
		e.Value = min(e.Value, value)
	} else {
		e.Value = max(e.Value, value)
	}
}

func (e *episodes) observe(r *Insights, s reading) {
	e.hot.track(r, "hot", s.at, s.temp >= 85, s.temp)
	e.low.track(r, "lowVram", s.at, s.free >= 0 && s.free <= 5, s.free)
	e.thermal.track(r, "thermal", s.at, s.thermal, 1)
	e.cap.track(r, "powerCap", s.at, s.capped, 1)
}

func (e *episodes) flush(r *Insights, active bool) {
	e.hot.finish(r, active)
	e.low.finish(r, active)
	e.thermal.finish(r, active)
	e.cap.finish(r, active)
}
