package applications

import (
	"encoding/binary"
	"encoding/json"
	"net/netip"
	"os"
	"slices"
	"strings"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

func TestNativeCountersMatchOwnProcess(t *testing.T) {
	pid := os.Getpid()
	var created, exit, kernel, user windows.Filetime
	if err := windows.GetProcessTimes(windows.CurrentProcess(), &created, &exit, &kernel, &user); err != nil {
		t.Fatal(err)
	}
	table, err := processTable([]Listener{{PID: pid}}, nil, time.Now(), nil)
	if err != nil {
		t.Fatal(err)
	}
	p := table[pid]
	if p.clock.created != ticks(created) || p.started != created.Nanoseconds()/1e6 ||
		p.clock.used < ticks(kernel)+ticks(user) || p.ram == nil || *p.ram <= 0 || p.cpu != nil || p.name == "" {
		t.Fatalf("invalid counters for current process: %+v", p)
	}
}

func TestProtectedProcessAccounting(t *testing.T) {
	// PID 4 is the Windows System process. Unlike our own test process,
	// opening it for individual queries is commonly denied.
	const pid = 4
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err == nil {
		windows.CloseHandle(h)
		t.Skip("current token can open the system process")
	}
	if err != windows.ERROR_ACCESS_DENIED {
		t.Skip("no protected system process to compare")
	}
	table, err := processTable([]Listener{{PID: pid}}, nil, time.Now(), nil)
	if err != nil {
		t.Fatal(err)
	}
	p := table[pid]
	if p.started <= 0 || p.ram == nil || p.name == "" {
		t.Fatalf("missing native accounting after access denied: %+v", p)
	}
	time.Sleep(280 * time.Millisecond)
	next, err := processTable([]Listener{{PID: pid}}, table, time.Now(), nil)
	if err != nil || next[pid].started != p.started || next[pid].cpu == nil || *next[pid].cpu < 0 || *next[pid].cpu > 100 {
		t.Fatalf("missing second CPU sample after access denied: %+v, %v", next[pid], err)
	}
}

func TestProcessTableWithoutIndividualHandles(t *testing.T) {
	const header = int(unsafe.Sizeof(windows.SYSTEM_PROCESS_INFORMATION{}))
	const stride = header + 96
	now := time.Now()
	created := now.Add(-time.Hour)
	buf := make([]byte, stride*3)
	for i := range 3 {
		row := (*windows.SYSTEM_PROCESS_INFORMATION)(unsafe.Pointer(&buf[i*stride]))
		if i != 2 {
			row.NextEntryOffset = uint32(stride)
		}
		row.UniqueProcessID = uintptr(300 + i)
		row.InheritedFromUniqueProcessID = 299
		if i == 2 {
			row.CreateTime = int64(ticks(windows.NsecToFiletime(now.Add(time.Second).UnixNano())))
		} else {
			row.CreateTime = int64(ticks(windows.NsecToFiletime(created.UnixNano())))
		}
		row.KernelTime, row.UserTime = 100, 200
		row.NumberOfThreads, row.HandleCount = 9, 600
		row.WorkingSetSize = 123 << 20
		image := "C:\\private\\worker.exe"
		if i == 1 {
			image = "ffmpeg.exe"
		}
		img, err := windows.UTF16FromString(image)
		if err != nil {
			t.Fatal(err)
		}
		row.ImageName.Buffer = (*uint16)(unsafe.Pointer(&buf[i*stride+header]))
		row.ImageName.Length = uint16((len(img) - 1) * 2)
		row.ImageName.MaximumLength = uint16(len(img) * 2)
		copy(unsafe.Slice(row.ImageName.Buffer, len(img)), img)
	}
	read := func() (map[int]process, error) {
		return parseProcessTable(buf, map[int]bool{300: true, 302: true}, nil, now, now, nil)
	}
	table, err := read()
	if err != nil || len(table) != 2 || table[302].started != 0 {
		t.Fatalf("accepted a new owner after the listener snapshot: %v", err)
	}
	root := table[300]
	if root.name != "worker.exe" || root.parent != 299 || root.started != created.UnixMilli() ||
		root.threads != 9 || root.handles != 600 ||
		root.ram == nil || *root.ram != 123 || root.clock.used != 300 || root.cpu != nil ||
		table[301].name != "" || table[301].taskAdapter != "" {
		t.Fatal("incorrect root metadata or unneeded descendant name retained", table)
	}
	opted, err := parseProcessTable(buf, nil, nil, now, now, map[string]bool{"ffmpeg": true})
	if err != nil || opted[301].taskAdapter != "ffmpeg" || opted[301].name != "" || opted[300].taskAdapter != "" {
		t.Fatal("expected only the authorized non-listener adapter")
	}
	row := (*windows.SYSTEM_PROCESS_INFORMATION)(unsafe.Pointer(&buf[0]))
	row.ImageName.Buffer = (*uint16)(unsafe.Pointer(&buf[stride+header]))
	table, err = read()
	if err != nil || table[300].name != "" {
		t.Fatal("accepted image name from a different process")
	}
	for _, offset := range []uint32{1, uint32(header - 1), uint32(header + 1), uint32(len(buf)), ^uint32(0)} {
		row.NextEntryOffset = offset
		if _, err := read(); err == nil {
			t.Errorf("accepted invalid offset %d", offset)
		}
	}
}

func TestProcessTreesAndPrivacy(t *testing.T) {
	cpu, ram := 8.5, 12.75
	proc := func(parent int, created uint64) process {
		return process{parent: parent, started: int64(created), clock: usage{created: created}, cpu: &cpu, ram: &ram, threads: 2, handles: 7}
	}
	table := map[int]process{
		4:  proc(0, 1),
		10: proc(4, 111),
		21: proc(10, 120),
		30: proc(21, 130),
		40: proc(10, 110), // old child of a previous owner of PID 10
		50: proc(40, 140),
		60: proc(10, 120),
		70: proc(80, 180), // malformed cycle with equal creation times
		80: proc(70, 180),
	}
	rows := []Listener{{PID: 10, Port: 8001}, {PID: 10, Port: 8002}, {PID: 4}, {PID: 70}, {PID: 99}}
	attachTrees(rows, table, map[int]int{10: 1, 21: 3, 30: 4, 40: 90})
	for _, row := range rows[:2] {
		if !slices.Equal(row.TreePIDs, []int{10, 21, 30, 60}) || row.TreeSize != 4 ||
			!slices.Equal(row.TreeStarted, []int64{111, 120, 130, 120}) ||
			row.TreeThreads == nil || *row.TreeThreads != 8 || row.TreeHandles == nil || *row.TreeHandles != 28 ||
			row.TreeConnections == nil || *row.TreeConnections != 8 || row.TreeRAM == nil || *row.TreeRAM != 51 ||
			row.TreeCPU == nil || *row.TreeCPU != 34 {
			t.Fatalf("invalid totals or PID reuse: %+v", row)
		}
		raw, err := json.Marshal(row)
		if err != nil || strings.Contains(strings.ToLower(string(raw)), "treepid") || strings.Contains(string(raw), "[") {
			t.Fatal("private process IDs in listener JSON", string(raw))
		}
	}
	if rows[2].TreeSize != 0 || rows[3].TreeSize != 2 || rows[4].TreeSize != 0 {
		t.Fatal("system process, cycle or vanished PID expanded incorrectly", rows)
	}
	table[21] = process{parent: 10, clock: usage{created: 120}}
	partial := []Listener{{PID: 10}}
	attachTrees(partial, table, nil)
	if partial[0].TreeSize != 4 || partial[0].TreeCPU != nil || partial[0].TreeRAM != nil || partial[0].TreeConnections != nil {
		t.Fatal("incomplete counters presented as totals", partial)
	}
}

func TestConnectionStatesAndBinding(t *testing.T) {
	le, be := binary.LittleEndian, binary.BigEndian
	v4 := make([]byte, 4+5*24)
	le.PutUint32(v4, 5)
	for i, state := range []uint32{2, 5, 5, 3, 11} {
		row := v4[4+i*24:]
		le.PutUint32(row, state)
		copy(row[4:], []byte{127, 0, 0, 1})
		be.PutUint16(row[8:], 8080)
		le.PutUint32(row[20:], 42)
	}
	established := map[endpoint]int{}
	listen, err := parseTCP(v4, false, established)
	if err != nil || len(listen) != 1 || established[listen[0]] != 2 {
		t.Fatal("only established sockets should contribute", listen, established)
	}
	addr := netip.MustParseAddr
	established[endpoint{addr("127.0.0.2"), 8080, 42}] = 3
	established[endpoint{addr("127.0.0.3"), 8080, 44}] = 1
	established[endpoint{addr("::1"), 8080, 42}] = 4
	established[endpoint{addr("127.0.0.1"), 12345, 42}] = 10
	rows := []Listener{
		{Address: "127.0.0.1", Port: 8080, PID: 42},
		{Address: "0.0.0.0", Port: 8080, PID: 42},
		{Address: "::", Port: 8080, PID: 42},
		{Address: "::", Port: 8080, PID: 44},
		{Address: "0.0.0.0", Port: 8080, PID: 45},
	}
	owners := countConnections(rows, established, nil)
	for i, want := range []int{2, 3, 4, 1, 0} {
		if rows[i].Connections == nil || *rows[i].Connections != want {
			t.Fatalf("binding %d expected %d, got %+v", i, want, rows[i])
		}
	}
	if owners[42] != 19 || owners[44] != 1 {
		t.Fatal("per-process count should include outbound sockets", owners)
	}
}
