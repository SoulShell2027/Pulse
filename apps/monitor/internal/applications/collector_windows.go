// Package applications takes a passive snapshot of Windows TCP listeners.
// It neither connects to the endpoints nor inspects network traffic.
package applications

import (
	"errors"
	"net/netip"
	"slices"
	"sort"
	"sync"
	"time"
)

type Listener struct {
	Address     string   `json:"address"`
	Port        int      `json:"port"`
	PID         int      `json:"pid"`
	Process     string   `json:"process"`
	Product     string   `json:"product,omitempty"`
	FileVersion string   `json:"fileVersion,omitempty"`
	Started     int64    `json:"started,omitempty"`
	Scope       string   `json:"scope"`
	Adapter     string   `json:"adapter,omitempty"`
	CPU         *float64 `json:"cpu,omitempty"`
	RAM         *float64 `json:"ram,omitempty"`

	// Connections is local to this binding. Tree fields describe this PID
	// and its live descendants, repeated across ports owned by the same PID.
	Connections     *int     `json:"connections,omitempty"`
	TreeConnections *int     `json:"treeConnections,omitempty"`
	TreeSize        int      `json:"treeSize,omitempty"`
	TreeThreads     *int     `json:"treeThreads,omitempty"`
	TreeHandles     *int     `json:"treeHandles,omitempty"`
	TreeCPU         *float64 `json:"treeCpu,omitempty"`
	TreeRAM         *float64 `json:"treeRam,omitempty"`
	TreePIDs        []int    `json:"-"`
	TreeStarted     []int64  `json:"-"` // Unix milliseconds aligned with TreePIDs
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
	established := make(map[endpoint]int)
	v4, err4 := tcpTable(false, established)
	v6, err6 := tcpTable(true, established)
	// An unusually large connection table must not hide listeners. Avoid
	// reporting incomplete socket counts if either family is unavailable.
	if err4 != nil || err6 != nil {
		established = nil
		if err4 != nil {
			v4, err4 = tcpTable(false, nil)
		}
		if err6 != nil {
			v6, err6 = tcpTable(true, nil)
		}
	}
	if err4 != nil && err6 != nil {
		return Sample{}, errors.New("TCP listener table unavailable")
	}
	adapters, adapterErr := localAdapters()
	rows := listeners(append(v4, v6...), adapters)
	owners := countConnections(rows, established, adapters)
	processes, err := processTable(rows, c.previous, now)
	complete := err == nil
	if !complete {
		// Fall back to the old handle-based sampler if process enumeration
		// isn't supported. It cannot give a reliable process tree.
		processes = readProcesses(rows, c.previous, now)
	} else {
		attachTrees(rows, processes, owners)
	}
	for i := range rows {
		r := &rows[i]
		p := processes[r.PID]
		r.Process, r.Product, r.FileVersion, r.Started = p.name, p.product, p.fileVersion, p.started
		r.CPU, r.RAM = p.cpu, p.ram
	}
	c.previous = processes
	c.at = now
	c.cached = Sample{Time: now.UnixMilli(), Listeners: rows, Partial: established == nil || adapterErr != nil || !complete}
	return c.cached.clone(), nil
}

func (s Sample) clone() Sample {
	rows := slices.Clone(s.Listeners)
	for i := range rows {
		r := &rows[i]
		r.CPU, r.RAM = copyMetric(r.CPU), copyMetric(r.RAM)
		r.TreeCPU, r.TreeRAM = copyMetric(r.TreeCPU), copyMetric(r.TreeRAM)
		r.Connections, r.TreeConnections = copyMetric(r.Connections), copyMetric(r.TreeConnections)
		r.TreeThreads, r.TreeHandles = copyMetric(r.TreeThreads), copyMetric(r.TreeHandles)
		r.TreePIDs = slices.Clone(r.TreePIDs)
		r.TreeStarted = slices.Clone(r.TreeStarted)
	}
	s.Listeners = rows
	return s
}

func copyMetric[T int | float64](v *T) *T {
	if v == nil {
		return nil
	}
	x := *v
	return &x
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
