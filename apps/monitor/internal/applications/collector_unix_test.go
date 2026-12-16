//go:build linux || darwin

package applications

import (
	"encoding/json"
	"net"
	"os"
	"strings"
	"testing"
	"time"
)

func TestCachedProcesses(t *testing.T) {
	c := New()
	if v := c.Processes(); v == nil || len(v) > 0 {
		t.Fatal("first call triggered an uncached scan")
	}
	cpu, ram := 0., 4.
	c.previous = map[int]process{2: {name: "server", ram: &ram}, 1: {name: "init", cpu: &cpu}}
	c.at = time.Now()
	procs := c.Processes()
	if len(procs) != 2 || procs[0].PID != 1 || procs[1].PID != 2 || procs[0].CPU == nil || *procs[0].CPU != 0 || procs[1].CPU != nil {
		t.Fatal("ordering or missing cpu")
	}
	*procs[0].CPU = 1
	*procs[1].RAM = 2
	if *c.Processes()[0].CPU != 0 || *c.Processes()[1].RAM != 4 {
		t.Fatal("mutable cache")
	}
	c.at = c.at.Add(-time.Minute)
	if len(c.Processes()) > 0 {
		t.Fatal("stale snapshot")
	}
}

func TestApplePassiveTables(t *testing.T) {
	data := []byte("1 0 200.0 1024 Wed Dec  9 01:02:03 2026 /private/server\n2 1 0.0 4096 Wed Dec  9 01:02:04 2026 helper process\n")
	table, complete := darwinProcesses(data, 4)
	if !complete || len(table) != 2 || table[1].name != "server" || table[2].name != "helper process" || *table[1].cpu != 50 || *table[1].ram != 1 {
		t.Fatal("ps output", table)
	}
	sockets := darwinSockets([]byte("p1\nf3\ntIPv4\nn*:9610\nTST=LISTEN\nf4\ntIPv4\nTST=ESTABLISHED\nn127.0.0.1:9610->192.168.255.7:51002\np2\nf9\ntIPv6\nn[::1]:8080\nTST=LISTEN\n"))
	if !sockets.mergeDarwinListeners([]byte("tcp4 0 0 *.9610 *.* LISTEN\ntcp6 0 0 ::1.8080 *.* LISTEN\ntcp4 0 0 127.0.0.1.9988 *.* LISTEN\n")) {
		t.Fatal("netstat")
	}
	report := sockets.report(table, time.Now())
	if !report.Partial || len(report.Listeners) != 3 {
		t.Fatalf("lost restricted listener: %+v", report)
	}
	v6, server, restricted := report.Listeners[0], report.Listeners[1], report.Listeners[2]
	if v6.Scope != "loopback" || v6.Address != "::1" || v6.PID != 2 || v6.CPU == nil || *v6.CPU != 0 {
		t.Fatalf("v6 %+v", v6)
	}
	if server.Scope != "all" || server.TreeSize != 2 || server.TreeThreads != nil || server.TreeHandles != nil || *server.Connections != 1 || *server.TreeRAM != 5 || *server.TreeCPU != 50 {
		t.Fatalf("tree %+v", server)
	}
	if restricted.PID != 0 || restricted.Process != "" || restricted.Connections != nil || restricted.TreeSize != 0 {
		t.Fatalf("invented owner: %+v", restricted)
	}
	encoded, _ := json.Marshal(report)
	if strings.Contains(string(encoded), "192.168.255.7") || strings.Contains(string(encoded), "/private/") {
		t.Fatal("leaked remote address or path")
	}
}

func TestAppleInvalidTables(t *testing.T) {
	if p, ok := darwinProcesses([]byte("1 0 NaN - Wed Dec 9 01:02:03 2026 test\ntruncated"), 10); ok || p[1].cpu != nil || p[1].ram != nil {
		t.Fatal("invalid ps values turned into valid readings")
	}
	s := darwinSockets([]byte("p4\nf9\ntIPv6\nn*:9000\nTST=LISTEN\nf10\ntIPv4\nn*:65536\nTST=LISTEN\n"))
	if !s.partial || len(s.listening) != 1 || s.listening[0].addr.String() != "::" {
		t.Fatal("invalid lsof fields accepted")
	}
}

func TestSystemListener(t *testing.T) {
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	port := ln.Addr().(*net.TCPAddr).Port
	c := New()
	report, err := c.Snapshot()
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range report.Listeners {
		if r.Port != port || r.Address != "127.0.0.1" {
			continue
		}
		if r.PID != os.Getpid() || r.Scope != "loopback" || r.Process == "" || r.Started <= 0 || r.RAM == nil || r.TreeSize < 1 {
			t.Fatalf("incorrect local binding: %+v", r)
		}
		for _, p := range c.Processes() {
			if p.PID == r.PID && p.Name == r.Process {
				return
			}
		}
		t.Fatal("process table not published for listener")
	}
	t.Fatal("could not discover test server")
}
