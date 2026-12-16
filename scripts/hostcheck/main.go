// Test the packaged binary next to an existing installation. All writes go to
// a private temporary directory. Do not copy device rules or app logs.
package main

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"time"
)

const original = "127.0.0.1:9610"

var client = &http.Client{Timeout: 9 * time.Second, Transport: &http.Transport{}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func check(ok bool, msg string) {
	if !ok {
		panic(msg)
	}
}
func must(err error) {
	if err != nil {
		panic(err)
	}
}
func get(addr, path string, result any) {
	for tries := 0; ; tries++ {
		r, err := client.Get("http://" + addr + "/api/" + path)
		must(err)
		if r.StatusCode == 503 && tries < 60 {
			r.Body.Close()
			time.Sleep(250 * time.Millisecond)
			continue
		}
		defer r.Body.Close()
		check(r.StatusCode == 200, path+" "+r.Status)
		check(json.NewDecoder(io.LimitReader(r.Body, 32<<20)).Decode(result) == nil, "invalid "+path)
		return
	}
}

type Snapshot struct {
	Persistent bool
	Live       struct {
		Time   int64
		System struct {
			Platform, Architecture       string
			Values                       map[string]float64
			Model, Manufacturer, Chassis string
			Modules                      []struct{ Type, FormFactor string }
			Drives                       []struct {
				Bus      string
				Capacity float64
			}
			UnifiedMemory bool
		}
		GPUs []struct{ Index int }
	}
}

func snapshot(addr string) Snapshot {
	var s Snapshot
	get(addr, "snapshot?range=5m", &s)
	check(s.Persistent && s.Live.Time > 0 && s.Live.System.Platform == runtime.GOOS && s.Live.System.Architecture == runtime.GOARCH, "snapshot unavailable")
	return s
}

type Point struct {
	T int64
	V map[string]*float64
}

func replay(addr string, t int64, gpu string) Point {
	var r struct{ Sample Point }
	get(addr, fmt.Sprintf("replay?t=%d&gpu=%s", t, gpu), &r)
	check(r.Sample.T == t, "replay timestamp changed")
	return r.Sample
}
func compare(want, got Point) {
	check(want.T == got.T && want.T > 0, "replayed timestamp changed")
	check(want.V["cpu"] != nil || want.V["ram"] != nil, "no host metrics in reference sample")
	for _, metric := range []string{"cpu", "gpu", "ram"} {
		a, have := want.V[metric]
		b, ok := got.V[metric]
		check(have == ok && (!have || a != nil && b != nil && *a == *b), "replayed value missing or changed: "+metric)
	}
}

type totals struct{ CPUSamples, GPUSamples int }
type reviewDay struct {
	Date  string
	Stats totals
}

func review(addr, gpu string) []reviewDay {
	var result struct{ Days []reviewDay }
	get(addr, "review?gpu="+gpu, &result)
	check(len(result.Days) == 14, "missing daily history")
	for i, d := range result.Days {
		_, err := time.Parse("2006-01-02", d.Date)
		check(err == nil && (i == 0 || d.Date > result.Days[i-1].Date), "invalid review calendar")
	}
	return result.Days
}

// Today's aggregate is still changing. The oldest date can roll off at midnight.
func checkReview(before, after []reviewDay) int {
	check(len(before) >= 2 && len(before) == len(after), "unexpected number of review days")
	check(after[0].Date == before[0].Date || after[0].Date == before[1].Date, "unexpected calendar shift")
	count := 0
	for _, d := range before[:len(before)-1] {
		if d.Date < after[0].Date {
			continue
		}
		match := false
		for _, restored := range after {
			if d.Date == restored.Date {
				check(d.Stats == restored.Stats, "historical CPU/GPU counts changed")
				match = true
				if d.Stats.CPUSamples > 0 || d.Stats.GPUSamples > 0 {
					count++
				}
				break
			}
		}
		check(match, "missing historical day")
	}
	return count
}

// Compare the stopped instance's data before running the restored instance.
// This is independent of the archive's own inventory and manifest checks.
func digest(path string) [sha256.Size]byte {
	info, err := os.Lstat(path)
	must(err)
	check(info.Mode().IsRegular(), "expected regular history file")
	f, err := os.Open(path)
	must(err)
	defer f.Close()
	hash := sha256.New()
	n, err := io.Copy(hash, f)
	must(err)
	check(n == info.Size(), "history changed during verification")
	return [sha256.Size]byte(hash.Sum(nil))
}

func checkRestore(src, dst string) int {
	files, err := os.ReadDir(src)
	must(err)
	n := 0
	for _, f := range files {
		name := f.Name()
		if !historyFile.MatchString(name) && name != ".pulse-health-v1.json" && name != ".pulse-devices-v1.json" && name != ".pulse-device-events-v1.json" {
			continue
		}
		check(digest(filepath.Join(src, name)) == digest(filepath.Join(dst, name)), "restored file changed")
		n++
	}
	check(n > 0, "no files checked after restore")
	return n
}

func copyLog(src, dst string) {
	f, err := os.Open(src)
	must(err)
	defer f.Close()
	info, err := f.Stat()
	must(err)
	o, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	must(err)
	defer o.Close()
	_, err = io.CopyN(o, f, info.Size())
	must(err)
}

var historyFile = regexp.MustCompile("^[0-9]{8}(-[0-9]{2}[.]pulse|[.]pulse-(30s|5m|1h))-v1[.]jsonl$")

func history(dir string) int {
	var source string
	switch runtime.GOOS {
	case "windows":
		source = filepath.Join(os.Getenv("ProgramData"), "PulseMonitor", "history")
	case "darwin":
		home, err := os.UserConfigDir()
		must(err)
		source = filepath.Join(home, "Pulse", "history")
	default:
		panic("unsupported host")
	}
	files, err := os.ReadDir(source)
	must(err)
	n := 0
	for _, f := range files {
		if f.Type().IsRegular() && historyFile.MatchString(f.Name()) {
			copyLog(filepath.Join(source, f.Name()), filepath.Join(dir, f.Name()))
			n++
		}
	}
	check(n > 0, "empty history copy")
	return n
}

// A fixture in the temporary binary directory exposes aggregate counts only.
// Never reuse a user's apps.json, probe a real workload or bind a LAN socket.
func taskFixture(bin string) func() {
	exe, err := os.Executable()
	must(err)
	check(filepath.Dir(exe) == filepath.Dir(bin) && filepath.Base(bin) == "pulse"+filepath.Ext(exe), "expected an isolated binary")
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	must(err)
	port := ln.Addr().(*net.TCPAddr).Port
	rules, err := json.Marshal([]map[string]any{{"address": "127.0.0.1", "port": port, "monitor": "comfyui", "process": filepath.Base(exe), "name": "Pulse fixture", "protocol": "http"}})
	must(err)
	path := filepath.Join(filepath.Dir(bin), "apps.json")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	must(err)
	_, err = f.Write(rules)
	must(err)
	must(f.Close())
	mux := http.NewServeMux()
	mux.HandleFunc("GET /prompt", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, `{"exec_info":{"queue_remaining":0}}`)
	})
	server := http.Server{Handler: mux, ReadTimeout: 2 * time.Second, WriteTimeout: 2 * time.Second}
	go server.Serve(ln)
	return func() { server.Close(); must(os.Remove(path)) }
}

