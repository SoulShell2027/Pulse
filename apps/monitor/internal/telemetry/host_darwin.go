package telemetry

import (
	"bytes"
	"context"
	"errors"
	"flag"
	"io"
	"maps"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/unix"
)

var applePowerFile = flag.String("powermetrics-file", "", "macOS: absolute path to a fresh local text sample from powermetrics")

type Reader struct {
	wireless                map[string]bool
	host, brand, model      string
	total                   float64
	enabled, unified        bool
	threads                 int
	classes                 []string
	performance, efficiency uint32
	boot                    int64
	mach                    *appleMach
	thermal                 *appleThermal
	previous                []appleCPUTicks
	last                    time.Time
	drives                  map[int]appleIO
	network                 map[int]appleIF
	health                  healthArchive
}

func New() *Reader { return NewWithSensors(true, false) }

func NewWithSensors(enabled, _ bool) *Reader {
	r := &Reader{enabled: enabled, mach: openMach(), threads: runtime.NumCPU()}
	r.host, _ = os.Hostname()
	r.brand, _ = unix.Sysctl("machdep.cpu.brand_string")
	r.model, _ = unix.Sysctl("hw.model")
	r.unified = strings.HasPrefix(r.brand, "Apple ") && (runtime.GOARCH == "arm64" || appleTranslated())
	if n, err := unix.SysctlUint64("hw.memsize"); err == nil {
		r.total = float64(n) / GiB
	}
	if boot, err := unix.SysctlTimeval("kern.boottime"); err == nil {
		r.boot = boot.Sec
	}
	if enabled {
		r.thermal = openThermal()
	}
	if r.unified {
		r.performance, r.efficiency = applePerformanceLevels(r.threads)
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		r.classes = appleClasses(appleCommand(ctx, "/usr/sbin/ioreg", "-p", "IODeviceTree", "-r", "-n", "cpus", "-d", "2", "-l", "-w", "0"), r.threads)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	r.wireless = appleWirelessPorts(appleCommand(ctx, "/usr/sbin/networksetup", "-listallhardwareports"))
	return r
}

// Core counts can still be shown when the IORegistry device tree is
// hidden. The totals alone must not be used to infer per-core labels.
func applePerformanceLevels(threads int) (uint32, uint32) {
	levels, err := unix.SysctlUint32("hw.nperflevels")
	if err != nil || levels != 2 {
		return 0, 0
	}
	var p, e uint32
	for i := range levels {
		key := "hw.perflevel" + strconv.Itoa(int(i)) + "."
		n, err := unix.SysctlUint32(key + "physicalcpu")
		if err != nil || n == 0 || n > uint32(threads) {
			return 0, 0
		}
		name, _ := unix.Sysctl(key + "name")
		switch strings.ToLower(name) {
		case "performance":
			p = n
		case "efficiency":
			e = n
		}
	}
	if p+e != uint32(threads) || p == 0 || e == 0 {
		return 0, 0
	}
	return p, e
}

func appleTranslated() bool {
	n, err := unix.SysctlUint32("sysctl.proc_translated")
	return err == nil && n == 1
}

func (r *Reader) Close() {
	r.health.close()
	r.mach.close()
	r.thermal.close()
}

// System utilities are fixed paths with fixed arguments. Bound both the
// collected output and the wall time, never return a partial property list.
type appleOutput struct{ buf bytes.Buffer }

func (b *appleOutput) Write(p []byte) (int, error) {
	if len(p) > 2*MiB-b.buf.Len() {
		return 0, io.ErrShortBuffer
	}
	return b.buf.Write(p)
}
func appleCommand(ctx context.Context, name string, args ...string) string {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Env = []string{"LC_ALL=C", "PATH=/usr/bin:/usr/sbin:/bin:/sbin"}
	cmd.WaitDelay = 100 * time.Millisecond
	var b appleOutput
	cmd.Stdout = &b
	if cmd.Run() != nil {
		return ""
	}
	return b.buf.String()
}

func (r *Reader) Read() Snapshot {
	now := time.Now()
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	sys := System{
		Name: r.host, CPU: r.brand, Threads: r.threads, Total: r.total, Values: Metrics{}, Disks: []Disk{},
		Platform: "darwin", Architecture: runtime.GOARCH, Model: r.model, UnifiedMemory: r.unified,
		SensorSource: "macos", SensorStatus: "limited",
		Capabilities: map[string]string{
			"cpu": "unavailable", "memory": "unavailable", "network": "unavailable",
			"disk": "unavailable", "gpu": "unavailable", "power": "permission", "thermal": "unavailable",
			"temperature": "unsupported", "fan": "unsupported", "ane": "unsupported",
		},
	}
	if r.unified {
		sys.Capabilities["ane"] = "permission"
		if r.performance > 0 && r.efficiency > 0 {
			sys.Values["pCores"] = float64(r.performance)
			sys.Values["eCores"] = float64(r.efficiency)
		}
	}
	if r.boot > 0 {
		sys.Uptime = max(0, now.Unix()-r.boot)
	}
	ticks := r.mach.ticks()
	appleCoreLoads(&sys, r.previous, ticks, r.classes)
	r.previous = ticks
	if len(ticks) == 0 {
		appleCPUFallback(appleCommand(ctx, "/usr/bin/top", "-l", "2", "-s", "1", "-n", "0"), sys.Values)
	}
	if _, ok := sys.Values["cpu"]; ok {
		sys.Capabilities["cpu"] = "available"
	}
	if !r.mach.memory(&sys) {
		appleVMStat(&sys, appleCommand(ctx, "/usr/bin/vm_stat"), uint64(os.Getpagesize()))
	}
	if _, ok := sys.Values["ram"]; ok {
		sys.Capabilities["memory"] = "available"
	}
	// sysctl reports dispatch flags, not XNU's internal pressure enum.
	if n, err := unix.SysctlUint32("kern.memorystatus_vm_pressure_level"); err == nil {
		sys.MemoryPressure = map[uint32]string{1: "normal", 2: "warning", 4: "critical"}[n]
	}
	r.readInterfaces(&sys, now)
	r.readStorage(ctx, &sys, now)
	r.last = now
	info := appleCommand(ctx, "/usr/sbin/ioreg", "-r", "-c", "IOAccelerator", "-d", "1", "-l", "-w", "0")
	gpus := appleGPUInfo(info, sys.CPU, sys.UnifiedMemory)
	if len(gpus) == 0 && r.unified {
		// Some AGX drivers expose topology without the IOAccelerator class.
		info = appleCommand(ctx, "/usr/sbin/ioreg", "-r", "-c", "AGXAccelerator", "-d", "1", "-l", "-w", "0")
		gpus = appleGPUInfo(info, sys.CPU, sys.UnifiedMemory)
	}
	if len(gpus) == 0 && r.unified {
		gpus = append(gpus, GPU{Name: sys.CPU + " GPU", Unified: true, Values: Metrics{}})
	}
	if gpus == nil {
		gpus = []GPU{}
	}
	r.readPower(&sys, gpus)
	for _, g := range gpus {
		if _, ok := g.Values["gpu"]; ok {
			sys.Capabilities["gpu"] = "available"
		}
	}
	r.health.observe(&sys, gpus, now)
	return Snapshot{Time: now.UnixMilli(), System: sys, GPUs: gpus, Processes: []Process{}}
}

func (r *Reader) readStorage(ctx context.Context, s *System, now time.Time) {
	// The sealed macOS root and writable Data volume share APFS space.
	// List a single system capacity and directly mounted local volumes only.
	buf := make([]unix.Statfs_t, 256)
	n, err := unix.Getfsstat(buf, unix.MNT_NOWAIT)
	if err == nil {
		for _, fs := range buf[:min(n, len(buf))] {
			path := unix.ByteSliceToString(fs.Mntonname[:])
			if path != "/" && !strings.HasPrefix(path, "/Volumes/") {
				continue
			}
			if fs.Flags&unix.MNT_LOCAL == 0 || fs.Bsize == 0 || fs.Blocks == 0 || fs.Bavail > fs.Blocks {
				continue
			}
			unit := float64(fs.Bsize) / GiB
			s.Disks = append(s.Disks, Disk{Letter: path, Total: float64(fs.Blocks) * unit, Used: float64(fs.Blocks-fs.Bavail) * unit})
		}
	}
	table := appleCommand(ctx, "/usr/sbin/ioreg", "-r", "-c", "IOBlockStorageDriver", "-l", "-w", "0", "-d", "2")
	cur := appleDiskStats(table)
	sizes := appleMediaSizes(table)
	for _, id := range slices.Sorted(maps.Keys(cur)) {
		d := Drive{ID: id, Name: "disk" + strconv.Itoa(id), Capacity: sizes[id], Values: Metrics{}}
		if old, ok := r.drives[id]; ok {
			d.Values = appleDiskRates(cur[id], old, now.Sub(r.last).Seconds())
			for k, v := range d.Values {
				s.Values[k] += v
			}
		}
		s.Drives = append(s.Drives, d)
	}
	r.drives = cur
	if len(s.Disks) > 0 || len(s.Drives) > 0 {
		s.Capabilities["disk"] = "available"
	}
}

type appleIF struct {
	name  string
	data  unix.IfData64
	drops int32
}

// NET_RT_IFLIST2 is essential here. net.Interface's standard Darwin routing
// message only includes the low 32 bits of each counter.
func (r *Reader) readInterfaces(s *System, now time.Time) {
	cur := map[int]appleIF{}
	defer func() { r.network = cur }()
	data, err := syscall.RouteRIB(unix.NET_RT_IFLIST2, 0)
	if err != nil {
		return
	}
	links := map[int]unix.IfMsghdr2{}
	for len(data) >= 4 {
		var msg unix.IfMsghdr2
		if unsafe.Sizeof(msg) != unix.SizeofIfMsghdr2 {
			return
		}
		copy(unsafe.Slice((*byte)(unsafe.Pointer(&msg)), unsafe.Sizeof(msg)), data)
		if msg.Msglen < 4 || int(msg.Msglen) > len(data) {
			return
		}
		if msg.Type == unix.RTM_IFINFO2 && msg.Msglen >= unix.SizeofIfMsghdr2 {
			links[int(msg.Index)] = msg
		}
		data = data[msg.Msglen:]
	}
	adapters, _ := net.Interfaces()
	elapsed := now.Sub(r.last).Seconds()
	for _, nic := range adapters {
		// Exclude local and virtual interfaces (utun*, awdl*, bridges, etc.)
		// to avoid counting the same bytes twice.
		if !strings.HasPrefix(nic.Name, "en") || nic.Flags&net.FlagUp == 0 {
			continue
		}
		addrs, err := nic.Addrs()
		if err != nil || len(addrs) == 0 {
			continue
		}
		for _, addr := range addrs {
			if a, ok := addr.(*net.IPNet); ok && a.IP.To4() != nil && a.IP.IsGlobalUnicast() && s.IP == "" {
				s.IP = a.IP.String()
			}
		}
		link, ok := links[nic.Index]
		if !ok {
			continue
		}
		d := link.Data
		cur[nic.Index] = appleIF{nic.Name, d, link.Snd_drops}
		m := Metrics{"rxTotal": float64(d.Ibytes) / GiB, "txTotal": float64(d.Obytes) / GiB,
			"rxErrors": float64(d.Ierrors), "txErrors": float64(d.Oerrors), "rxDiscards": float64(d.Iqdrops)}
		if link.Snd_drops >= 0 {
			m["txDiscards"] = float64(link.Snd_drops)
		}
		if old, ok := r.network[nic.Index]; ok && old.name == nic.Name && elapsed > 0 {
			prev := old.data
			if d.Ibytes >= prev.Ibytes && d.Obytes >= prev.Obytes {
				m["rx"] = float64(d.Ibytes-prev.Ibytes) / MiB / elapsed
				m["tx"] = float64(d.Obytes-prev.Obytes) / MiB / elapsed
			}
			if d.Ipackets >= prev.Ipackets && d.Opackets >= prev.Opackets {
				m["rxPackets"] = float64(d.Ipackets-prev.Ipackets) / elapsed
				m["txPackets"] = float64(d.Opackets-prev.Opackets) / elapsed
			}
			if d.Ierrors >= prev.Ierrors && d.Oerrors >= prev.Oerrors {
				m["netErrors"] = (float64(d.Ierrors-prev.Ierrors) + float64(d.Oerrors-prev.Oerrors)) / elapsed
			}
			if d.Iqdrops >= prev.Iqdrops && old.drops >= 0 && link.Snd_drops >= old.drops {
				m["netDiscards"] = (float64(d.Iqdrops-prev.Iqdrops) + float64(link.Snd_drops-old.drops)) / elapsed
			}
			for _, key := range []string{"rx", "tx", "netErrors", "netDiscards"} {
				if v, ok := m[key]; ok {
					s.Values[key] += v
				}
			}
		}
		s.Adapters = append(s.Adapters, Adapter{Name: nic.Name, Wireless: d.Type == 71 || r.wireless[nic.Name], Values: m})
	}
	if len(cur) > 0 {
		s.Capabilities["network"] = "available"
	}
}

// An external sampler may atomically replace this regular file. The server
// never runs sudo, invokes an arbitrary helper or parses a path from HTTP.
func applePowerSample(path string) (string, string) {
	if path == "" {
		return "", "permission"
	}
	if !filepath.IsAbs(path) {
		return "", "unavailable"
	}
	before, err := os.Lstat(path)
	if errors.Is(err, os.ErrPermission) || (err == nil && before.Mode()&os.ModeSymlink != 0) {
		return "", "permission"
	}
	if err != nil || !before.Mode().IsRegular() {
		return "", "unavailable"
	}
	f, err := os.OpenFile(path, os.O_RDONLY|unix.O_NOFOLLOW_ANY|unix.O_NONBLOCK, 0)
	if err != nil {
		if errors.Is(err, os.ErrPermission) || errors.Is(err, unix.ELOOP) {
			return "", "permission"
		}
		return "", "unavailable"
	}
	defer f.Close()
	info, err := f.Stat()
	const bound = 256 << 10
	if err != nil || !os.SameFile(before, info) || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > bound {
		return "", "unavailable"
	}
	st, ok := info.Sys().(*syscall.Stat_t)
	if !ok || st.Nlink != 1 || (st.Uid != 0 && st.Uid != uint32(os.Geteuid())) || info.Mode().Perm()&0022 != 0 {
		return "", "permission"
	}
	age := time.Since(info.ModTime())
	if age < -time.Second || age > 15*time.Second {
		return "", "unavailable"
	}
	data, err := io.ReadAll(io.LimitReader(f, bound+1))
	if err != nil || int64(len(data)) != info.Size() || strings.Count(string(data), "Sampled system activity") > 1 {
		return "", "unavailable"
	}
	return string(data), "unavailable"
}

func (r *Reader) readPower(s *System, gpus []GPU) {
	if !r.enabled {
		for _, key := range []string{"power", "gpuPower", "temperature", "fan", "thermal", "ane"} {
			s.Capabilities[key] = "disabled"
		}
		s.SensorStatus = "disabled"
		return
	}
	text, missing := applePowerSample(*applePowerFile)
	s.Capabilities["power"] = missing
	if s.UnifiedMemory {
		s.Capabilities["gpuPower"] = missing
		s.Capabilities["ane"] = missing
	}
	m, level := applePower(text)
	s.ThermalPressure = r.thermal.level()
	if s.ThermalPressure == "" {
		s.ThermalPressure = level
	}
	if s.ThermalPressure != "" {
		s.Capabilities["thermal"] = "available"
	}
	if len(gpus) == 1 {
		for k, field := range map[string]string{"gpuPower": "power", "gpuTemp": "temp", "clock": "clock", "gpu": "gpu"} {
			if v, ok := m[k]; ok {
				if _, known := gpus[0].Values[field]; !known {
					gpus[0].Values[field] = v
				}
			}
		}
	}
	for _, key := range []string{"cpuPower", "cpuTemp", "anePower"} {
		if v, ok := m[key]; ok {
			s.Values[key] = v
		}
	}
	for _, entry := range []struct{ key, name, unit, cap string }{
		{"cpuPower", "CPU Power", "W", "power"},
		{"gpuPower", "GPU Power", "W", "gpuPower"},
		{"anePower", "ANE Power", "W", "ane"},
		{"cpuTemp", "CPU Die", "°C", "temperature"},
		{"gpuTemp", "GPU Die", "°C", "temperature"},
		{"fan", "Fan", "RPM", "fan"},
	} {
		if v, ok := m[entry.key]; ok {
			s.Sensors = append(s.Sensors, Sensor{ID: "/powermetrics/" + entry.key, Device: s.CPU, Name: entry.name, Unit: entry.unit, Value: v})
			s.Capabilities[entry.cap] = "available"
		}
	}
	if len(s.Sensors) > 0 {
		s.SensorStatus = "ok"
	}
}
