package applications

import (
	"math"
	"runtime"
	"slices"
	"time"
)

// Windows uses several low PIDs for the idle and System processes. On Unix,
// a web service in a container may legitimately run as PID 1.
func IsApplicationPID(pid int) bool {
	if runtime.GOOS == "windows" {
		return pid > 4
	}
	return pid > 0
}

type process struct {
	name, product, fileVersion string
	taskAdapter                string
	parent                     int
	threads, handles           int // -1 when unavailable
	started                    int64
	cpu, ram                   *float64
	clock                      usage
}

type usage struct {
	created, used uint64 // Creation identifier and cumulative kernel+user time (100 ns).
	at            time.Time
}

func (u usage) percent(old usage, cpus int) *float64 {
	elapsed := u.at.Sub(old.at).Seconds()
	if cpus < 1 || elapsed <= 0 || u.created == 0 || u.created != old.created || u.used < old.used {
		return nil
	}
	percent := 100 * float64(u.used-old.used) / (elapsed * 1e7 * float64(cpus))
	v := math.Round(min(100, percent)*100) / 100
	return &v
}

func (p *process) updateCPU(previous process) {
	if p.clock.created == 0 || p.clock.created != previous.clock.created {
		return
	}
	// A just-in-time ownership check must not amplify a scheduler tick
	// into a CPU spike or reset the normal two-second baseline.
	if p.clock.at.Sub(previous.clock.at) < 250*time.Millisecond {
		p.clock, p.cpu = previous.clock, previous.cpu
	} else {
		p.cpu = p.clock.percent(previous.clock, runtime.NumCPU())
	}
}

// A PID may outlive its original parent and appear to have an unrelated
// parent after PID reuse. Only include live, creation-ordered parent links.
func attachTrees(rows []Listener, processes map[int]process, owners map[int]int) {
	children := make(map[int][]int)
	for pid, p := range processes {
		parent := processes[p.parent]
		if IsApplicationPID(pid) && IsApplicationPID(p.parent) && parent.clock.created > 0 && parent.clock.created <= p.clock.created {
			children[p.parent] = append(children[p.parent], pid)
		}
	}
	trees := make(map[int]*Listener)
	for i := range rows {
		r := &rows[i]
		if !IsApplicationPID(r.PID) || processes[r.PID].clock.created == 0 {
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
		threadsOK, handlesOK := true, true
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
			threadsOK = threadsOK && p.threads >= 0
			handlesOK = handlesOK && p.handles >= 0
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
		if threadsOK {
			r.TreeThreads = &threads
		}
		if handlesOK {
			r.TreeHandles = &handles
		}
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
