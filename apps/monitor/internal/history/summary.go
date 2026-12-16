package history

import (
	"time"

	"pulse.local/monitor/internal/telemetry"
)

// Host and card slots are independent in the archive, just as in the raw
// log. New metrics are appended only; older short arrays omit those slots.
// Store the original peak as a millisecond offset from the bucket start.
type aggregate struct {
	Sum   float64 `json:"s,omitempty"`
	Min   float32 `json:"l,omitempty"`
	Max   float32 `json:"h,omitempty"`
	Peak  uint32  `json:"p,omitempty"`
	Count uint32  `json:"n,omitempty"`
}

func (a *aggregate) add(x float32, offset uint32) {
	if x < 0 {
		return
	}
	if a.Count == 0 || x < a.Min {
		a.Min = x
	}
	if a.Count == 0 || x > a.Max {
		a.Max, a.Peak = x, offset
	}
	a.Sum += float64(x)
	a.Count++
}

func (s *Stat) combine(a aggregate, start int64) {
	if a.Count == 0 {
		return
	}
	if s.Count == 0 || s.Min > float64(a.Min) {
		s.Min = float64(a.Min)
	}
	if s.Count == 0 || s.Max < float64(a.Max) {
		s.Max, s.PeakAt = float64(a.Max), start+int64(a.Peak)
	}
	n := s.Count + int(a.Count)
	s.Avg = (s.Avg*float64(s.Count) + a.Sum) / float64(n)
	s.Count = n
}

type summary struct {
	Start int64                                     `json:"t"`
	Last  int64                                     `json:"u"`
	Host  [len(hostKeys) + len(hostExtra)]aggregate `json:"s"`
	Cards []summaryCard                             `json:"g,omitempty"`
	Parts map[string]partPeriod                     `json:"p,omitempty"`
}

type summaryCard struct {
	Index  int                                     `json:"i"`
	Name   string                                  `json:"name"`
	Values [len(gpuKeys) + len(gpuExtra)]aggregate `json:"v"`
	Work   workload                                `json:"w"`
}

func (s *summary) card(index int, name string) *summaryCard {
	for j := range s.Cards {
		if c := &s.Cards[j]; c.Index == index && c.Name == name {
			return c
		}
	}
	return nil
}

// Reserve adjustment applies only to the legacy v1.0 sample layout. Use
// the same adapter identity and correction as the raw 24-hour view.
func (d *device) base(k int, reserved float32) float32 {
	x := d.Values[k]
	if !d.ExcludesReserved && gpuKeys[k] == "vram" && x >= 0 && reserved > 0 {
		return max(0, x-reserved)
	}
	return x
}

func (s *summary) sample(f *frame, cards []telemetry.GPU) {
	s.Last = f.At
	delta := uint32(f.At - s.Start)
	for k, v := range f.Host {
		s.Host[k].add(v, delta)
	}
	for k, v := range f.Extra[:min(len(f.Extra), len(hostExtra))] {
		s.Host[len(hostKeys)+k].add(v, delta)
	}
	for j := range f.Cards {
		d := &f.Cards[j]
		c := s.card(d.Index, d.Name)
		if c == nil {
			s.Cards = append(s.Cards, summaryCard{Index: d.Index, Name: d.Name})
			c = &s.Cards[len(s.Cards)-1]
		}
		var reserved float32
		if !d.ExcludesReserved {
			for _, g := range cards {
				if g.Index == d.Index && g.Name == d.Name {
					reserved = float32(g.Values["reserved"])
					break
				}
			}
		}
		for k := range d.Values {
			c.Values[k].add(d.base(k, reserved), delta)
		}
		for k, v := range d.Extra[:min(len(d.Extra), len(gpuExtra))] {
			c.Values[len(gpuKeys)+k].add(v, delta)
		}
	}
}

func (s *summary) integrate(prev, f *frame, step int64) {
	if prev == nil || f.At-prev.At > gapMS {
		return
	}
	start, end := max(prev.At, s.Start), min(f.At, s.Start+step)
	if start >= end {
		return
	}
	for j := range s.Cards {
		c := &s.Cards[j]
		i := interval{read(prev, c.Index, c.Name), read(f, c.Index, c.Name)}
		c.Work.observe(i, start, end)
	}
}

