//go:build windows

package telemetry

import (
	"net"
	"os"
	"runtime"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

var kernel = windows.NewLazySystemDLL("kernel32.dll")
var memoryStatus = kernel.NewProc("GlobalMemoryStatusEx")
var systemTimes = kernel.NewProc("GetSystemTimes")

type cpuTimes struct{ idle, kernel, user uint64 }
type network struct {
	luid, rx, tx, rxErr, txErr, rxDrop, txDrop uint64
	rxUni, rxOther, txUni, txOther             uint64
}

// MIB_IF_ROW2 counts unicast and non-unicast packets separately. Keep
// receive and transmit directions independent on reset or link changes.
func (n network) packetRates(old network, elapsed float64, m Metrics) {
	if !(elapsed > 0) || n.luid != old.luid {
		return
	}
	if n.rxUni >= old.rxUni && n.rxOther >= old.rxOther && n.rxUni != ^uint64(0) && n.rxOther != ^uint64(0) {
		m["rxPackets"] = (float64(n.rxUni-old.rxUni) + float64(n.rxOther-old.rxOther)) / elapsed
	}
	if n.txUni >= old.txUni && n.txOther >= old.txOther && n.txUni != ^uint64(0) && n.txOther != ^uint64(0) {
		m["txPackets"] = (float64(n.txUni-old.txUni) + float64(n.txOther-old.txOther)) / elapsed
	}
}

// Skip a first sample, interface reuse and counter resets. Interface
// discards and errors have separate counters and are not end-to-end loss.
func (n network) rates(old network, elapsed float64, m Metrics) {
	if elapsed <= 0 || n.luid != old.luid {
		return
	}
	if n.rxErr >= old.rxErr && n.txErr >= old.txErr {
		m["netErrors"] += (float64(n.rxErr-old.rxErr) + float64(n.txErr-old.txErr)) / elapsed
	}
	if n.rxDrop >= old.rxDrop && n.txDrop >= old.txDrop {
		m["netDiscards"] += (float64(n.rxDrop-old.rxDrop) + float64(n.txDrop-old.txDrop)) / elapsed
	}
}

type Reader struct {
	nv            nvidia
	pdh           counters
	host, cpu, ip string
	seen          time.Time
	io            map[int]network
	last          cpuTimes
	disks         []Disk
	diskRead      time.Time
	perf          hostCounters
	aux           hostSensors
	health        healthArchive
}

func New() *Reader {
	return NewWithSensors(true, false)
}

// NewWithSensors can disable the bundled reader without disabling local WMI.
func NewWithSensors(enabled, requestAdmin bool) *Reader {
	host, _ := os.Hostname()
	c := &Reader{host: host}
	c.perf.classes = readCPUClasses()
	c.aux.helper = newSensorWorker(enabled, requestAdmin)
	c.aux.motherboard.info = readBoardInfo()
	if k, err := registry.OpenKey(registry.LOCAL_MACHINE, `HARDWARE\DESCRIPTION\System\CentralProcessor\0`, registry.QUERY_VALUE); err == nil {
		c.cpu, _, _ = k.GetStringValue("ProcessorNameString")
		c.cpu = strings.TrimSpace(strings.NewReplacer("(R)", "", "(TM)", "").Replace(c.cpu))
		k.Close()
	}
	return c
}
func (r *Reader) Close() {
	r.health.close()
	r.aux.helper.close()
	r.nv.close()
	r.pdh.close()
	r.perf.close()
}
func cpuUsage(old, cur cpuTimes) (float64, bool) {
	total := cur.kernel + cur.user
	prev := old.kernel + old.user
	if prev == 0 || total <= prev || cur.idle < old.idle {
		return 0, false
	}
	return max(0., 100*(1-float64(cur.idle-old.idle)/float64(total-prev))), true
}
func (r *Reader) system(now time.Time) System {
	m := Metrics{}
	sys := System{Platform: runtime.GOOS, Architecture: runtime.GOARCH, Name: r.host, CPU: r.cpu, Threads: runtime.NumCPU(), Values: m, Uptime: int64(windows.DurationSinceBoot() / time.Second)}
	var mem struct {
		Size, Load                                                               uint32
		Total, Available, TotalPF, AvailPF, TotalVirtual, AvailVirtual, Extended uint64
	}
	mem.Size = uint32(unsafe.Sizeof(mem))
	if ok, _, _ := memoryStatus.Call(uintptr(unsafe.Pointer(&mem))); ok != 0 {
		sys.Total = float64(mem.Total) / GiB
		m["ram"] = float64(mem.Total-mem.Available) / GiB
		m["available"] = float64(mem.Available) / GiB
	}
	var c cpuTimes
	if ok, _, _ := systemTimes.Call(uintptr(unsafe.Pointer(&c.idle)), uintptr(unsafe.Pointer(&c.kernel)), uintptr(unsafe.Pointer(&c.user))); ok != 0 {
		if v, ok := cpuUsage(r.last, c); ok {
			m["cpu"] = v
		}
		r.last = c
	}
	if now.Sub(r.diskRead) > 15*time.Second {
		r.disks = readDisks()
		r.diskRead = now
	}
	sys.Disks = r.disks
	sys.Adapters = r.readNetwork(now, m)
	r.perf.sample(&sys, now)
	r.aux.update(&sys, now)
	sys.IP = r.ip
	return sys
}
func readDisks() []Disk {
	disks := []Disk{}
	mask, err := windows.GetLogicalDrives()
	if err != nil {
		return disks
	}
	for i := range 26 {
		if mask&(1<<i) == 0 {
			continue
		}
		letter := string(rune('A'+i)) + ":"
		root, _ := windows.UTF16PtrFromString(letter + `\`)
		if windows.GetDriveType(root) != windows.DRIVE_FIXED {
			continue
		}
		var total, free, available uint64
		if windows.GetDiskFreeSpaceEx(root, &available, &total, &free) == nil && total > 0 {
			disks = append(disks, Disk{letter, float64(total) / GiB, float64(total-free) / GiB})
		}
	}
	return disks
}
func (r *Reader) readNetwork(now time.Time, m Metrics) []Adapter {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil
	}
	var adapters []Adapter
	latest := map[int]network{}
	var rx, tx uint64
	valid := false
	elapsed := now.Sub(r.seen).Seconds()
	refreshIP := r.ip == "" || r.diskRead == now
	if refreshIP {
		r.ip = ""
	}
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		row := windows.MibIfRow2{InterfaceIndex: uint32(iface.Index)}
		if windows.GetIfEntry2Ex(windows.MibIfEntryNormal, &row) != nil || row.OperStatus != windows.IfOperStatusUp {
			continue
		}
		if row.Type != windows.IF_TYPE_ETHERNET_CSMACD && row.Type != windows.IF_TYPE_IEEE80211 {
			continue
		}
		if row.InterfaceAndOperStatusFlags&1 == 0 {
			continue
		} // hardware only, skip TUN / virtual duplicates
		if refreshIP && r.ip == "" {
			addrs, _ := iface.Addrs()
			for _, a := range addrs {
				ip, _, e := net.ParseCIDR(a.String())
				if e == nil && ip.To4() != nil && ip.IsPrivate() {
					r.ip = ip.String()
					break
				}
			}
		}
		current := network{luid: row.InterfaceLuid, rx: row.InOctets, tx: row.OutOctets, rxErr: row.InErrors, txErr: row.OutErrors, rxDrop: row.InDiscards, txDrop: row.OutDiscards, rxUni: row.InUcastPkts, rxOther: row.InNUcastPkts, txUni: row.OutUcastPkts, txOther: row.OutNUcastPkts}
		latest[iface.Index] = current
		stats := Metrics{
			"rxTotal": float64(row.InOctets) / GiB, "txTotal": float64(row.OutOctets) / GiB,
			"rxErrors": float64(row.InErrors), "txErrors": float64(row.OutErrors),
			"rxDiscards": float64(row.InDiscards), "txDiscards": float64(row.OutDiscards),
		}
		if row.ReceiveLinkSpeed > 0 && row.ReceiveLinkSpeed != ^uint64(0) {
			stats["rxLink"] = float64(row.ReceiveLinkSpeed) / 1e6
		}
		if row.TransmitLinkSpeed > 0 && row.TransmitLinkSpeed != ^uint64(0) {
			stats["txLink"] = float64(row.TransmitLinkSpeed) / 1e6
		}
		adapters = append(adapters, Adapter{Name: iface.Name, Wireless: row.Type == windows.IF_TYPE_IEEE80211, Values: stats})
		old, ok := r.io[iface.Index]
		if !ok || old.luid != current.luid || elapsed <= 0 || row.InOctets < old.rx || row.OutOctets < old.tx {
			continue
		}
		current.rates(old, elapsed, m)
		current.packetRates(old, elapsed, stats)
		current.rates(old, elapsed, stats)
		stats["rx"] = float64(row.InOctets-old.rx) / elapsed / MiB
		stats["tx"] = float64(row.OutOctets-old.tx) / elapsed / MiB
		rx += row.InOctets - old.rx
		tx += row.OutOctets - old.tx
		valid = true
	}
	if valid {
		m["rx"] = float64(rx) / elapsed / MiB
		m["tx"] = float64(tx) / elapsed / MiB
	}
	r.io = latest
	r.seen = now
	return adapters
}
func (r *Reader) Read() Snapshot {
	now := time.Now()
	gpus := r.nv.read()
	processes, ok := r.pdh.read(gpus)
	sys := r.system(now)
	fillMemoryTemperature(gpus, sys.Sensors)
	r.health.observe(&sys, gpus, now)
	return Snapshot{Time: now.UnixMilli(), System: sys, GPUs: gpus, Processes: processes, Counters: ok}
}
