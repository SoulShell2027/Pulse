package history

import (
	"sort"
	"time"
)

// Replay deliberately returns a recorded sample, not a reconstruction from
// the chart or the current machine state. Neighbours allow gap-aware stepping.
type Replay struct {
	Time   int64  `json:"time"`
	First  int64  `json:"first"`
	Prev   int64  `json:"prev,omitempty"`
	Next   int64  `json:"next,omitempty"`
	Sample *Point `json:"sample,omitempty"`
}

func (st *Store) identity(index int) (string, float32, bool) {
	for _, g := range st.live.GPUs {
		if g.Index == index {
			return g.Name, float32(g.Values["reserved"]), true
		}
	}
	return "", 0, index == 0 && len(st.live.GPUs) == 0
}

func (st *Store) ReplayAt(at int64, index int) (Replay, bool) {
	st.mu.RLock()
	defer st.mu.RUnlock()
	name, reserved, ok := st.identity(index)
	f := st.frames
	if !ok || len(f) == 0 || at <= 0 || at < st.live.Time-Day.Milliseconds() || at > st.live.Time {
		return Replay{}, false
	}
	r := Replay{Time: st.live.Time, First: f[0].At}
	i := sort.Search(len(f), func(i int) bool { return f[i].At >= at })
	if i > 0 && (i == len(f) || at-f[i-1].At <= f[i].At-at) {
		i--
	}
	if i < len(f) && at >= f[i].At-gapMS/2 && at <= f[i].At+gapMS/2 {
		var b bucket
		b.update(&f[i], index, name, reserved)
		var h Report
		h.point(f[i].At, &b)
		r.Sample = &h.Points[0]
		if i > 0 {
			r.Prev = f[i-1].At
		}
		if i+1 < len(f) {
			r.Next = f[i+1].At
		}
	} else {
		if i < len(f) && f[i].At < at {
			i++
		}
		if i > 0 {
			r.Prev = f[i-1].At
		}
		if i < len(f) {
			r.Next = f[i].At
		}
	}
	return r, true
}

type ReviewHour struct {
	Hour       int      `json:"hour"`
	CPU        *float64 `json:"cpu,omitempty"`
	GPU        *float64 `json:"gpu,omitempty"`
	CPUAt      int64    `json:"cpuAt,omitempty"`
	GPUAt      int64    `json:"gpuAt,omitempty"`
	CPUSamples int      `json:"cpuSamples,omitempty"`
	GPUSamples int      `json:"gpuSamples,omitempty"`
}

type Period struct {
	From         int64    `json:"from"`
	To           int64    `json:"to"`
	CPU          *float64 `json:"cpu,omitempty"`
	GPU          *float64 `json:"gpu,omitempty"`
	CPUSamples   int      `json:"cpuSamples,omitempty"`
	GPUSamples   int      `json:"gpuSamples,omitempty"`
	PeakTemp     *float64 `json:"peakTemp,omitempty"`
	PeakVRAM     *float64 `json:"peakVram,omitempty"`
	ThermalShare *float64 `json:"thermalShare,omitempty"`
	LoadSec      float64  `json:"loadSec"`
	BusySec      float64  `json:"busySec"`
	ActiveSec    float64  `json:"activeSec"`
	EnergyWh     *float64 `json:"energyWh,omitempty"`
	EnergySec    float64  `json:"energySec"`
}

type ReviewDay struct {
	Date  string       `json:"date"`
	Stats Period       `json:"stats"`
	Hours []ReviewHour `json:"hours"`
}
type Review struct {
	Time   int64       `json:"time"`
	Until  string      `json:"until"`
	Days   []ReviewDay `json:"days"`
	Daily  [2]Period   `json:"daily"`
	Weekly [2]Period   `json:"weekly"`
}

type reviewBin struct {
	cpu, gpu, temp, vram, thermal Stat
	work                          workload
}

