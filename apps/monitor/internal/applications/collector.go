// Package applications takes a passive snapshot of local TCP listeners.
// It neither connects to the endpoints nor inspects network traffic.
package applications

import (
	"net/netip"
	"slices"
	"sort"
	"strconv"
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
	TaskProcesses []TaskProcess `json:"-"`
	Time          int64         `json:"time"`
	Listeners     []Listener    `json:"listeners"`
	Partial       bool          `json:"partial"`
}

type Collector struct {
	taskAdapters map[string]bool
	mu           sync.Mutex
	cached       Sample
	at           time.Time
	// Process readers need not wait for /proc or lsof. Each published
	// generation is immutable, including the values behind pointers.
	procMu   sync.RWMutex
	previous map[int]process
}

func New(processAdapters ...string) *Collector {
	c := &Collector{}
	if len(processAdapters) > 0 {
		c.taskAdapters = make(map[string]bool, len(processAdapters))
		for _, id := range processAdapters {
			c.taskAdapters[id] = true
		}
	}
	return c
}

// Snapshot shares one measurement across readers for two seconds.
func (c *Collector) Snapshot() (Sample, error) { return c.collect(false) }

// Refresh always consults the OS, including when the cache is still warm.
func (c *Collector) Refresh() (Sample, error) { return c.collect(true) }

func (c *Collector) collect(force bool) (Sample, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.sampleLocked(force); err != nil {
		return Sample{}, err
	}
	return c.cached.clone(), nil
}

func (c *Collector) sampleLocked(force bool) error {
	now := time.Now()
	if !force && !c.at.IsZero() && now.Sub(c.at) < 2*time.Second {
		return nil
	}
	sample, processes, err := readSnapshot(c.previous, now, c.taskAdapters)
	if err != nil {
		return err
	}
	c.procMu.Lock()
	c.previous = processes
	c.at = now
	c.procMu.Unlock()
	if len(c.taskAdapters) > 0 {
		sample.TaskProcesses = taskProcesses(processes, c.taskAdapters)
	}
	c.cached = sample
	return nil
}

func attachProcesses(rows []Listener, processes map[int]process) {
	for i := range rows {
		r := &rows[i]
		p := processes[r.PID]
		r.Process, r.Product, r.FileVersion, r.Started = p.name, p.product, p.fileVersion, p.started
		r.CPU, r.RAM = p.cpu, p.ram
	}
}

func (s Sample) clone() Sample {
	s.TaskProcesses = slices.Clone(s.TaskProcesses)
	for i := range s.TaskProcesses {
		p := &s.TaskProcesses[i]
		p.CPU, p.RAM = copyMetric(p.CPU), copyMetric(p.RAM)
	}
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

// A wildcard listener accepts connections on concrete local addresses.
// Prefer an exact binding. Count each established socket at most once,
// including connections from an IPv4 client on a dual-stack listener.
func countConnections(rows []Listener, established map[endpoint]int, adapters adapterMap) map[int]int {
	if established == nil {
		return nil
	}
	byPID := make(map[int]int)
	bindings := make(map[endpoint]*int, len(rows))
	for i := range rows {
		r := &rows[i]
		a, err := netip.ParseAddr(r.Address)
		if err != nil {
			continue
		}
		r.Connections = new(int)
		bindings[endpoint{a, uint16(r.Port), r.PID}] = r.Connections
	}
	for e, count := range established {
		byPID[e.pid] += count
		_, e.addr = adapters.lookup(e.addr)
		target := bindings[e]
		if target == nil && e.addr.Is4() {
			e.addr = netip.IPv4Unspecified()
			target = bindings[e]
		}
		if target == nil {
			e.addr = netip.IPv6Unspecified()
			target = bindings[e]
		}
		if target != nil {
			*target += count
		}
	}
	return byPID
}

type binding struct {
	name  string
	index uint32
}
type adapterMap map[netip.Addr]binding

func (m adapterMap) add(addr netip.Addr, b binding) {
	addr = addr.Unmap()
	if other, ok := m[addr]; ok && other != b {
		m[addr] = binding{} // Ambiguous without a zone.
	} else {
		m[addr] = b
	}
	if addr.Is6() && b.index != 0 {
		m[addr.WithZone(strconv.FormatUint(uint64(b.index), 10))] = b
	}
}

func (m adapterMap) lookup(addr netip.Addr) (string, netip.Addr) {
	b := m[addr]
	if addr.IsUnspecified() {
		return "", addr
	}
	if addr.Is6() && addr.IsLinkLocalUnicast() && addr.Zone() == "" && b.index != 0 {
		addr = addr.WithZone(strconv.FormatUint(uint64(b.index), 10))
	}
	if addr.Is4() && addr.IsLoopback() && b.name == "" {
		b = m[netip.AddrFrom4([4]byte{127, 0, 0, 1})]
	}
	return b.name, addr
}