type tasks struct {
	Time, At int64
	Partial  bool
	Current  []struct {
		PID                     int
		Adapter, Source, Status string
		Work                    *struct{ Remaining *int }
	}
	Recent []json.RawMessage
}

func checkTasks(addr string) {
	for attempt := 0; attempt < 3; attempt++ {
		if attempt > 0 {
			time.Sleep(4100 * time.Millisecond)
		}
		var report tasks
		get(addr, "tasks", &report)
		check(report.Time > 0 && report.Current != nil && report.Recent != nil, "invalid task response")
		if report.At <= 0 || report.At > report.Time || report.Time-report.At > 12000 {
			continue
		}
		for _, row := range report.Current {
			if row.PID != os.Getpid() {
				continue
			}
			check(row.Adapter == "comfyui" && row.Source == "native", "wrong fixture process")
			if report.Partial {
				check(row.Status == "unverified" && row.Work == nil, "unverified work exposed")
				if attempt == 2 {
					fmt.Print("Task fixture: partial, unverified, no counts; ")
					return
				}
				break
			}
			if row.Status == "pending" {
				break
			}
			check(row.Status == "reported" && row.Work != nil && row.Work.Remaining != nil && *row.Work.Remaining == 0, "missing aggregate fixture")
			fmt.Print("Task fixture: 0 remaining; ")
			return
		}
	}
	check(false, "no fresh task sample with fixture process")
}

// Only historical builds omit checks. Unknown versions retain all current gates.
func hasTasks(version string) bool     { return version != "7.3.0-organic" }
func hasMigration(version string) bool { return hasTasks(version) && version != "7.4.0-organic" }

