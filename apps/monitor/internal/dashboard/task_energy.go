package dashboard

import (
	"cmp"
	"crypto/sha256"
	"math"
	"slices"
	"strings"

	"pulse.local/monitor/internal/applications"
	"pulse.local/monitor/internal/telemetry"
)

const (
	maxTaskCards  = 32
	maxTaskFrames = 48 // normally 96 seconds, well beyond one probe interval
	taskPowerGap  = 4600
)

type boardEnergy struct {
	Index    int      `json:"index"`
	Seconds  float64  `json:"seconds"`
	Wh       *float64 `json:"wh,omitempty"`
	identity [32]byte
	changed  bool
}

type powerReading struct {
	identity [32]byte
	watts    float64 // negative for unavailable
}
type powerFrame struct {
	at    int64
	cards map[int]powerReading
}

func observed(v float64) *float64 {
	if v < 0 || math.IsNaN(v) || math.IsInf(v, 0) {
		return nil
	}
	return &v
}

func validPercent(v *float64) *float64 {
	if v == nil || *v > 100 {
		return nil
	}
	return observed(*v)
}

func sameProcess(t *taskWindow, p telemetry.Process, listeners []applications.Listener) bool {
	if p.Started != 0 {
		return p.Started == t.key.started
	}
	// Windows PDH has no creation timestamp. Require both a name match
	// and a bracketing pair of process observations before using a sample.
	if t.key.id == "" {
		return applications.TaskAdapter(p.Name) == t.key.adapter
	}
	for _, l := range listeners {
		if l.PID == p.PID && l.Started == t.key.started && strings.EqualFold(p.Name, l.Process) {
			return true
		}
	}
	return false
}

// Retain only numeric card power and measurements for already recognized
// PIDs. No raw telemetry frames, process names or paths enter this buffer.
func (b *taskBook) observeGPU(s telemetry.Snapshot, listeners []applications.Listener) {
	if len(b.windows) == 0 || s.Time <= 0 {
		return
	}
	if n := len(b.frames); n > 0 {
		if b.frames[n-1].at == s.Time {
			return
		}
		if b.frames[n-1].at > s.Time {
			*b = taskBook{}
			return
		}
	}
	frame := powerFrame{at: s.Time, cards: make(map[int]powerReading)}
	for _, g := range s.GPUs {
		if g.Index < 0 || g.Index >= maxTaskCards {
			continue
		}
		reading := powerReading{identity: sha256.Sum256([]byte(g.Name)), watts: -1}
		_, duplicate := frame.cards[g.Index]
		if value, ok := g.Values["power"]; ok && !duplicate && observed(value) != nil {
			reading.watts = value
		}
		frame.cards[g.Index] = reading
	}
	if len(b.frames) == maxTaskFrames {
		b.frames = slices.Delete(b.frames, 0, 1)
	}
	b.frames = append(b.frames, frame)
	for _, p := range s.Processes {
		w := b.windows[p.PID]
		if w == nil || s.Time < w.last || s.Time-w.last > maxAppGap || !sameProcess(w, p, listeners) {
			continue
		}
		gpu := validPercent(p.GPU)
		var vram *float64
		if p.MemoryKnown || p.Memory > 0 {
			vram = observed(p.Memory)
		}
		if gpu != nil || vram != nil {
			w.add(taskSample{at: s.Time, gpu: gpu, vram: vram, device: true})
		}
	}
}

// A reused index with a different card identity cannot represent one board.
func (p *taskPeriod) board(index int, identity [32]byte) *boardEnergy {
	for i := range p.Cards {
		c := &p.Cards[i]
		if c.Index != index {
			continue
		}
		if c.identity != identity {
			c.changed = true
			c.Seconds = 0
			c.Wh = nil
		}
		return c
	}
	p.Cards = append(p.Cards, boardEnergy{Index: index, identity: identity})
	return &p.Cards[len(p.Cards)-1]
}

// Integrate only overlapping intervals with two real samples from the same
// card. Clip both endpoints, and keep a cursor to avoid billing a sample
// twice when confirmed work is reported less often than the power sampler.
func (p *taskPeriod) integrate(frames []powerFrame) {
	from := max(p.Start, p.through)
	if len(frames) == 0 || from >= p.End {
		return
	}
	for i, frame := range frames {
		if frame.at > p.End && i > 0 && frames[i-1].at >= p.End {
			break
		}
		if frame.at < from {
			continue
		}
		if frame.at <= p.End {
			for index, v := range frame.cards {
				p.board(index, v.identity)
			}
		}
		if i == 0 {
			continue
		}
		prev := frames[i-1]
		start, end := max(from, prev.at), min(p.End, frame.at)
		dt := frame.at - prev.at
		if dt <= 0 || dt > taskPowerGap || end <= start {
			continue
		}
		for index, v := range frame.cards {
			old, ok := prev.cards[index]
			if !ok || v.identity != old.identity || v.watts < 0 || old.watts < 0 {
				continue
			}
			c := p.board(index, v.identity)
			if c.changed {
				continue
			}
			alpha := (float64(start-prev.at) + float64(end-prev.at)) / (2 * float64(dt))
			watts := old.watts + (v.watts-old.watts)*alpha
			wh := watts * (float64(end-start) / 3600000)
			if c.Wh != nil {
				wh += *c.Wh
			}
			c.Wh = observed(wh)
			c.Seconds += float64(end-start) / 1000
		}
	}
	p.through = max(from, min(p.End, frames[len(frames)-1].at))
	slices.SortFunc(p.Cards, func(a, b boardEnergy) int { return cmp.Compare(a.Index, b.Index) })
}
