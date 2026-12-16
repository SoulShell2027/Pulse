//go:build darwin || linux

package applications

import (
	"bytes"
	"math"
	"net/netip"
	"strconv"
	"strings"
	"time"
)

// The Apple table parsers also run on Linux for fixture coverage.
func darwinProcesses(ps []byte, cpus int) (map[int]process, bool) {
	procs := map[int]process{}
	complete := true
	for _, raw := range bytes.Split(ps, []byte{'\n'}) {
		f := strings.Fields(string(raw))
		if len(f) == 0 {
			continue
		}
		if len(f) < 10 {
			complete = false
			continue
		}
		id, err := strconv.Atoi(f[0])
		if err != nil || id < 0 {
			complete = false
			continue
		}
		if id == 0 {
			continue
		}
		ppid, err := strconv.Atoi(f[1])
		if err != nil || ppid < 0 {
			complete = false
			continue
		}
		name := processName(strings.Join(f[9:], " "))
		p := process{name: name, parent: ppid, threads: -1, handles: -1}
		start, err := time.Parse("Mon Jan 2 15:04:05 2006", strings.Join(f[4:9], " "))
		if err == nil && start.Unix() > 0 {
			p.started = start.UnixMilli()
			p.clock.created = uint64(p.started)
		} else {
			complete = false
		}
		if val, e := strconv.ParseFloat(f[2], 64); e == nil && val >= 0 && !math.IsInf(val, 0) && cpus > 0 {
			cpu := math.Round(min(100, val/float64(cpus))*100) / 100
			p.cpu = &cpu
		}
		if kb, e := strconv.ParseUint(f[3], 10, 64); e == nil {
			ram := math.Round(float64(kb)/1024*100) / 100
			p.ram = &ram
		}
		procs[id] = p
	}
	return procs, complete && len(procs) > 0
}

func darwinAddr(value string, ipv6 bool, sep string) (netip.AddrPort, bool) {
	i := strings.LastIndex(value, sep)
	if i < 1 {
		return netip.AddrPort{}, false
	}
	port, e := strconv.ParseUint(value[i+1:], 10, 16)
	if e != nil || port == 0 {
		return netip.AddrPort{}, false
	}
	addr := strings.Trim(value[:i], "[]")
	if addr == "*" {
		addr = "0.0.0.0"
		if ipv6 {
			addr = "::"
		}
	}
	ip, e := netip.ParseAddr(addr)
	if e != nil {
		return netip.AddrPort{}, false
	}
	return netip.AddrPortFrom(ip.Unmap(), uint16(port)), true
}

// lsof -F emits one field per line. Field order within each file group may
// vary. Retain only the local address of established connections.
func darwinSockets(raw []byte) socketData {
	s := socketData{established: map[endpoint]int{}}
	pid := 0
	var family, name, state string
	active := false
	flush := func() {
		if !active {
			return
		}
		local, _, _ := strings.Cut(name, "->")
		a, ok := darwinAddr(local, family == "IPv6", ":")
		if !ok || pid <= 0 || (family != "IPv4" && family != "IPv6") {
			s.partial = true
			return
		}
		e := endpoint{addr: a.Addr(), port: a.Port(), pid: pid}
		switch state {
		case "LISTEN":
			s.listening = append(s.listening, e)
		case "ESTABLISHED":
			s.established[e]++
		default:
			s.partial = true
		}
	}
	for _, line := range bytes.Split(raw, []byte{'\n'}) {
		if len(line) == 0 {
			continue
		}
		field := string(line[1:])
		switch line[0] {
		case 'p', 'f':
			flush()
			active = line[0] == 'f'
			family, name, state = "", "", ""
			if !active {
				pid, _ = strconv.Atoi(field)
			}
		case 't':
			family = field
		case 'n':
			name = field
		case 'T':
			if st, ok := strings.CutPrefix(field, "ST="); ok {
				state = st
			}
		}
	}
	flush()
	return s
}

func (s *socketData) mergeDarwinListeners(data []byte) bool {
	seen := map[netip.AddrPort]bool{}
	for _, e := range s.listening {
		seen[netip.AddrPortFrom(e.addr, e.port)] = true
	}
	readable, complete := false, true
	for _, line := range bytes.Split(data, []byte{'\n'}) {
		fields := strings.Fields(string(line))
		if len(fields) < 6 || !strings.HasPrefix(fields[0], "tcp") {
			continue
		}
		readable = true
		if fields[5] != "LISTEN" {
			continue
		}
		addr, ok := darwinAddr(fields[3], strings.Contains(fields[0], "6"), ".")
		if !ok {
			complete = false
			continue
		}
		if !seen[addr] {
			s.listening = append(s.listening, endpoint{addr: addr.Addr(), port: addr.Port()})
			seen[addr] = true
			s.partial = true
		}
	}
	return readable && complete
}
