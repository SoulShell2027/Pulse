package dashboard

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Only an operator at the monitored host can select peers. No browser input
// is used to construct the address or the fixed, read-only Pulse paths.
type deviceList struct {
	targets []netip.AddrPort
	invalid bool
	mu      sync.Mutex
	at      time.Time
	cached  []deviceReport
}

func hostDevices(access Access) deviceList {
	exe, err := os.Executable()
	if err != nil {
		return deviceList{}
	}
	targets, err := readDevices(filepath.Join(filepath.Dir(exe), "devices.json"), access)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Printf("Pulse: ignoring devices.json: %v", err)
		return deviceList{invalid: true}
	}
	return deviceList{targets: targets}
}

func readDevices(path string, access Access) ([]netip.AddrPort, error) {
	invalid := errors.New("expected up to 8 distinct private IPv4 Pulse endpoints within the allowed LAN")
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > 2048 {
		return nil, invalid
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var list []netip.AddrPort
	if json.Unmarshal([]byte(strings.TrimPrefix(string(raw), "\ufeff")), &list) != nil || list == nil || len(list) > 8 {
		return nil, invalid
	}
	seen := map[netip.AddrPort]bool{}
	for _, addr := range list {
		ip := addr.Addr()
		if !ip.Is4() || !ip.IsPrivate() || addr.Port() == 0 || seen[addr] || access.prefix.IsValid() && !access.prefix.Contains(ip) {
			return nil, invalid
		}
		seen[addr] = true
	}
	return list, nil
}

type briefGPU struct {
	Index  int     `json:"index"`
	Name   string  `json:"name"`
	Total  float64 `json:"total"`
	Values struct {
		Load  *float64 `json:"gpu,omitempty"`
		Temp  *float64 `json:"temp,omitempty"`
		Power *float64 `json:"power,omitempty"`
		Used  *float64 `json:"vram,omitempty"`
	} `json:"values"`
}

type briefHost struct {
	Time   int64 `json:"time"`
	System struct {
		Name   string  `json:"name"`
		CPU    string  `json:"cpu"`
		Total  float64 `json:"total"`
		Uptime int64   `json:"uptime"`
		Values struct {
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
		req.Header.Set("User-Agent", "Pulse/5 (configured dashboard)")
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

func (d *deviceList) serve(w http.ResponseWriter, r *http.Request) {
	if r.URL.RawQuery != "" {
		http.Error(w, "configured devices only", 400)
		return
	}
	d.mu.Lock()
	if time.Since(d.at) > 4*time.Second {
		results := make([]deviceReport, len(d.targets))
		ctx, cancel := context.WithTimeout(context.Background(), 2500*time.Millisecond)
		var group sync.WaitGroup
		for i, t := range d.targets {
			group.Go(func() { results[i] = fetchPeer(ctx, t) })
		}
		group.Wait()
		cancel()
		d.cached = results
		d.at = time.Now()
	}
	devices := d.cached
	d.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(struct {
		Devices []deviceReport `json:"devices"`
		Invalid bool           `json:"invalid,omitempty"`
	}{devices, d.invalid})
}
