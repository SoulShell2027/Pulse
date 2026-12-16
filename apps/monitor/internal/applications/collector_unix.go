//go:build linux || darwin

package applications

import (
	"net"
	"net/netip"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode"
)

// ProcessSample reports CPU as a percentage of the host, and RSS in MiB.
type ProcessSample struct {
	PID      int
	Name     string
	Started  int64 // Unix milliseconds, when available
	CPU, RAM *float64
}

// Processes returns the last sampled table, without initiating or waiting for
// a new OS scan. Do not keep showing the last table after sampling stops.
func (c *Collector) Processes() []ProcessSample {
	c.procMu.RLock()
	procs := c.previous
	at := c.at
	c.procMu.RUnlock()
	if at.IsZero() || time.Since(at) > 12*time.Second {
		return []ProcessSample{}
	}
	out := make([]ProcessSample, 0, len(procs))
	for pid, p := range procs {
		out = append(out, ProcessSample{PID: pid, Name: p.name, Started: p.started, CPU: copyMetric(p.cpu), RAM: copyMetric(p.ram)})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].PID < out[j].PID })
	return out
}

func processName(name string) string {
	name = strings.TrimSpace(strings.ToValidUTF8(name, ""))
	if name == "" || strings.IndexFunc(name, unicode.IsControl) >= 0 {
		return ""
	}
	return filepath.Base(name)
}

type socketData struct {
	listening   []endpoint
	established map[endpoint]int
	partial     bool
}

func (s socketData) report(processes map[int]process, at time.Time) Sample {
	adapters, err := localAdapters()
	rows := listeners(s.listening, adapters)
	owners := countConnections(rows, s.established, adapters)
	attachTrees(rows, processes, owners)
	attachProcesses(rows, processes)
	for i := range rows {
		r := &rows[i]
		if r.PID <= 0 || r.Process == "" {
			s.partial = true
			r.Connections = nil
		}
	}
	return Sample{Time: at.UnixMilli(), Listeners: rows, Partial: s.partial || err != nil}
}

func localAdapters() (adapterMap, error) {
	out := adapterMap{}
	interfaces, err := net.Interfaces()
	if err != nil {
		return nil, err
	}
	for _, iface := range interfaces {
		addrs, e := iface.Addrs()
		if e != nil {
			err = e
			continue
		}
		for _, a := range addrs {
			if prefix, e := netip.ParsePrefix(a.String()); e == nil {
				out.add(prefix.Addr(), binding{name: iface.Name, index: uint32(iface.Index)})
			}
		}
	}
	return out, err
}