func audit(addr, gpu, version string, s Snapshot, restarted bool) {
	sys := s.Live.System
	withCapacity, withType := 0, 0
	for _, d := range sys.Drives {
		check(d.Capacity >= 0, "invalid drive capacity")
		if d.Capacity > 0 {
			withCapacity++
		}
	}
	for _, m := range sys.Modules {
		if m.Type != "" || m.FormFactor != "" {
			withType++
		}
	}
	fmt.Printf("Inventory: model=%v, chassis=%v, unified=%v, DIMM info=%d/%d, drive capacities=%d/%d; ", sys.Model != "", sys.Chassis != "", sys.UnifiedMemory, withType, len(sys.Modules), withCapacity, len(sys.Drives))
	// Exercise the same range/card cache as the local request. A forwarded
	// request must not inherit local-only fields from a previous response.
	req, err := http.NewRequest("GET", "http://"+addr+"/api/snapshot?range=5m", nil)
	must(err)
	req.Header.Set("Via", "1.1 local-test")
	res, err := client.Do(req)
	must(err)
	defer res.Body.Close()
	check(res.StatusCode == 200, "missing visitor snapshot")
	var remote Snapshot
	must(json.NewDecoder(io.LimitReader(res.Body, 32<<20)).Decode(&remote))
	r := remote.Live.System
	check(r.Platform == sys.Platform && r.Manufacturer == "" && (r.Platform != "windows" || (r.Model == "" && r.Chassis == "")), "unexpected shared inventory")
	for _, d := range r.Drives {
		check(d.Capacity == 0 && d.Bus == "", "shared drive inventory")
	}
	for _, m := range r.Modules {
		check(m.Type == "" && m.FormFactor == "", "shared module inventory")
	}
	var health struct {
		Time                    int64
		Profiles, Events, Parts []json.RawMessage
	}
	get(addr, "diagnostics?gpu="+gpu, &health)
	check(health.Time >= s.Live.Time && health.Profiles != nil && health.Events != nil && health.Parts != nil, "invalid diagnostic report")
	var today struct {
		Date   string
		Apps   []struct{ ObservedSec, ActiveSec float64 }
		Issues []json.RawMessage
	}
	get(addr, "apps/today", &today)
	check(today.Date != "" && today.Apps != nil && today.Issues != nil, "invalid service report")
	for _, a := range today.Apps {
		check(a.ActiveSec >= 0 && a.ActiveSec <= a.ObservedSec, "invalid coverage")
	}
	fmt.Printf("Diagnostics: %d profiles, %d events, %d parts, %d services; ", len(health.Profiles), len(health.Events), len(health.Parts), len(today.Apps))
	var apps struct {
		Local     bool
		Listeners []json.RawMessage
	}
	get(addr, "apps", &apps)
	check(apps.Local && apps.Listeners != nil, "missing application inventory")
	if hasTasks(version) {
		checkTasks(addr)
	}
	if hasMigration(version) {
		var updates struct{ State string }
		get(addr, "updates", &updates)
		check(updates.State == "disabled", "automatic checks must be opt-in")
	}
	var devices struct {
		CanManage bool
		Devices   []struct {
			Address       string
			Apps, History bool
			Live          *struct{ Time int64 }
		}
	}
	get(addr, "devices", &devices)
	check(devices.CanManage && devices.Devices != nil, "unexpected device rules")
	var nearby struct {
		Enabled    bool
		Status     string
		Candidates []json.RawMessage
	}
	get(addr, "devices/discovery", &nearby)
	check(!nearby.Enabled && nearby.Status == "disabled" && len(nearby.Candidates) == 0, "discovery must be opt-in")
	var log struct {
		Events  []struct{ Address, Kind string }
		Warning string
	}
	get(addr, "devices/events", &log)
	check(log.Warning == "" && log.Events != nil, "timeline unavailable")
	if len(os.Args) == 3 {
		check(len(devices.Devices) == 0 && len(log.Events) == 0, "unexpected configured peer")
		return
	}
	check(len(devices.Devices) == 1, "missing temporary peer")
	p := devices.Devices[0]
	check(p.Address == os.Args[3]+":9610" && !p.Apps && !p.History && p.Live != nil && p.Live.Time > 0, "peer snapshot not available")
	check(len(log.Events) > 0 && log.Events[len(log.Events)-1].Kind == "online", "missing initial connection")
	for _, e := range log.Events {
		check(e.Address == p.Address, "unrelated event")
	}
	if restarted {
		check(len(log.Events) >= 2 && log.Events[0].Kind == "gap", "missing restart boundary")
	}
	fmt.Printf("Peer online, %d events; ", len(log.Events))
}

