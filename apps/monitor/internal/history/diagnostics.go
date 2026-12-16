package history

import (
	"math"
	"slices"
	"sort"
	"time"
)

// Profiles describe two consecutive seven-day intervals of closed 5-minute
// buckets. Events use exact, replayable observations from the last 24 hours.
type Diagnostics struct {
	Time     int64               `json:"time"`
	From     int64               `json:"from"`
	Split    int64               `json:"split"`
	Until    int64               `json:"until"`
	Profiles []DiagnosticProfile `json:"profiles"`
	Events   []DiagnosticEvent   `json:"events"`
	Parts    []PartTrend         `json:"parts"`
}

type DiagnosticProfile struct {
	Kind     string     `json:"kind"`
	Metric   string     `json:"metric"`
	Unit     string     `json:"unit"`
	Now      float64    `json:"now"`
	Previous *float64   `json:"previous,omitempty"`
	Low      *float64   `json:"low,omitempty"`
	High     *float64   `json:"high,omitempty"`
	N        int        `json:"n"`
	PriorN   int        `json:"priorN"`
	At       int64      `json:"at"`
	Watts    *float64   `json:"watts,omitempty"`
	Warning  bool       `json:"warning"`
	Trend    []*float64 `json:"trend"`
}

type DiagnosticEvent struct {
	Kind   string             `json:"kind"`
	Start  int64              `json:"start"`
	End    int64              `json:"end"`
	Active bool               `json:"active"`
	Values map[string]float64 `json:"values"`
}

var (
	cpuSlot      = slices.Index(hostKeys[:], "cpu")
	ramSlot      = slices.Index(hostKeys[:], "ram")
	cpuTempSlot  = slices.Index(hostExtra[:], "cpuTemp")
	cpuPowerSlot = slices.Index(hostExtra[:], "cpuPower")
	latencySlot  = slices.Index(hostExtra[:], "latency")
	queueSlot    = slices.Index(hostExtra[:], "queue")
	clockSlot    = slices.Index(gpuKeys[:], "clock")
	fanSlot      = slices.Index(gpuKeys[:], "fan")
	fanRPMSlot   = slices.Index(gpuExtra[:], "fanRPM")
)

func (st *Store) Diagnostics(index int) (Diagnostics, bool) {
	st.mu.RLock()
	defer st.mu.RUnlock()
	name, reserved, ok := st.identity(index)
	if !ok || st.live.Time <= 0 {
		return Diagnostics{}, false
	}
	unified := st.live.System.UnifiedMemory
	if len(st.live.GPUs) == 0 {
		// Host-only data has no adapter, even when an old archive has a card 0.
		index = -1
	}
	for _, g := range st.live.GPUs {
		if g.Index == index {
			unified = unified || g.Unified
		}
	}
	tier := st.tiers[1]
	until := st.live.Time - st.live.Time%tier.step
	d := Diagnostics{
		Time: st.live.Time, From: until - 14*Day.Milliseconds(), Split: until - 7*Day.Milliseconds(), Until: until,
		Profiles: []DiagnosticProfile{}, Events: []DiagnosticEvent{}, Parts: st.partTrendsLocked(),
	}
	first := sort.Search(len(tier.records), func(i int) bool { return tier.records[i].Start >= d.From })
	var history diagnosticHistory
	for _, s := range tier.records[first:] {
		if s.Start+tier.step > d.Until {
			break
		}
		history.observe(s, s.card(index, name), s.Start >= d.Split, d.Until)
	}
	history.publish(&d, st.live.System.Total)
	d.detect(st.frames, index, name, reserved, unified)
	sort.SliceStable(d.Events, func(i, j int) bool { return d.Events[i].End > d.Events[j].End })
	return d, true
}

// At the nominal 2-second cadence, 120 samples cover 80% of a 5-minute
// bucket. Do not turn a partial row, a missing slot or a gap into a zero.
const minProfileSamples = 120
const minComparisonRows = 12

type observation struct {
	at    int64
	value float64
	count uint32
	day   int
}

func sampleMean(a aggregate) float64 {
	if a.Count < minProfileSamples {
		return -1
	}
	v := a.Sum / float64(a.Count)
	if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 {
		return -1
	}
	return v
}

