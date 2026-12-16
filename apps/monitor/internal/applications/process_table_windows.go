package applications

import (
	"math"
	"os"
	"slices"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Read process accounting once per sample. Windows can return these system
// counters to a LocalService dashboard even when it cannot open a handle to
// an interactive user's process. No command line, owner or path is retained.
func processTable(rows []Listener, previous map[int]process, at time.Time) (map[int]process, error) {
	roots := make(map[int]bool, len(rows))
	for _, r := range rows {
		roots[r.PID] = true
	}

	const limit = 32 << 20
	size := uint32(1 << 20)
	for attempts := 0; attempts < 5 && size <= limit; attempts++ {
		buf := make([]byte, size)
		var used uint32
		err := windows.NtQuerySystemInformation(windows.SystemProcessInformation, unsafe.Pointer(&buf[0]), size, &used)
		if err == windows.STATUS_INFO_LENGTH_MISMATCH {
			if used > limit {
				break
			}
			size = max(size*2, used+65536)
			continue
		}
		if err != nil {
			return nil, err
		}
		if used > size {
			return nil, windows.ERROR_INVALID_DATA
		}
		current, err := parseProcessTable(buf[:used], roots, previous, at, time.Now())
		if err != nil {
			return nil, err
		}
		// The native layout may change on future Windows releases. Detect
		// an unusable timing layout before accepting any process counters.
		if current[os.Getpid()].started == 0 {
			return nil, windows.ERROR_INVALID_DATA
		}
		for pid := range roots {
			p, ok := current[pid]
			if !ok {
				continue // vanished between the TCP and process snapshots
			}
			if old := previous[pid]; old.clock.created == p.clock.created && old.name != "" {
				p.name, p.product, p.fileVersion = old.name, old.product, old.fileVersion
			} else if metadata, _ := sampleProcess(pid, process{}, at); metadata.clock.created == p.clock.created {
				// Product descriptions are optional. Never attach metadata
				// from a different process that just acquired the PID.
				p.product, p.fileVersion = metadata.product, metadata.fileVersion
				if metadata.name != "" {
					p.name = metadata.name
				}
			}
			current[pid] = p
		}
		return current, nil
	}
	return nil, windows.ERROR_INSUFFICIENT_BUFFER
}

func parseProcessTable(buf []byte, roots map[int]bool, previous map[int]process, at, sampled time.Time) (map[int]process, error) {
	const header = int(unsafe.Sizeof(windows.SYSTEM_PROCESS_INFORMATION{}))
	const align = int(unsafe.Alignof(windows.SYSTEM_PROCESS_INFORMATION{}))
	begin := ticks(windows.NsecToFiletime(0))
	end := ticks(windows.NsecToFiletime(at.UnixNano()))
	current := make(map[int]process, len(previous))
	for {
		if len(buf) < header {
			return nil, windows.ERROR_INVALID_DATA
		}
		row := (*windows.SYSTEM_PROCESS_INFORMATION)(unsafe.Pointer(&buf[0]))
		next := int(row.NextEntryOffset)
		if next != 0 && (next < header || next > len(buf)-header || next%align != 0) {
			return nil, windows.ERROR_INVALID_DATA
		}
		pid := int(row.UniqueProcessID)
		created := uint64(row.CreateTime)
		// Ignore new owners created after the TCP query began. Process
		// creation and CPU accounting both use 100-nanosecond units.
		if pid > 0 && created > begin && created <= end && row.UserTime >= 0 && row.KernelTime >= 0 {
			ram := math.Round(float64(row.WorkingSetSize)/(1<<20)*100) / 100
			p := process{
				parent:  int(row.InheritedFromUniqueProcessID),
				threads: int(row.NumberOfThreads),
				handles: int(row.HandleCount),
				started: int64((created - begin) / 10000),
				clock:   usage{created: created, used: uint64(row.UserTime) + uint64(row.KernelTime), at: sampled},
				ram:     &ram,
			}
			p.updateCPU(previous[pid])
			if roots[pid] {
				entry := buf
				if next != 0 {
					entry = buf[:next]
				}
				p.name = processBaseName(entry, row.ImageName)
			}
			current[pid] = p
		}
		if next == 0 {
			return current, nil
		}
		buf = buf[next:]
	}
}

// UNICODE_STRING.Buffer points into the variable-length entry. Validate
// both the offset and byte length before reading any UTF-16 code units.
func processBaseName(entry []byte, name windows.NTUnicodeString) string {
	if name.Buffer == nil || name.Length == 0 || name.Length%2 != 0 || name.Length > name.MaximumLength {
		return ""
	}
	offset := uintptr(unsafe.Pointer(name.Buffer)) - uintptr(unsafe.Pointer(&entry[0]))
	if offset%2 != 0 || offset >= uintptr(len(entry)) || uintptr(name.Length) > uintptr(len(entry))-offset {
		return ""
	}
	return baseName(windows.UTF16ToString(unsafe.Slice(name.Buffer, int(name.Length)/2)))
}

// A PID may outlive its original parent and appear to have an unrelated
// parent after PID reuse. Only include live, creation-ordered parent links.
func attachTrees(rows []Listener, processes map[int]process, owners map[int]int) {
	children := make(map[int][]int)
	for pid, p := range processes {
		parent := processes[p.parent]
		if pid > 4 && p.parent > 4 && parent.clock.created > 0 && parent.clock.created <= p.clock.created {
			children[p.parent] = append(children[p.parent], pid)
		}
	}
	trees := make(map[int]*Listener)
	for i := range rows {
		r := &rows[i]
		if r.PID <= 4 || processes[r.PID].clock.created == 0 {
			continue
		}
		if first := trees[r.PID]; first != nil {
			r.TreePIDs, r.TreeStarted, r.TreeSize = first.TreePIDs, first.TreeStarted, first.TreeSize
			r.TreeCPU, r.TreeRAM, r.TreeConnections = first.TreeCPU, first.TreeRAM, first.TreeConnections
			r.TreeThreads, r.TreeHandles = first.TreeThreads, first.TreeHandles
			continue
		}
		trees[r.PID] = r
		seen := map[int]bool{r.PID: true}
		r.TreePIDs = []int{r.PID}
		var cpu, ram float64
		var sockets, threads, handles int
		cpuOK, ramOK := true, true
		for j := 0; j < len(r.TreePIDs); j++ {
			pid := r.TreePIDs[j]
			p := processes[pid]
			if p.cpu != nil {
				cpu += *p.cpu
			} else {
				cpuOK = false
			}
			if p.ram != nil {
				ram += *p.ram
			} else {
				ramOK = false
			}
			sockets += owners[pid]
			threads += p.threads
			handles += p.handles
			for _, child := range children[pid] {
				if !seen[child] {
					r.TreePIDs = append(r.TreePIDs, child)
					seen[child] = true
				}
			}
		}
		slices.Sort(r.TreePIDs[1:])
		r.TreeSize = len(r.TreePIDs)
		r.TreeStarted = make([]int64, r.TreeSize)
		for j, pid := range r.TreePIDs {
			r.TreeStarted[j] = processes[pid].started
		}
		r.TreeThreads = &threads
		r.TreeHandles = &handles
		if cpuOK {
			cpu = math.Round(min(100, cpu)*100) / 100
			r.TreeCPU = &cpu
		}
		if ramOK {
			ram = math.Round(ram*100) / 100
			r.TreeRAM = &ram
		}
		if owners != nil {
			r.TreeConnections = &sockets
		}
	}
}
