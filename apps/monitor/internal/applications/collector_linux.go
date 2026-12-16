package applications

import (
	"bufio"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"io"
	"math"
	"net/netip"
	"os"
	"strconv"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

type procSocket struct {
	endpoint
	listening bool
	owners    []int
}

// /proc/net/tcp{,6} presents address words in native endian order and
// ports in hexadecimal. The remote address column is never decoded.
func procAddress(field string) (netip.AddrPort, bool) {
	ip, port, ok := strings.Cut(field, ":")
	if !ok || (len(ip) != 8 && len(ip) != 32) || len(port) != 4 {
		return netip.AddrPort{}, false
	}
	n, err := strconv.ParseUint(port, 16, 16)
	if err != nil || n == 0 {
		return netip.AddrPort{}, false
	}
	var buf [16]byte
	size, err := hex.Decode(buf[:], []byte(ip))
	if err != nil {
		return netip.AddrPort{}, false
	}
	for i := 0; i < size; i += 4 {
		binary.BigEndian.PutUint32(buf[i:], binary.NativeEndian.Uint32(buf[i:]))
	}
	addr, _ := netip.AddrFromSlice(buf[:size])
	return netip.AddrPortFrom(addr.Unmap(), uint16(n)), true
}

func readSocketTable(r io.Reader, sockets map[uint64]*procSocket) bool {
	scanner := bufio.NewScanner(r)
	if !scanner.Scan() || !strings.Contains(scanner.Text(), "local_address") {
		return false
	}
	complete := true
	for scanner.Scan() {
		f := strings.Fields(scanner.Text())
		if len(f) < 10 {
			complete = false
			continue
		}
		if f[3] != "0A" && f[3] != "01" {
			continue
		}
		local, ok := procAddress(f[1])
		inode, err := strconv.ParseUint(f[9], 10, 64)
		if !ok || err != nil || inode == 0 {
			complete = false
			continue
		}
		if len(sockets) >= 131072 {
			return false
		}
		sockets[inode] = &procSocket{endpoint: endpoint{addr: local.Addr(), port: local.Port()}, listening: f[3] == "0A"}
	}
	return scanner.Err() == nil && complete
}

func socketOwners(dir string, pid int, sockets map[uint64]*procSocket, budget *int) (int, error) {
	fd, err := os.Open(dir)
	if err != nil {
		return -1, err
	}
	defer fd.Close()
	count := 0
	for {
		names, err := fd.Readdirnames(256)
		if err == io.EOF {
			return count, nil
		}
		if err != nil {
			return -1, err
		}
		*budget -= len(names)
		if *budget < 0 {
			return -1, fmt.Errorf("file descriptor budget exhausted")
		}
		count += len(names)
		for _, name := range names {
			link, err := os.Readlink(dir + "/" + name)
			if err != nil {
				if os.IsPermission(err) {
					return -1, err
				}
				continue // Closed between the two reads.
			}
			if !strings.HasPrefix(link, "socket:[") || !strings.HasSuffix(link, "]") {
				continue
			}
			inode, err := strconv.ParseUint(link[8:len(link)-1], 10, 64)
			sock := sockets[inode]
			if err != nil || sock == nil {
				continue
			}
			// A PID can dup() a socket. Shared listening sockets can also
			// belong to several workers. Retain every distinct owner.
			if len(sock.owners) == 0 || sock.owners[len(sock.owners)-1] != pid {
				sock.owners = append(sock.owners, pid)
			}
		}
	}
}

func processClocks(root string) (int64, uint64) {
	var boot int64
	if f, err := os.Open(root + "/stat"); err == nil {
		defer f.Close()
		scanner := bufio.NewScanner(f)
		for scanner.Scan() {
			if value, ok := strings.CutPrefix(scanner.Text(), "btime "); ok {
				boot, _ = strconv.ParseInt(strings.TrimSpace(value), 10, 64)
				break
			}
		}
	}
	// Linux USER_HZ is normally 100 on amd64 and arm64, but the kernel
	// supplies its value via AT_CLKTCK. It is unrelated to CONFIG_HZ.
	if aux, err := unix.Auxv(); err == nil {
		for _, pair := range aux {
			if pair[0] == 17 && pair[1] > 0 {
				return boot, uint64(pair[1])
			}
		}
	}
	return boot, 100
}

func procStat(raw string, boot int64, hz uint64, now time.Time) (process, bool) {
	i, j := strings.IndexByte(raw, '('), strings.LastIndexByte(raw, ')')
	if i < 0 || j < i+1 || hz == 0 {
		return process{}, false
	}
	// comm may itself contain spaces and right parentheses.
	f := strings.Fields(raw[j+1:])
	if len(f) < 22 {
		return process{}, false
	}
	parent, e1 := strconv.Atoi(f[1])
	user, e2 := strconv.ParseUint(f[11], 10, 64)
	system, e3 := strconv.ParseUint(f[12], 10, 64)
	threads, e4 := strconv.Atoi(f[17])
	start, e5 := strconv.ParseUint(f[19], 10, 64)
	rss, e6 := strconv.ParseInt(f[21], 10, 64)
	if e1 != nil || e2 != nil || e3 != nil || e4 != nil || e5 != nil || e6 != nil || parent < 0 || threads < 0 || rss < 0 {
		return process{}, false
	}
	p := process{name: processName(raw[i+1 : j]), parent: parent, threads: threads, handles: -1}
	if boot > 0 {
		p.started = boot*1000 + int64(start*1000/hz)
	}
	// Use the kernel tick counter as the identity; wall-clock boot time
	// can move after a clock correction. A task may start in tick zero.
	used := user + system
	p.clock = usage{created: start + 1, used: used/hz*1e7 + used%hz*1e7/hz, at: now}
	ram := math.Round(float64(rss)*float64(os.Getpagesize())/(1<<20)*100) / 100
	p.ram = &ram
	return p, true
}

func linuxSnapshot(root string, previous map[int]process, at time.Time) (Sample, map[int]process, error) {
	sockets := map[uint64]*procSocket{}
	complete := true
	for _, family := range []string{"tcp", "tcp6"} {
		f, err := os.Open(root + "/net/" + family)
		if err != nil {
			if family != "tcp6" || !os.IsNotExist(err) {
				complete = false
			}
			continue
		}
		if !readSocketTable(f, sockets) {
			complete = false
		}
		f.Close()
	}
	boot, hz := processClocks(root)
	pids, err := os.ReadDir(root)
	if err != nil {
		return Sample{}, nil, err
	}
	budget := 262144
	table := make(map[int]process, len(previous))
	for _, entry := range pids {
		pid, err := strconv.Atoi(entry.Name())
		if err != nil || pid <= 0 || !entry.IsDir() {
			continue
		}
		dir := root + "/" + entry.Name()
		raw, err := os.ReadFile(dir + "/stat")
		if err != nil {
			if !os.IsNotExist(err) {
				complete = false
			}
			continue
		}
		p, ok := procStat(string(raw), boot, hz, at)
		if !ok {
			complete = false
			continue
		}
		p.updateCPU(previous[pid])
		if budget > 0 && time.Since(at) < 2*time.Second {
			p.handles, err = socketOwners(dir+"/fd", pid, sockets, &budget)
			if err != nil && !os.IsNotExist(err) && !os.IsPermission(err) {
				complete = false
			}
		} else {
			complete = false
		}
		table[pid] = p
	}
	s := socketData{established: map[endpoint]int{}, partial: !complete}
	for _, socket := range sockets {
		if len(socket.owners) == 0 {
			// A restricted /proc mount may expose a listening port but not
			// its owner. Keep the port without assigning it to any process.
			if socket.listening {
				s.listening = append(s.listening, socket.endpoint)
				s.partial = true
			}
			continue
		}
		for _, pid := range socket.owners {
			e := socket.endpoint
			e.pid = pid
			if socket.listening {
				s.listening = append(s.listening, e)
			} else {
				s.established[e]++
			}
		}
	}
	if !complete {
		s.established = nil
	}
	return s.report(table, at), table, nil
}

func readSnapshot(previous map[int]process, at time.Time, _ map[string]bool) (Sample, map[int]process, error) {
	return linuxSnapshot("/proc", previous, at)
}