// Store only counts and sums except where percentiles require sorting.
type trend struct {
	n               int
	start, end      int64
	weighted, count float64
}

func (t *trend) add(row observation) {
	if t.n == 0 {
		t.start = row.at
	}
	t.n++
	t.end = row.at
	t.weighted += row.value * float64(row.count)
	t.count += float64(row.count)
}
func (t trend) mean() float64 { return t.weighted / t.count }

type comparison struct {
	current, prior trend
	days           [14]struct{ sum, weight float64 }
}

func (c *comparison) add(row observation, recent bool) {
	if row.value < 0 {
		return
	}
	day := &c.days[row.day]
	day.sum += row.value * float64(row.count)
	day.weight += float64(row.count)
	if recent {
		c.current.add(row)
	} else {
		c.prior.add(row)
	}
}

type temperatureProfile struct {
	comparison
	means []float64
}

func (p *temperatureProfile) add(row observation, recent bool) {
	p.comparison.add(row, recent)
	if recent {
		p.means = append(p.means, row.value)
	}
}
func (p *temperatureProfile) publish(d *Diagnostics, key string) {
	if p.current.n == 0 {
		return
	}
	p.comparison.publish(d, key, key, "°C", nil)
	if n := len(p.means); n >= minComparisonRows {
		slices.Sort(p.means)
		entry := &d.Profiles[len(d.Profiles)-1]
		entry.Low = measured(p.means[n/10])
		entry.High = measured(p.means[n-1-n/10])
	}
}

// Compare similar GPU/CPU power buckets, never disjoint classes of workload.
// Power and temperature are independent 5-minute means, not synchronous pairs.
type powerBands map[int]*comparison

func (bands *powerBands) add(watts float64, row observation, recent bool) {
	if watts <= 0 || row.value < 0 {
		return
	}
	if *bands == nil {
		*bands = make(powerBands)
	}
	band := int(watts / 10)
	if (*bands)[band] == nil {
		(*bands)[band] = &comparison{}
	}
	(*bands)[band].add(row, recent)
}

func (bands powerBands) selectBand() (*comparison, *float64) {
	var best *comparison
	var chosen, n, paired int
	for band, data := range bands {
		size := data.current.n
		if size == 0 {
			continue
		}
		overlap := min(size, data.prior.n)
		if overlap < minComparisonRows {
			overlap = 0
		}
		if best == nil || overlap > paired || (overlap == paired && (size > n || (size == n && band < chosen))) {
			best, chosen, n, paired = data, band, size, overlap
		}
	}
	if best == nil {
		return nil, nil
	}
	return best, measured(float64(chosen*10 + 5))
}

type diagnosticHistory struct {
	cpuTemp, gpuTemp                           temperatureProfile
	cpuIdle, gpuIdle, clock, rpm, fan          comparison
	cpuCooling, gpuCooling, rpmBands, fanBands powerBands
	ram                                        [4]trend
}

func (h *diagnosticHistory) observe(s *summary, c *summaryCard, recent bool, until int64) {
	day := int((s.Start - (until - 14*Day.Milliseconds())) / Day.Milliseconds())
	point := func(a aggregate) observation { return observation{s.Start, sampleMean(a), a.Count, day} }
	cpu := sampleMean(s.Host[cpuSlot])
	cpuPower := point(s.Host[len(hostKeys)+cpuPowerSlot])
	cpuTemp := point(s.Host[len(hostKeys)+cpuTempSlot])
	if cpuTemp.value > 0 && cpuTemp.value <= 200 {
		h.cpuTemp.add(cpuTemp, recent)
		h.cpuCooling.add(cpuPower.value, cpuTemp, recent)
	}
	if cpu >= 0 && cpu < 10 {
		h.cpuIdle.add(cpuPower, recent)
	}
	if s.Start >= until-(2*time.Hour).Milliseconds() {
		slot := (s.Start - (until - (2 * time.Hour).Milliseconds())) / (30 * time.Minute).Milliseconds()
		if ram := point(s.Host[ramSlot]); ram.value >= 0 {
			h.ram[slot].add(ram)
		}
	}
	if c == nil {
		return
	}
	gpu := sampleMean(c.Values[loadSlot])
	power := point(c.Values[powerSlot])
	temp := point(c.Values[tempSlot])
	if temp.value > 0 && temp.value <= 200 {
		h.gpuTemp.add(temp, recent)
		h.gpuCooling.add(power.value, temp, recent)
	}
	if gpu >= 0 && gpu < 10 {
		h.gpuIdle.add(power, recent)
	}
	if gpu >= 85 && gpu <= 100 {
		h.clock.add(point(c.Values[clockSlot]), recent)
	}
	rpm := point(c.Values[len(gpuKeys)+fanRPMSlot])
	h.rpm.add(rpm, recent)
	h.rpmBands.add(power.value, rpm, recent)
	fan := point(c.Values[fanSlot])
	if fan.value <= 100 {
		h.fan.add(fan, recent)
		h.fanBands.add(power.value, fan, recent)
	}
}

