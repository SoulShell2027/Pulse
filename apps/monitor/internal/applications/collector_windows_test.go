package applications

import (
	"encoding/binary"
	"encoding/json"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

func TestTCPRows(t *testing.T) {
	le, be := binary.LittleEndian, binary.BigEndian
	v4 := make([]byte, 4+2*24)
	le.PutUint32(v4, 2)
	row := v4[4:]
	le.PutUint32(row, 2)
	copy(row[4:], []byte{127, 1, 2, 3})
	be.PutUint16(row[8:], 47381)
	le.PutUint32(row[20:], 12345)
	le.PutUint32(row[24:], 5) // Ignore an established connection.
	got, err := parseTCP(v4, false, nil)
	if err != nil || len(got) != 1 || got[0] != (endpoint{netip.MustParseAddr("127.1.2.3"), 47381, 12345}) {
		t.Fatal("IPv4 row or network byte order", got, err)
	}

	v6 := make([]byte, 4+56)
	le.PutUint32(v6, 1)
	row = v6[4:]
	copy(row, netip.MustParseAddr("fe80::abcd").AsSlice())
	be.PutUint32(row[16:], 301)
	be.PutUint16(row[20:], 65534)
	le.PutUint32(row[48:], 2)
	le.PutUint32(row[52:], 4321)
	got, err = parseTCP(v6, true, nil)
	if err != nil || len(got) != 1 || got[0] != (endpoint{netip.MustParseAddr("fe80::abcd%301"), 65534, 4321}) {
		t.Fatal("IPv6 scope, state, PID or byte order", got, err)
	}
	copy(row, netip.MustParseAddr("::ffff:127.0.0.1").AsSlice())
	got, err = parseTCP(v6, true, nil)
	if err != nil || len(got) != 1 || got[0].addr.String() != "127.0.0.1" {
		t.Fatal("mapped IPv4 retained a zone", got)
	}
	for _, bad := range [][]byte{nil, v6[:3], v6[:len(v6)-1], {255, 255, 255, 255}} {
		if _, err := parseTCP(bad, true, nil); err == nil {
			t.Fatal("accepted a truncated TCP table")
		}
	}
}

func TestAdapterScopeAndDedup(t *testing.T) {
	adapters := adapterMap{}
	addr := netip.MustParseAddr
	adapters.add(addr("127.0.0.1"), binding{"local", 1})
	adapters.add(addr("fe80::1"), binding{"one", 14})
	adapters.add(addr("fe80::1"), binding{"two", 27})
	adapters.add(addr("fe80::2"), binding{"one", 14})
	rows := listeners([]endpoint{
		{addr("::ffff:127.0.0.1"), 1000, 11}, {addr("127.0.0.1"), 1000, 11},
		{addr("::ffff:0.0.0.0"), 1001, 12}, {addr("::"), 1002, 13},
		{addr("fe80::1%14"), 1003, 14}, {addr("fe80::1%27"), 1004, 15},
		{addr("fe80::1"), 1005, 16}, {addr("fe80::2"), 1006, 17},
		{addr("fe80::2%14"), 1006, 17}, {addr("fe80::2%14"), 1006, 18},
		{addr("::1"), 1007, 19}, {addr("127.3.2.1"), 1008, 20},
	}, adapters)
	if len(rows) != 10 || rows[0].Scope != "loopback" || rows[1].Scope != "all" || rows[2].Scope != "all" ||
		rows[3].Adapter != "one" || rows[4].Adapter != "two" || rows[5].Adapter != "" || rows[5].Scope != "interface" ||
		rows[6].Address != "fe80::2%14" || rows[7].PID != 18 || rows[8].Scope != "loopback" || rows[9].Adapter != "local" {
		t.Fatal("ambiguous adapter, scope or duplicate endpoint", rows)
	}
}

func TestCPUIsMachineNormalized(t *testing.T) {
	old := usage{created: 100, used: 1000, at: time.Now()}
	next := usage{created: 100, used: 20001000, at: old.at.Add(2 * time.Second)}
	if cpu := next.percent(old, 4); cpu == nil || *cpu != 25 {
		t.Fatal("expected one busy core of four")
	}
	if next.percent(usage{}, 4) != nil || next.percent(next, 4) != nil {
		t.Fatal("fabricated a baseline")
	}
	old.created++ // PID reuse, even within one millisecond.
	if next.percent(old, 4) != nil {
		t.Fatal("carried CPU usage across PID reuse")
	}
	old.created--
	old.used = next.used + 1
	if next.percent(old, 4) != nil {
		t.Fatal("counter reset caused an underflow")
	}
}

func TestImageMetadata(t *testing.T) {
	if baseName("C:\\Users\\profile\\app\\example.exe") != "example.exe" {
		t.Fatal("invalid name or non-local version source")
	}
	for _, path := range []string{"\\\\not-a-host\\shared\\example.exe", "relative.exe"} {
		if name, v := imageMetadata(path); name != "" || v != "" {
			t.Fatal("metadata for non-local file")
		}
	}
	system, err := windows.GetSystemDirectory()
	if err != nil {
		t.Fatal(err)
	}
	if product, v := imageMetadata(filepath.Join(system, "kernel32.dll")); product == "" || strings.ContainsAny(product, "\\/") || strings.Count(v, ".") != 3 || strings.Trim(v, "0123456789.") != "" {
		t.Fatal("system product resource missing")
	}
}

func findOwn(s Sample, addr netip.AddrPort) *Listener {
	for i := range s.Listeners {
		row := &s.Listeners[i]
		if row.PID == os.Getpid() && row.Port == int(addr.Port()) && row.Address == addr.Addr().String() {
			return row
		}
	}
	return nil
}

func TestLocalListener(t *testing.T) {
	for _, network := range []string{"tcp4", "tcp6"} {
		t.Run(network, func(t *testing.T) {
			host := net.IPv4(127, 0, 0, 1)
			if network == "tcp6" {
				host = net.IPv6loopback
			}
			ln, err := net.ListenTCP(network, &net.TCPAddr{IP: host})
			if err != nil {
				if network == "tcp6" {
					t.Skip("IPv6 loopback unavailable")
				}
				t.Fatal(err)
			}
			defer ln.Close()
			addr := ln.Addr().(*net.TCPAddr).AddrPort()
			client, err := net.DialTimeout(network, addr.String(), 2*time.Second)
			if err != nil {
				t.Fatal(err)
			}
			defer client.Close()
			if err := ln.SetDeadline(time.Now().Add(2 * time.Second)); err != nil {
				t.Fatal(err)
			}
			server, err := ln.AcceptTCP()
			if err != nil {
				t.Fatal(err)
			}
			defer server.Close()
			c := New()
			first, err := c.Snapshot()
			if err != nil {
				t.Fatal(err)
			}
			row := findOwn(first, addr)
			exe, err := os.Executable()
			if err != nil {
				t.Fatal(err)
			}
			if row == nil || row.Scope != "loopback" || row.Adapter == "" || row.Process != filepath.Base(exe) ||
				row.Started <= 0 || row.Started > first.Time || row.RAM == nil || *row.RAM <= 0 || row.CPU != nil {
				t.Fatalf("own listener %v not captured correctly: %+v", network, row)
			}
			if row.Connections == nil || *row.Connections != 1 || row.TreeConnections == nil || *row.TreeConnections < 2 ||
				row.TreeSize < 1 || len(row.TreePIDs) != row.TreeSize || row.TreePIDs[0] != os.Getpid() ||
				len(row.TreeStarted) != row.TreeSize || row.TreeStarted[0] != row.Started ||
				row.TreeThreads == nil || *row.TreeThreads < 1 || row.TreeHandles == nil || *row.TreeHandles < 1 ||
				row.TreeRAM == nil || *row.TreeRAM < *row.RAM || row.TreeCPU != nil {
				t.Fatalf("missing loopback socket or process-tree accounting: %+v", row)
			}
			raw, err := json.Marshal(row)
			if err != nil || strings.Contains(string(raw), ":\\\\") || strings.Contains(string(raw), "\"cpu\"") {
				t.Fatal("unexpected process metadata")
			}
			row.Process = "mutated"
			*row.RAM = -1
			*row.TreeRAM = -1
			*row.TreeConnections, *row.Connections = -1, -1
			*row.TreeThreads, *row.TreeHandles = -1, -1
			row.TreePIDs[0] = -1
			row.TreeStarted[0] = -1
			var readers sync.WaitGroup
			for range 6 {
				readers.Go(func() {
					cached, err := c.Snapshot()
					got := findOwn(cached, addr)
					if err != nil || got == nil || cached.Time != first.Time || got.Process == "mutated" || *got.RAM < 0 ||
						*got.TreeThreads < 1 || *got.TreeHandles < 1 ||
						got.TreeStarted[0] != got.Started ||
						*got.TreeRAM < 0 || *got.TreeConnections < 2 || *got.Connections != 1 || got.TreePIDs[0] != os.Getpid() {
						t.Error("snapshot cache leaked caller mutations")
					}
				})
			}
			readers.Wait()
			time.Sleep(280 * time.Millisecond)
			second, err := c.Refresh()
			got := findOwn(second, addr)
			if err != nil || got == nil || got.Started != row.Started || got.CPU == nil || *got.CPU < 0 || *got.CPU > 100 ||
				got.TreeCPU == nil || *got.TreeCPU < *got.CPU || *got.TreeCPU > 100 {
				t.Fatal("missing second process sample")
			}
			if err := ln.Close(); err != nil {
				t.Fatal(err)
			}
			closed, err := c.Refresh()
			if err != nil || findOwn(closed, addr) != nil {
				t.Fatal("refresh served stale listener")
			}
		})
	}
}