func (b *reviewBin) include(s *summary, c *summaryCard) {
	b.cpu.combine(s.Host[0], s.Start)
	if c == nil {
		return
	}
	b.gpu.combine(c.Values[loadSlot], s.Start)
	b.temp.combine(c.Values[tempSlot], s.Start)
	b.vram.combine(c.Values[vramSlot], s.Start)
	b.thermal.combine(c.Values[len(gpuKeys)+thermalSlot], s.Start)
	b.work.combine(&c.Work)
}
func ifPresent(s Stat, v float64) *float64 {
	if s.Count == 0 {
		return nil
	}
	return measured(v)
}
func (b *reviewBin) period(from, to int64) Period {
	var r Insights
	b.work.publish(&r)
	return Period{
		From: from, To: to,
		CPU: ifPresent(b.cpu, b.cpu.Avg), GPU: ifPresent(b.gpu, b.gpu.Avg),
		CPUSamples: b.cpu.Count, GPUSamples: b.gpu.Count,
		PeakTemp: ifPresent(b.temp, b.temp.Max), PeakVRAM: ifPresent(b.vram, b.vram.Max),
		ThermalShare: ifPresent(b.thermal, b.thermal.Avg*100),
		LoadSec:      r.LoadSec, BusySec: r.BusySec, ActiveSec: r.ActiveSec,
		EnergyWh: r.EnergyWh, EnergySec: r.EnergySec,
	}
}

// Use the 5-minute archive, including its open row only for daily reports.
// Compare equal calendar spans ending at the last complete 5-minute edge.
// Never fill gaps with zero. Aggregate sums/counts weight partially filled hours.
func (st *Store) Review(index int) (Review, bool) {
	st.mu.RLock()
	defer st.mu.RUnlock()
	name, _, ok := st.identity(index)
	if !ok || st.live.Time <= 0 {
		return Review{}, false
	}
	t := st.tiers[1]
	now := time.UnixMilli(st.live.Time)
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	monday := today.AddDate(0, 0, -(int(today.Weekday())+6)%7)
	edge := now.Truncate(5 * time.Minute)
	r := Review{Time: st.live.Time, Until: edge.Format("15:04"), Days: make([]ReviewDay, 14)}
	windows := [4][2]int64{
		{today.UnixMilli(), edge.UnixMilli()},
		{today.AddDate(0, 0, -1).UnixMilli(), edge.AddDate(0, 0, -1).UnixMilli()},
		{monday.UnixMilli(), edge.UnixMilli()},
		{monday.AddDate(0, 0, -7).UnixMilli(), edge.AddDate(0, 0, -7).UnixMilli()},
	}
	var comp [4]reviewBin
	starts := [15]int64{}
	for j := range starts {
		starts[j] = today.AddDate(0, 0, j-13).UnixMilli()
	}
	i := sort.Search(len(t.records), func(i int) bool { return t.records[i].Start >= starts[0] })
	for j := range r.Days {
		d := &r.Days[j]
		d.Date = time.UnixMilli(starts[j]).Format("2006-01-02")
		d.Hours = []ReviewHour{}
		var day reviewBin
		var hours [24]reviewBin
		for ; i < len(t.records) && t.records[i].Start < starts[j+1]; i++ {
			s := t.records[i]
			c := s.card(index, name)
			day.include(s, c)
			hours[time.UnixMilli(s.Start).Hour()].include(s, c)
			for w, x := range windows {
				if s.Start >= x[0] && s.Start+t.step <= x[1] {
					comp[w].include(s, c)
				}
			}
		}
		d.Stats = day.period(starts[j], min(starts[j+1], r.Time))
		for h, b := range hours {
			if b.cpu.Count+b.gpu.Count == 0 {
				continue
			}
			d.Hours = append(d.Hours, ReviewHour{
				Hour: h, CPU: ifPresent(b.cpu, b.cpu.Avg), GPU: ifPresent(b.gpu, b.gpu.Avg),
				CPUAt: b.cpu.PeakAt, GPUAt: b.gpu.PeakAt, CPUSamples: b.cpu.Count, GPUSamples: b.gpu.Count,
			})
		}
	}
	for i, p := range []*Period{&r.Daily[0], &r.Daily[1], &r.Weekly[0], &r.Weekly[1]} {
		*p = comp[i].period(windows[i][0], windows[i][1])
	}
	return r, true
}
