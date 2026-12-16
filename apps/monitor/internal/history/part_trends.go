package history

import (
	"crypto/sha256"
	"encoding/hex"
	"math"
	"strconv"
	"strings"
	"time"

	"pulse.local/monitor/internal/telemetry"
)

const (
	partInterval    = int64(30_000)
	partStep        = 10 * partInterval
	maxPartReadings = 96
	fanMinSamples   = 10
)

// One sparse entry per available counter or tachometer. Keep values as float64
// because NVMe media error counters can exceed the exact range of float32.
type partReading struct {
	Value float64  `json:"v"`
	Hours *float64 `json:"h,omitempty"`
}

// Only the 5-minute tier stores these. Drive counters are snapshots, not
// additive; fans store a sum and sample count for the matching load band.
type partPeriod struct {
	partReading
	At    int64        `json:"t"`
	N     int          `json:"n"`
	Reset bool         `json:"r,omitempty"`
	First *partReading `json:"a,omitempty"`
}

// PartTrend labels come from the current inventory, never from history files.
// Missing baseline and delta mean there is insufficient comparable history.
type PartTrend struct {
	Kind            string   `json:"kind"`
	Label           string   `json:"label"`
	Band            string   `json:"band,omitempty"`
	Current         float64  `json:"current"`
	At              int64    `json:"at"`
	Samples         int      `json:"samples"`
	Baseline        *float64 `json:"baseline,omitempty"`
	BaselineAt      int64    `json:"baselineAt,omitempty"`
	BaselineSamples int      `json:"baselineSamples,omitempty"`
	Delta           *float64 `json:"delta,omitempty"`
}

type partChannel struct {
	key               string
	kind, label, band string
	reading           partReading
}

// Use domain-separated digests. Don't persist hardware model names, sensor
// paths, labels, serial numbers, drive letters or network identifiers.
func partKey(kind string, fields ...string) string {
	sum := sha256.Sum256([]byte(kind + "\x00" + strings.Join(fields, "\x00")))
	return kind[:1] + hex.EncodeToString(sum[:12])
}

func counter(m telemetry.Metrics, key string) (float64, bool) {
	x, ok := m[key]
	return x, ok && x >= 0 && x < 1<<53 && math.Trunc(x) == x
}

func fanBand(m telemetry.Metrics) string {
	x, ok := m["cpu"]
	switch {
	case !ok || !(x >= 0 && x <= 100):
		return ""
	case x < 20:
		return "low"
	case x < 60:
		return "medium"
	default:
		return "high"
	}
}

func fanLabel(s telemetry.Sensor) string {
	if s.ID == "" || !strings.EqualFold(s.Unit, "RPM") || s.RawOnly || s.Confidence == "suspect" ||
		!(s.Value >= 0 && s.Value < 50000) {
		return ""
	}
	fields := strings.ToLower(s.ID + " " + s.Device + " " + s.Name + " " + s.Label)
	for _, exclude := range []string{"gpu", "nvidia", "radeon", "geforce", "pump", "显卡", "泵"} {
		if strings.Contains(fields, exclude) {
			return ""
		}
	}
	if s.Label != "" {
		if s.Confidence == "inferred" {
			return "推测 · " + s.Label
		}
		return s.Label
	}
	return s.Name
}

func partChannels(sys telemetry.System) []partChannel {
	var channels []partChannel
	for _, d := range sys.Drives {
		if d.ID < 0 || strings.TrimSpace(d.Model) == "" {
			continue
		}
		id := strconv.Itoa(d.ID)
		var hours *float64
		if x, ok := counter(d.Values, "hours"); ok {
			hours = &x
		}
		for _, kind := range []string{"wear", "mediaErrors"} {
			x, ok := counter(d.Values, kind)
			if !ok || (kind == "wear" && x > 255) {
				continue
			}
			channels = append(channels, partChannel{
				key: partKey(kind, sys.Platform, id, d.Model), kind: kind,
				label: "磁盘 " + id, reading: partReading{Value: x, Hours: hours},
			})
		}
	}
	band := fanBand(sys.Values)
	if band != "" {
		board := sys.Model
		if sys.Board != nil {
			board += "\x00" + sys.Board.Manufacturer + "\x00" + sys.Board.Product
		}
		for _, s := range sys.Sensors {
			if label := fanLabel(s); label != "" {
				channels = append(channels, partChannel{
					key:  partKey("fanRPM", sys.Platform, board, sys.CPU, s.ID, s.Device, s.Name, band),
					kind: "fanRPM", label: label, band: band, reading: partReading{Value: s.Value},
				})
			}
		}
	}
	// Never combine duplicate channels. Bound each row, including on very
	// large hosts, so the raw JSONL file remains readable after restart.
	if len(channels) == 0 {
		return nil
	}
	seen := make(map[string]int, len(channels))
	for _, c := range channels {
		seen[c.key]++
	}
	result := channels[:0]
	for _, c := range channels {
		if seen[c.key] == 1 {
			result = append(result, c)
			if len(result) == maxPartReadings {
				break
			}
		}
	}
	return result
}

