// Package applications takes a passive snapshot of Windows TCP listeners.
// It neither connects to the endpoints nor inspects network traffic.
package applications

import (
	"errors"
	"net/netip"
	"sort"
	"sync"
	"time"
)

type Listener struct {
	Address string   `json:"address"`
	Port    int      `json:"port"`
	PID     int      `json:"pid"`
	Process string   `json:"process"`
	Product string   `json:"product,omitempty"`
	Started int64    `json:"started,omitempty"`
	Scope   string   `json:"scope"`
	Adapter string   `json:"adapter,omitempty"`
	CPU     *float64 `json:"cpu,omitempty"`
	RAM     *float64 `json:"ram,omitempty"`
}

type Sample struct {
	Time      int64      `json:"time"`
	Listeners []Listener `json:"listeners"`
	Partial   bool       `json:"partial"`
}

type Collector struct {
	mu       sync.Mutex
	cached   Sample
	at       time.Time
	previous map[int]process
}

func New() *Collector { return &Collector{} }

// Snapshot shares one measurement across readers for two seconds.
func (c *Collector) Snapshot() (Sample, error) { return c.collect(false) }

// Refresh always consults the OS, including when the cache is still warm.
func (c *Collector) Refresh() (Sample, error) { return c.collect(true) }

func (c *Collector) collect(force bool) (Sample, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !force && !c.at.IsZero() && time.Since(c.at) < 2*time.Second {
		return c.cached.clone(), nil
	}
	now := time.Now()
	v4, err4 := tcpTable(false)
	v6, err6 := tcpTable(true)
	if err4 != nil && err6 != nil {
		return Sample{}, errors.New("TCP listener table unavailable")
	}
	adapters, err := localAdapters()
	rows := listeners(append(v4, v6...), adapters)
	processes, ok := readProcesses(rows, c.previous, now)
	for i := range rows {
		r := &rows[i]
		p := processes[r.PID]
		r.Process, r.Product, r.Started = p.name, p.product, p.started
		r.CPU, r.RAM = p.cpu, p.ram
	}
	c.previous = processes
	c.at = now
	c.cached = Sample{Time: now.UnixMilli(), Listeners: rows, Partial: err4 != nil || err6 != nil || err != nil || !ok}
	return c.cached.clone(), nil
}

func (s Sample) clone() Sample {
	rows := make([]Listener, len(s.Listeners))
	copy(rows, s.Listeners)
	for i, r := range rows {
		if r.CPU != nil {
			v := *r.CPU
			rows[i].CPU = &v
		}
		if r.RAM != nil {
			v := *r.RAM
			rows[i].RAM = &v
		}
	}
	s.Listeners = rows
	return s
}

type endpoint struct {
	addr netip.Addr
	port uint16
	pid  int
}

func listeners(entries []endpoint, adapters adapterMap) []Listener {
	rows := make([]Listener, 0, len(entries))
	seen := make(map[endpoint]bool, len(entries))
	for _, e := range entries {
		if e.port == 0 || !e.addr.IsValid() {
			continue
		}
		e.addr = e.addr.Unmap()
		name, addr := adapters.lookup(e.addr)
		e.addr = addr
		if seen[e] {
			continue
		}
		seen[e] = true
		scope := "interface"
		if addr.IsUnspecified() {
			scope = "all"
		} else if addr.IsLoopback() {
			scope = "loopback"
		}
		rows = append(rows, Listener{Address: addr.String(), Port: int(e.port), PID: e.pid, Scope: scope, Adapter: name})
	}
	sort.Slice(rows, func(i, j int) bool {
		a, b := rows[i], rows[j]
		if a.Port != b.Port {
			return a.Port < b.Port
		}
		if a.Address != b.Address {
			return a.Address < b.Address
		}
		return a.PID < b.PID
	})
	return rows
}
