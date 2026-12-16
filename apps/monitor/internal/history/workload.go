package history

// Accumulate intervals while both raw endpoints are available. Summary files
// keep these integrals rather than inferring durations from average readings.
// Times are integer milliseconds until the final API conversion to seconds.
type workload struct {
	Wh         float64  `json:"w,omitempty"`
	Energy     int64    `json:"p,omitempty"`
	Classified float64  `json:"cw,omitempty"`
	Joint      bool     `json:"j,omitempty"`
	IdleWh     float64  `json:"iw,omitempty"`
	IdlePower  int64    `json:"ip,omitempty"`
	Load       int64    `json:"l,omitempty"`
	Idle       int64    `json:"i,omitempty"`
	Busy       int64    `json:"b,omitempty"`
	Compute    int64    `json:"c,omitempty"`
	Computing  int64    `json:"a,omitempty"`
	FreeLoad   int64    `json:"f,omitempty"`
	Resident   int64    `json:"r,omitempty"`
	Runs       busyRuns `json:"h,omitzero"`
}

// Only the first and last runs in each summary can cross a bucket boundary.
// Retaining those, plus the interior maximum, gives an exact longest run
// without keeping a list of every threshold crossing.
type busyRuns struct {
	FirstStart int64 `json:"a"`
	FirstEnd   int64 `json:"b"`
	LastStart  int64 `json:"c"`
	LastEnd    int64 `json:"d"`
	Longest    int64 `json:"m"`
}

func (r *busyRuns) add(start, end int64) {
	if end <= start {
		return
	}
	if r.Longest == 0 {
		r.FirstStart, r.FirstEnd, r.LastStart = start, end, start
	} else if start != r.LastEnd {
		r.LastStart = start
	} else if r.FirstEnd == start {
		r.FirstEnd = end
	}
	r.LastEnd = end
	r.Longest = max(r.Longest, end-r.LastStart)
}

func (r *busyRuns) combine(other busyRuns) {
	r.add(other.FirstStart, other.FirstEnd)
	if other.FirstEnd != other.LastEnd {
		r.add(other.LastStart, other.LastEnd)
	}
	r.Longest = max(r.Longest, other.Longest)
}

// Clip a linear signal to values below a threshold. An empty interval has
// equal endpoints. Rounding is relative to the raw sample pair, independent
// of which summary bucket owns a given millisecond.
func (i interval) below(start, end int64, a, b, threshold float64) (int64, int64) {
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

func (i interval) above(start, end int64, a, b, threshold float64) (int64, int64) {
	lo, hi := i.below(start, end, a, b, threshold)
	if lo == start {
		return hi, end
	}
	return start, lo
}

func (w *workload) observe(i interval, start, end int64) {
	if end <= start || i.b.at <= i.a.at || i.b.at-i.a.at > gapMS {
		return
	}
	power := i.a.watts >= 0 && i.b.watts >= 0
	if power {
		w.Wh += i.wh(start, end)
		w.Energy += end - start
	}
	if i.a.compute >= 0 && i.b.compute >= 0 {
		a, b := i.above(start, end, i.a.compute, i.b.compute, 10)
		w.Compute += end - start
		w.Computing += b - a
	}
	if i.a.load < 0 || i.b.load < 0 {
		return
	}
	a, b := i.below(start, end, i.a.load, i.b.load, 10)
	c, d := i.above(start, end, i.a.load, i.b.load, 90)
	w.Load += end - start
	w.Idle += b - a
	w.Busy += d - c
	w.Runs.add(c, d)
	if power {
		w.Joint = true
		w.Classified += i.wh(start, end)
		w.IdleWh += i.wh(a, b)
		w.IdlePower += b - a
	}
	if i.a.free >= 0 && i.b.free >= 0 {
		// At most half of total VRAM free, while GPU utilization is below
		// 10%. This is a whole-board observation, not attribution to an app.
		lo, hi := i.above(start, end, -i.a.free, -i.b.free, -50)
		w.Resident += max(0, min(b, hi)-max(a, lo))
		w.FreeLoad += end - start
	}
}

func (w *workload) combine(other *workload) {
	w.Wh += other.Wh
	w.Energy += other.Energy
	w.Joint = w.Joint || other.Joint
	w.Classified += other.Classified
	w.IdleWh += other.IdleWh
	w.IdlePower += other.IdlePower
	w.Load += other.Load
	w.Idle += other.Idle
	w.Busy += other.Busy
	w.Compute += other.Compute
	w.Computing += other.Computing
	w.FreeLoad += other.FreeLoad
	w.Resident += other.Resident
	w.Runs.combine(other.Runs)
}

func (w *workload) publish(r *Insights) {
	r.EnergyWh, r.IdleWh, r.ClassifiedWh = nil, nil, nil
	r.EnergySec = float64(w.Energy) / 1000
	if w.Energy > 0 {
		r.EnergyWh = measured(w.Wh)
	}
	if w.Joint {
		r.IdleWh = measured(w.IdleWh)
		r.ClassifiedWh = measured(w.Classified)
	}
	r.IdleEnergySec = float64(w.IdlePower) / 1000
	r.LoadSec = float64(w.Load) / 1000
	r.IdleSec = float64(w.Idle) / 1000
	r.BusySec = float64(w.Busy) / 1000
	r.ActiveSec = float64(w.Load-w.Idle) / 1000
	r.LongestBusySec = float64(w.Runs.Longest) / 1000
	r.ComputeSec = float64(w.Computing) / 1000
	r.ComputeCoverageSec = float64(w.Compute) / 1000
	r.ResidentSec = float64(w.Resident) / 1000
	r.ResidencyCoverageSec = float64(w.FreeLoad) / 1000
}