type reference struct {
	point   Point
	days    []reviewDay
	gpus    int
	unified bool
}

func session(bin, dir, version, gpu string, ref reference, prior Point, restarted bool) Point {
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	must(err)
	addr := l.Addr().String()
	must(l.Close())
	ctx, cancel := context.WithTimeout(context.Background(), 75*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, bin, "-listen", addr, "-data", dir, "-sensors=false", "-no-open")
	cmd.Dir = dir
	out, err := cmd.StdoutPipe()
	must(err)
	must(cmd.Start())
	defer func() { cmd.Process.Kill(); cmd.Wait() }()
	line := bufio.NewScanner(out)
	check(line.Scan() && line.Text() == "Pulse "+version+" "+addr, "unexpected startup")
	var status struct{ App, Version string }
	get(addr, "health", &status)
	check(status.App == "pulse" && status.Version == version, "wrong version")
	live := snapshot(addr)
	check(live.Live.Time > prior.T, "new sample missing")
	compare(ref.point, replay(addr, ref.point.T, gpu))
	if restarted {
		compare(prior, replay(addr, prior.T, gpu))
	}
	// Let the async drive inventory and a second application sample arrive.
	time.Sleep(6500 * time.Millisecond)
	fresh := snapshot(addr)
	check(fresh.Live.Time > live.Live.Time, "no sampling progress")
	check(len(fresh.Live.GPUs) == ref.gpus && fresh.Live.System.UnifiedMemory == ref.unified, "GPU count or memory architecture changed")
	matched := checkReview(ref.days, review(addr, gpu))
	fmt.Printf("Old sample OK, %d populated prior days matched; ", matched)
	audit(addr, gpu, version, fresh, restarted)
	return replay(addr, fresh.Live.Time, gpu)
}
func main() {
	check(len(os.Args) == 3 || len(os.Args) == 4, "usage: check <isolated Pulse binary> <release> [authorized peer IPv4]")
	bin, err := filepath.Abs(os.Args[1])
	must(err)
	base, err := os.MkdirTemp("", "pulse-check-")
	must(err)
	defer os.RemoveAll(base)
	base, err = filepath.EvalSymlinks(base)
	must(err)
	dir := filepath.Join(base, "history")
	must(os.Mkdir(dir, 0700))
	live := snapshot(original)
	gpu := "0"
	if len(live.Live.GPUs) > 0 {
		gpu = strconv.Itoa(live.Live.GPUs[0].Index)
	}
	baseline := replay(original, live.Live.Time, gpu)
	ref := reference{baseline, review(original, gpu), len(live.Live.GPUs), live.Live.System.UnifiedMemory}
	n := history(dir)
	if hasTasks(os.Args[2]) {
		removeFixture := taskFixture(bin)
		defer removeFixture()
	}
	if len(os.Args) == 4 {
		ip, err := netip.ParseAddr(os.Args[3])
		check(err == nil && ip.Is4() && ip.IsPrivate(), "peer must be a private IPv4 address")
		data, err := json.Marshal([]map[string]string{{"address": ip.String() + ":9610"}})
		must(err)
		must(os.WriteFile(filepath.Join(dir, ".pulse-devices-v1.json"), data, 0600))
	}
	first := session(bin, dir, os.Args[2], gpu, ref, baseline, false)
	restored := dir
	if hasMigration(os.Args[2]) {
		backup := filepath.Join(base, "backup")
		restored = filepath.Join(base, "restored")
		for _, args := range [][]string{{"-data", dir, "-backup-to", backup}, {"-restore-from", backup, "-data", restored}} {
			ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
			cmd := exec.CommandContext(ctx, bin, args...)
			cmd.Dir = base
			err := cmd.Run()
			cancel()
			must(err)
		}
		fmt.Printf("Migration OK, %d files identical; ", checkRestore(dir, restored))
	}
	second := session(bin, restored, os.Args[2], gpu, ref, first, true)
	check(snapshot(original).Live.Time > baseline.T, "installed service stalled")
	fmt.Printf("OK %s %s/%s: %d segments, %d GPUs, old sample %d, restart %d -> %d\n", os.Args[2], runtime.GOOS, runtime.GOARCH, n, len(live.Live.GPUs), baseline.T, first.T, second.T)
}
