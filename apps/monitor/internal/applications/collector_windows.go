package applications

import (
	"errors"
	"time"
)

func readSnapshot(previous map[int]process, now time.Time, taskAdapters map[string]bool) (Sample, map[int]process, error) {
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
		return Sample{}, nil, errors.New("TCP listener table unavailable")
	}
	adapters, adapterErr := localAdapters()
	rows := listeners(append(v4, v6...), adapters)
	owners := countConnections(rows, established, adapters)
	processes, err := processTable(rows, previous, now, taskAdapters)
	complete := err == nil
	if !complete {
		// Fall back to the old handle-based sampler if process enumeration
		// isn't supported. It cannot give a reliable process tree.
		processes = readProcesses(rows, previous, now)
	} else {
		attachTrees(rows, processes, owners)
	}
	attachProcesses(rows, processes)
	return Sample{Time: now.UnixMilli(), Listeners: rows, Partial: established == nil || adapterErr != nil || !complete}, processes, nil
}