// N and PriorN are counts of usable 5-minute buckets. Weight means by
// individual readings; the temperature envelope is P10–P90 of bucket means.
func (c *comparison) publish(d *Diagnostics, kind, metric, unit string, watts *float64) {
	if c == nil || c.current.n == 0 {
		return
	}
	p := DiagnosticProfile{
		Kind: kind, Metric: metric, Unit: unit, Watts: watts,
		N: c.current.n, PriorN: c.prior.n, Now: rounded(c.current.mean()),
		At: c.current.end,
	}
	p.Trend = make([]*float64, len(c.days))
	for i, b := range c.days {
		if b.weight > 0 {
			p.Trend[i] = measured(b.sum / b.weight)
		}
	}
	if min(p.N, p.PriorN) >= minComparisonRows {
		p.Previous = measured(c.prior.mean())
		prev := *p.Previous
		// Require at least a day of span on both sides before raising a
		// week-over-week warning, even when there are enough bins to compare.
		if p.At-c.current.start >= Day.Milliseconds() && c.prior.end-c.prior.start >= Day.Milliseconds() {
			switch kind {
			case "cpuCooling", "gpuCooling":
				p.Warning = p.Now-prev >= 5
			case "clock":
				p.Warning = prev > 0 && p.Now <= prev*0.9
			case "cpuIdle", "gpuIdle":
				p.Warning = p.Now-prev >= max(3, prev*0.25)
			case "fanRPM", "fan":
				p.Warning = watts != nil && prev > 0 && p.Now <= prev*0.7
			}
		}
	}
	d.Profiles = append(d.Profiles, p)
}

func (h *diagnosticHistory) publish(d *Diagnostics, total float64) {
	h.cpuTemp.publish(d, "cpuTemp")
	h.gpuTemp.publish(d, "temp")
	h.cpuIdle.publish(d, "cpuIdle", "cpuPower", "W", nil)
	h.gpuIdle.publish(d, "gpuIdle", "power", "W", nil)
	c, w := h.cpuCooling.selectBand()
	c.publish(d, "cpuCooling", "cpuTemp", "°C", w)
	c, w = h.gpuCooling.selectBand()
	c.publish(d, "gpuCooling", "temp", "°C", w)
	h.clock.publish(d, "clock", "clock", "MHz", nil)
	// Never convert driver duty percentages to RPM. When power is absent,
	// show an unconditioned average without drawing a fan-health conclusion.
	kind, unit, all, bands := "fanRPM", "RPM", &h.rpm, h.rpmBands
	if all.current.n == 0 {
		kind, unit, all, bands = "fan", "%", &h.fan, h.fanBands
	}
	c, w = bands.selectBand()
	if c == nil || c.current.n < minComparisonRows {
		c, w = all, nil
	}
	c.publish(d, kind, kind, unit, w)
	h.memory(d, total)
}