func captureParts(raw []frame, at int64, sys telemetry.System) map[string]partReading {
	// Drive descriptors and fan sensors arrive asynchronously on startup.
	// Take the first usable sample per slot, even after a mid-slot restart.
	for i := len(raw) - 1; i >= 0 && raw[i].At/partInterval == at/partInterval; i-- {
		if raw[i].At < at && len(raw[i].Parts) != 0 {
			return nil
		}
	}
	channels := partChannels(sys)
	if len(channels) == 0 {
		return nil
	}
	out := make(map[string]partReading, len(channels))
	for _, ch := range channels {
		out[ch.key] = ch.reading
	}
	return out
}

func (r partReading) resetSince(old partReading) bool {
	return r.Value < old.Value || (r.Hours != nil && old.Hours != nil && *r.Hours < *old.Hours)
}

func (s *summary) includeParts(f *frame) {
	if len(f.Parts) == 0 {
		return
	}
	if s.Parts == nil {
		s.Parts = make(map[string]partPeriod, len(f.Parts))
	}
	for key, r := range f.Parts {
		b := s.Parts[key]
		if strings.HasPrefix(key, "f") {
			b.Value += r.Value
		} else {
			if b.N > 0 {
				if r.resetSince(b.partReading) {
					b.Reset = true
					b.N = 0
					b.First = nil
				} else if b.First == nil && b.partReading.resetSince(r) {
					// Keep a changed counter's opening value to detect a reset
					// right at the boundary, even if it later climbed again.
					first := b.partReading
					b.First = &first
				}
			}
			b.partReading = r
		}
		b.At = f.At
		b.N++
		s.Parts[key] = b
	}
}

// PartTrends compares today's observations with earlier local calendar days.
// Compare cumulative wear and error counters back to the oldest available
// 5-minute closing value in 30 days, stopping at any counter reset. A matched
// disk number and model do not prove physical identity after a replacement.
func (st *Store) PartTrends() []PartTrend {
	st.mu.RLock()
	defer st.mu.RUnlock()
	return st.partTrendsLocked()
}

func (st *Store) partTrendsLocked() []PartTrend {
	channels := partChannels(st.live.System)
	trends := make([]PartTrend, 0, len(channels))
	if len(channels) == 0 {
		return trends
	}
	now := time.UnixMilli(st.live.Time)
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	for _, c := range channels {
		fan := c.kind == "fanRPM"
		days := 30
		if fan {
			days = 7
		}
		start := today.AddDate(0, 0, -days).UnixMilli()
		t := PartTrend{Kind: c.kind, Label: c.label, Band: c.band}
		var base float64
		var previous partReading
		var n int
		var first int64
		rows := st.tiers[1].records
		for i := len(rows) - 1; i >= 0; i-- {
			s := rows[i]
			if s.Last < start {
				break
			}
			b, ok := s.Parts[c.key]
			if !ok || b.N < 1 || b.N > 10 || b.At < start || b.At < s.Start || b.At > s.Last || b.At > st.live.Time {
				continue
			}
			if !fan && t.Samples > 0 && previous.resetSince(b.partReading) {
				break
			}
			previous = b.partReading
			if b.First != nil {
				previous = *b.First
			}
			if b.At >= today.UnixMilli() {
				if t.Samples == 0 {
					t.At = b.At
					t.Current = b.Value
				} else if fan {
					t.Current += b.Value
				}
				t.Samples += b.N
			} else {
				if t.Samples == 0 {
					break
				}
				first = b.At
				if fan {
					base += b.Value
				} else {
					base = b.Value
				}
				n += b.N
			}
			if b.Reset {
				break
			}
		}
		if t.Samples == 0 {
			continue
		}
		if fan {
			t.Current = math.Round(t.Current / float64(t.Samples))
			if n < fanMinSamples || t.Samples < fanMinSamples {
				n = 0
			} else {
				base = math.Round(base / float64(n))
			}
		}
		if n > 0 {
			t.Baseline = &base
			t.BaselineAt = first
			t.BaselineSamples = n
			delta := t.Current - base
			t.Delta = &delta
		}
		trends = append(trends, t)
	}
	return trends
}
