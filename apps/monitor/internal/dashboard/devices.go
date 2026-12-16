package dashboard

import (
	"context"
	"encoding/json"
	"net/http"
	"net/netip"
	"sync"
	"time"
)

type deviceList struct {
	config    deviceConfig
	invalid   bool
	fetch     func(context.Context, netip.AddrPort) deviceReport
	mu        sync.Mutex
	targets   []deviceTarget
	revision  string
	at        time.Time
	cached    []deviceReport
	nextPoll  int
	events    *deviceTimeline
	discovery deviceDiscovery
}

type briefGPU struct {
	Unified bool    `json:"unified,omitempty"`
	Index   int     `json:"index"`
	Name    string  `json:"name"`
	Total   float64 `json:"total"`
	Values  struct {
		Load       *float64 `json:"gpu,omitempty"`
		Temp       *float64 `json:"temp,omitempty"`
		Power      *float64 `json:"power,omitempty"`
		Used       *float64 `json:"vram,omitempty"`
		Free       *float64 `json:"free,omitempty"`
		Thermal    *float64 `json:"thermal,omitempty"`
		PowerBrake *float64 `json:"powerBrake,omitempty"`
	} `json:"values"`
}

type briefHost struct {
	Time   int64 `json:"time"`
	System struct {
		Platform      string  `json:"platform,omitempty"`
		Architecture  string  `json:"architecture,omitempty"`
		Model         string  `json:"model,omitempty"`
		UnifiedMemory bool    `json:"unifiedMemory,omitempty"`
		Name          string  `json:"name"`
		CPU           string  `json:"cpu"`
		Total         float64 `json:"total"`
		Uptime        int64   `json:"uptime"`
		Values        struct {
			CPU   *float64 `json:"cpu,omitempty"`
			RAM   *float64 `json:"ram,omitempty"`
			Power *float64 `json:"cpuPower,omitempty"`
			Temp  *float64 `json:"cpuTemp,omitempty"`
		} `json:"values"`
	} `json:"system"`
	GPUs []briefGPU `json:"gpus"`
}
type deviceReport struct {
	Address string     `json:"address"`
	Alias   string     `json:"alias,omitempty"`
	Group   string     `json:"group,omitempty"`
	Apps    bool       `json:"apps,omitempty"`
	History bool       `json:"history,omitempty"`
	Version string     `json:"version,omitempty"`
	Latency float64    `json:"latencyMs,omitempty"`
	Live    *briefHost `json:"live,omitempty"`
}

func fetchPeer(ctx context.Context, addr netip.AddrPort) deviceReport {
	d := deviceReport{Address: addr.String()}
	read := func(path string, out any, limit int64) bool {
		req, err := http.NewRequestWithContext(ctx, "GET", "http://"+addr.String()+path, nil)
		if err != nil {
			return false
		}
		req.Header.Set("User-Agent", "Pulse/7 (configured dashboard)")
		res, err := direct.RoundTrip(req)
		if err != nil {
			return false
		}
		defer res.Body.Close()
		return res.StatusCode == 200 && decodeLimited(res.Body, limit, out)
	}
	var health struct{ App, Version string }
	start := time.Now()
	if !read("/api/health", &health, 1024) || health.App != "pulse" || len(health.Version) > 80 {
		return d
	}
	d.Latency = float64(time.Since(start).Microseconds()) / 1000
	d.Version = health.Version
	var snapshot struct{ Live briefHost }
	if read("/api/snapshot?range=5m&gpu=0", &snapshot, 2<<20) && snapshot.Live.Time > 0 && snapshot.Live.System.Name != "" && len(snapshot.Live.GPUs) <= 32 {
		d.Live = &snapshot.Live
	}
	return d
}

// Limit simultaneous connections, not the number of configured devices.
const peerConcurrency = 16

// Called under d.mu. Polls resume at the first unvisited device if a round
// runs out of time. Saves check only new addresses, even if others are offline.
func (d *deviceList) reports(parent context.Context, targets []deviceTarget, previous map[netip.AddrPort]deviceReport) []deviceReport {
	ctx, cancel := context.WithTimeout(parent, 2500*time.Millisecond)
	defer cancel()
	results := make([]deviceReport, len(targets))
	observed := make([]bool, len(targets))
	deadline, _ := ctx.Deadline()
	start := 0
	if previous == nil && len(targets) > 0 {
		// d.cached and d.targets are replaced together on edits. Preserve
		// the original timestamps for devices not reached in this round.
		copy(results, d.cached)
		start = d.nextPoll % len(targets)
	}
	slots := make(chan struct{}, peerConcurrency)
	var group sync.WaitGroup
	for offset := range targets {
		i := (start + offset) % len(targets)
		t := targets[i]
		if old, ok := previous[t.Address]; ok {
			results[i] = old
			continue
		}
		slots <- struct{}{}
		if ctx.Err() != nil {
			if previous == nil {
				d.nextPoll = i
			}
			break
		}
		group.Go(func() {
			defer func() { <-slots }()
			// Don't count a timeout against a device that received only
			// the last fraction of the shared round's budget.
			budget := time.Until(deadline)
			results[i] = d.fetch(ctx, t.Address)
			observed[i] = budget >= time.Second || results[i].Live != nil || results[i].Version != ""
		})
	}
	group.Wait()
	now := time.Now().UnixMilli()
	record := d.events != nil && previous == nil && parent.Err() == nil
	for i, t := range targets {
		results[i].Address = t.Address.String()
		results[i].Alias = t.Alias
		results[i].Group = t.Group
		if record && observed[i] {
			d.events.observe(results[i], now)
		}
	}
	if record {
		d.events.flush(now)
	}
	return results
}

type deviceView struct {
	Devices   []deviceReport `json:"devices"`
	Invalid   bool           `json:"invalid,omitempty"`
	CanManage bool           `json:"canManage"`
	Revision  string         `json:"revision"`
	Prefix    string         `json:"prefix,omitempty"`
}

// Reports are immutable after publication. Keep the lock off the client write.
func (d *deviceList) view(r *http.Request) deviceView {
	v := deviceView{Devices: d.cached, Invalid: d.invalid, Revision: d.revision}
	v.CanManage = !d.invalid && d.config.path != "" && localDeviceRequest(r)
	// Authorizations stay local. Never mutate the shared reports.
	if v.CanManage {
		v.Devices = append([]deviceReport{}, d.cached...)
		for i, t := range d.targets {
			v.Devices[i].Apps, v.Devices[i].History = t.Apps, t.History
		}
	}
	if v.CanManage && d.config.prefix.IsValid() {
		v.Prefix = d.config.prefix.String()
	}
	return v
}

func (d *deviceList) serve(w http.ResponseWriter, r *http.Request) {
	if r.URL.RawQuery != "" {
		deviceError(w, 400, "invalid")
		return
	}
	d.mu.Lock()
	if time.Since(d.at) > 4*time.Second {
		d.cached = d.reports(context.Background(), d.targets, nil)
		d.at = time.Now()
	}
	view := d.view(r)
	d.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(view)
}
