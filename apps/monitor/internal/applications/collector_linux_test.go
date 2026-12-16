package applications

import (
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLinuxProcAddress(t *testing.T) {
	for field, want := range map[string]string{
		"0100007F:1F90":                         "127.0.0.1:8080",
		"00000000000000000000000001000000:0001": "[::1]:1",
		"0000000000000000FFFF00000100007F:FFFF": "127.0.0.1:65535",
	} {
		got, ok := procAddress(field)
		if !ok || got != netip.MustParseAddrPort(want) {
			t.Fatalf("%q decoded to %v", field, got)
		}
	}
	for _, field := range []string{"", "00:1111", "0100007F:0000", "FFFFFFFF:10000", "GGGGGGGG:0001"} {
		if _, ok := procAddress(field); ok {
			t.Fatalf("accepted %q", field)
		}
	}
}

func TestLinuxProcStat(t *testing.T) {
	at := time.Now()
	raw := "123 (python ) test) S 4 0 0 0 0 0 0 0 0 0 130 70 0 0 0 0 18 0 500 0 256"
	p, ok := procStat(raw, 1000, 100, at)
	if !ok || p.name != "python ) test" || p.threads != 18 || p.parent != 4 || p.started != 1005000 || p.clock.used != 20000000 || *p.ram != float64(os.Getpagesize())/4096 {
		t.Fatalf("invalid /proc/stat: %+v", p)
	}
	next, ok := procStat(strings.Replace(raw, "130 70", "330 70", 1), 1000, 100, at.Add(2*time.Second))
	if !ok || *next.clock.percent(p.clock, 4) != 25 {
		t.Fatal("CPU should be a percent of machine")
	}
	p.clock.created++
	if next.clock.percent(p.clock, 4) != nil {
		t.Fatal("did not detect PID reuse")
	}
	for _, bad := range []string{"", "123 ()", strings.Replace(raw, "130 70", "-130 70", 1)} {
		if _, ok := procStat(bad, 1000, 100, at); ok {
			t.Fatalf("accepted %q", bad)
		}
	}
}

func TestLinuxProcVisibility(t *testing.T) {
	root := t.TempDir()
	write := func(name, value string) {
		path := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(value), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("stat", "cpu 0 0 0\nbtime 1733000000\n")
	write("net/tcp", "sl local_address rem_address st tx_queue tr retrnsmt uid timeout inode\n"+
		"0: 00000000:1F90 00000000:0000 0A 0 0 0 0 0 333\n"+
		"1: 0100007F:1F90 0300007F:FF00 01 0 0 0 0 0 444\n"+
		"2: 0100007F:1F91 00000000:0000 0A 0 0 0 0 0 555\n")
	write("1/stat", "1 (host) S 0 0 0 0 0 0 0 0 0 0 150 50 0 0 0 0 8 0 100 0 256")
	write("2/stat", "2 (worker) S 1 0 0 0 0 0 0 0 0 0 150 50 0 0 0 0 8 0 102 0 256")
	if err := os.Mkdir(filepath.Join(root, "1/fd"), 0700); err != nil {
		t.Fatal(err)
	}
	for fd, ino := range map[string]string{"3": "333", "4": "444", "5": "444"} {
		if err := os.Symlink("socket:["+ino+"]", filepath.Join(root, "1/fd", fd)); err != nil {
			t.Fatal(err)
		}
	}
	s, _, err := linuxSnapshot(root, nil, time.Now())
	if err != nil || !s.Partial || len(s.Listeners) != 2 {
		t.Fatalf("unknown port lost: %+v %v", s, err)
	}
	app, unknown := s.Listeners[0], s.Listeners[1]
	if app.PID != 1 || app.CPU != nil || app.TreeSize != 2 || app.TreeHandles != nil || app.TreeThreads == nil || *app.TreeThreads != 16 || app.Connections == nil || *app.Connections != 1 || unknown.PID != 0 || unknown.Connections != nil {
		t.Fatalf("inconsistent counters: %+v", s)
	}
}