// Require an unbroken two-hour window. One abrupt allocation or a large
// cache alone is not enough to call out sustained memory growth.
func (h *diagnosticHistory) memory(d *Diagnostics, total float64) {
	var means [4]float64
	for i := range means {
		if h.ram[i].n != 6 {
			return
		}
		means[i] = h.ram[i].mean()
	}
	growth := means[3] - means[0]
	rising := growth >= max(1, 0.05*total)
	for i := 1; i < 4; i++ {
		rising = rising && means[i]-means[i-1] >= growth/10
	}
	p := DiagnosticProfile{Kind: "ram", Metric: "ram", Unit: "GiB", Now: rounded(means[3]), Previous: measured(means[0]),
		N: 6, PriorN: 6, At: h.ram[3].end, Warning: rising}
	for _, mean := range means {
		p.Trend = append(p.Trend, measured(mean))
	}
	d.Profiles = append(d.Profiles, p)
	if rising {
		d.Events = append(d.Events, DiagnosticEvent{Kind: "memory", Start: h.ram[0].start, End: d.Until, Active: true,
			Values: map[string]float64{"ram": p.Now, "ramStart": *p.Previous}})
	}
}

// Only emit a run when all of its consecutive raw samples satisfy the
// predicate. Save the first observation for direct verification in replay.
type evidenceRun struct {
	kind       string
	minimum    int64
	start, end int64
	first      [3]float64
	events     []DiagnosticEvent
}

func (r *evidenceRun) finish(active bool) {
	if r.start == 0 {
		return
	}
	if r.end-r.start >= r.minimum {
		a, b, c := r.first[0], r.first[1], r.first[2]
		values := map[string]float64{}
		switch r.kind {
		case "resident":
			values["gpu"], values["freePct"] = a, b
			if c >= 0 {
				values["vram"] = c
			}
		case "cpuWait":
			values["cpu"], values["gpu"] = a, b
		case "thermal":
			values["thermal"] = 1
			if a >= 0 {
				values["temp"] = a
			}
			if b >= 0 {
				values["clock"] = b
			}
		case "storage":
			values["latency"], values["queue"] = a, b
		}
		if len(r.events) == 3 {
			r.events = r.events[1:]
		}
		r.events = append(r.events, DiagnosticEvent{r.kind, r.start, r.end, active, values})
	}
	r.start = 0
}

func (r *evidenceRun) observe(at int64, on bool, a, b, c float64) {
	if !on || at <= r.end || at-r.end > gapMS {
		r.finish(false)
	}
	if !on {
		return
	}
	if r.start == 0 {
		r.start = at
		r.first = [3]float64{rounded(a), rounded(b), rounded(c)}
	}
	r.end = at
}

func (d *Diagnostics) detect(frames []frame, index int, name string, reserved float32, unified bool) {
	resident := evidenceRun{kind: "resident", minimum: 120000}
	wait := evidenceRun{kind: "cpuWait", minimum: 60000}
	thermal := evidenceRun{kind: "thermal", minimum: 10000}
	storage := evidenceRun{kind: "storage", minimum: 30000}
	for i := range frames {
		f := &frames[i]
		if f.At < d.Time-Day.Milliseconds() || f.At > d.Time {
			continue
		}
		latency, queue := -1., -1.
		if len(f.Extra) > max(latencySlot, queueSlot) {
			latency, queue = float64(f.Extra[latencySlot]), float64(f.Extra[queueSlot])
		}
		storage.observe(f.At, latency >= 20 && queue >= 1, latency, queue, 0)
		cpu := float64(f.Host[cpuSlot])
		gpu, free, vram, temp, clock := -1., -1., -1., -1., -1.
		limited := false
		for j := range f.Cards {
			card := &f.Cards[j]
			if card.Index != index || card.Name != name {
				continue
			}
			gpu = float64(card.Values[loadSlot])
			temp = float64(card.Values[tempSlot])
			clock = float64(card.Values[clockSlot])
			limited = len(card.Extra) > thermalSlot && card.Extra[thermalSlot] == 1
			if !unified && card.FreePct != nil {
				free = float64(*card.FreePct)
				vram = float64(card.base(vramSlot, reserved))
			}
			break
		}
		resident.observe(f.At, gpu >= 0 && gpu < 10 && free >= 0 && free <= 50, gpu, free, vram)
		wait.observe(f.At, cpu >= 85 && cpu <= 100 && gpu >= 0 && gpu < 15, cpu, gpu, 0)
		thermal.observe(f.At, limited, temp, clock, 0)
	}
	for _, run := range []*evidenceRun{&resident, &wait, &thermal, &storage} {
		run.finish(run.end == d.Time)
		d.Events = append(d.Events, run.events...)
	}
}