func (b *bucket) combine(s *summary, c *summaryCard) {
	for j, a := range s.Host {
		k := j
		if k >= len(hostKeys) {
			k += len(gpuKeys)
		}
		b[k].combine(a, s.Start)
	}
	if c != nil {
		for j, a := range c.Values {
			k := j + len(hostKeys)
			if j >= len(gpuKeys) {
				k += len(hostExtra)
			}
			b[k].combine(a, s.Start)
		}
	}
}

type tier struct {
	step, keep int64
	suffix     string
	// The final row is the only unsealed row. It is reconstructed from
	// the raw log after a restart. saved counts rows already on disk.
	records []*summary
	saved   int
	open    bool
}

func newTier(step time.Duration, days int, tag string) *tier {
	return &tier{step: step.Milliseconds(), keep: int64(days) * Day.Milliseconds(), suffix: ".pulse-" + tag + "-v1.jsonl"}
}

func (t *tier) appendSample(prev, f *frame, cards []telemetry.GPU) {
	start := f.At - f.At%t.step
	var last *summary
	if n := len(t.records); n > 0 {
		last = t.records[n-1]
		// On restart, replay raw frames only beyond the last sealed row.
		if start < last.Start || (start == last.Start && !t.open) {
			return
		}
	}
	if !t.open || last.Start != start {
		if t.open {
			// Allocate a boundary-crossing pair once, split at the UTC edge.
			last.integrate(prev, f, t.step)
		}
		last = &summary{Start: start}
		t.records = append(t.records, last)
		t.open = true
	}
	last.sample(f, cards)
	if t.step == partStep {
		last.includeParts(f)
	}
	last.integrate(prev, f, t.step)
}

// The same raw frame feeds all tiers. Replaying retained frames at the
// first sample also upgrades an existing 4.x installation without waiting
// for tomorrow's first full day of summaries.
func (t *tier) update(raw []frame, f *frame, cards []telemetry.GPU) {
	replay := !t.open
	if len(raw) > 0 && raw[len(raw)-1].At >= f.At {
		// The wall clock moved backwards. Rebuild only the affected tail.
		start := f.At - f.At%t.step
		for len(t.records) > 0 && t.records[len(t.records)-1].Start >= start {
			t.records = t.records[:len(t.records)-1]
		}
		t.saved = min(t.saved, len(t.records))
		replay, t.open = true, false
	}
	var prev *frame
	if replay {
		for i := range raw {
			if raw[i].At >= f.At {
				break
			}
			t.appendSample(prev, &raw[i], cards)
			prev = &raw[i]
		}
	} else if len(raw) != 0 {
		prev = &raw[len(raw)-1]
	}
	t.appendSample(prev, f, cards)
	for len(t.records) > 0 && t.records[0].Start < f.At-t.keep {
		t.records[0] = nil
		t.records = t.records[1:]
		t.saved = max(0, t.saved-1)
	}
}

// Event thresholds, task estimates and host-local hourly bins depend on
// individual samples. Keep them explicitly scoped to the raw 24-hour window.
// All elapsed times and energy totals below use the full selected horizon.
func (t *tier) report(raw []frame, end int64, seconds, index int, name string) Report {
	start := end - int64(seconds)*1000
	h := Report{Start: start, SourceStep: t.step, Step: t.step, Points: make([]Point, 0, 182), Stats: map[string]Stat{},
		Insights: analyze(raw, end-Day.Milliseconds(), end, index, name, true)}
	for _, s := range t.records {
		if s.Start >= start {
			for _, ms := range []int64{30000, 60000, 120000, 300000, 600000, 1200000, 1800000, 3600000, 7200000, 14400000, 28800000, 43200000, 86400000, 172800000, 259200000} {
				if ms >= t.step && end-s.Start <= ms*180 {
					h.Step = ms
					break
				}
			}
			break
		}
	}
	var total, bin bucket
	var work workload
	var at int64
	for _, s := range t.records {
		// Do not silently include observations outside the selected range
		// when its leading edge cuts through an already sealed summary.
		if s.Start < start || s.Last > end {
			continue
		}
		if at != 0 && at/h.Step != s.Start/h.Step {
			h.point(at, &bin)
			bin = bucket{}
		}
		c := s.card(index, name)
		if c != nil {
			work.combine(&c.Work)
		}
		bin.combine(s, c)
		total.combine(s, c)
		at = s.Last
	}
	if at != 0 {
		h.point(at, &bin)
	}
	h.totals(&total)
	work.publish(&h.Insights)
	return h
}
