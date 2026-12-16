package telemetry

import (
	"net"
	"os"
	"strconv"
	"strings"
	"syscall"
)

// Read local filesystems only. Remote and nested bind mounts may block or
// count the same capacity many times. Never publish mount options or sources.
func linuxMounts(info string) []Disk {
	disks := []Disk{}
	seen := map[string]bool{}
	unescape := strings.NewReplacer("\\040", " ", "\\011", "\t", "\\012", "\n", "\\134", "\\")
	for line := range strings.Lines(info) {
		left, right, ok := strings.Cut(line, " - ")
		if !ok {
			continue
		}
		mount, fs := strings.Fields(left), strings.Fields(right)
		if len(mount) < 6 || len(fs) < 2 || seen[mount[2]] {
			continue
		}
		path := unescape.Replace(mount[4])
		switch fs[0] {
		case "ext2", "ext3", "ext4", "btrfs", "xfs", "f2fs", "vfat", "exfat", "zfs", "bcachefs", "ntfs3":
			if path != "/" && mount[3] != "/" {
				continue
			}
		case "overlay":
			if path != "/" {
				continue
			}
		default:
			continue
		}
		var stat syscall.Statfs_t
		if syscall.Statfs(path, &stat) != nil || stat.Blocks == 0 || stat.Bsize <= 0 || stat.Bfree > stat.Blocks {
			continue
		}
		seen[mount[2]] = true
		factor := float64(stat.Bsize) / GiB
		disks = append(disks, Disk{Letter: path, Total: float64(stat.Blocks) * factor, Used: float64(stat.Blocks-stat.Bfree) * factor})
	}
	return disks
}

type linuxBlock struct {
	name, model                                                       string
	reads, writes, readSectors, writeSectors, readMS, writeMS, queued uint64
}

func linuxDiskRow(line string) (int, linuxBlock, bool) {
	cols := strings.Fields(line)
	var d linuxBlock
	if len(cols) < 14 {
		return 0, d, false
	}
	major, err := strconv.ParseUint(cols[0], 10, 12)
	minor, e := strconv.ParseUint(cols[1], 10, 20)
	if err != nil || e != nil || strings.Contains(cols[2], "/") || strings.HasPrefix(cols[2], ".") {
		return 0, d, false
	}
	d.name = cols[2]
	for i, p := range []*uint64{&d.reads, nil, &d.readSectors, &d.readMS, &d.writes, nil, &d.writeSectors, &d.writeMS, &d.queued} {
		if p == nil {
			continue
		}
		*p, err = strconv.ParseUint(cols[i+3], 10, 64)
		if err != nil {
			return 0, d, false
		}
	}
	return int(major<<20 | minor), d, true
}

func (d linuxBlock) rates(prev linuxBlock, seconds float64) Metrics {
	m := Metrics{"queue": float64(d.queued)}
	if seconds <= 0 || d.name != prev.name || d.model != prev.model ||
		d.reads < prev.reads || d.writes < prev.writes || d.readSectors < prev.readSectors || d.writeSectors < prev.writeSectors {
		return m
	}
	// The kernel always accounts in 512-byte sectors, even on 4Kn disks.
	m["read"] = float64(d.readSectors-prev.readSectors) * 512 / MiB / seconds
	m["write"] = float64(d.writeSectors-prev.writeSectors) * 512 / MiB / seconds
	ops := float64(d.reads-prev.reads) + float64(d.writes-prev.writes)
	m["iops"] = ops / seconds
	if ops > 0 && d.readMS >= prev.readMS && d.writeMS >= prev.writeMS {
		m["latency"] = (float64(d.readMS-prev.readMS) + float64(d.writeMS-prev.writeMS)) / ops
	}
	return m
}

func (r *Reader) readLinuxBlock(sys *System, seconds float64) {
	raw, err := os.ReadFile("/proc/diskstats")
	if err != nil {
		sys.Capabilities["disk"] = linuxReadStatus(err)
		r.block = nil
		return
	}
	next := map[int]linuxBlock{}
	var weighted, weight float64
	for line := range strings.Lines(string(raw)) {
		id, d, ok := linuxDiskRow(line)
		if !ok {
			continue
		}
		// /sys/block lists whole devices. Requiring a backing device drops
		// partitions and double-counted device-mapper, md and loop layers.
		path := "/sys/block/" + d.name + "/device"
		if _, e := os.Stat(path); e != nil {
			if os.IsPermission(e) {
				sys.Capabilities["disk"] = "permission"
			}
			continue
		}
		d.model = linuxText(path + "/model")
		next[id] = d
		m := d.rates(r.block[id], seconds)
		for k, v := range m {
			if k == "latency" {
				weighted += v * m["iops"]
				weight += m["iops"]
			} else {
				sys.Values[k] += v
			}
		}
		sys.Drives = append(sys.Drives, Drive{ID: id, Name: d.name, Model: d.model, Values: m})
	}
	if weight > 0 && weight == sys.Values["iops"] {
		sys.Values["latency"] = weighted / weight
	}
	if len(next) > 0 {
		sys.Capabilities["disk"] = "available"
	}
	r.block = next
	if r.container == "" && r.model != "WSL 2" {
		r.inventory.apply(sys.Drives, r.last)
	}
}

type linuxNIC struct {
	name                                                       string
	rx, tx, rxPackets, txPackets, rxErr, txErr, rxDrop, txDrop uint64
}

func linuxNICRow(line string) (linuxNIC, bool) {
	var n linuxNIC
	name, raw, ok := strings.Cut(line, ":")
	cols := strings.Fields(raw)
	if !ok || len(cols) < 16 {
		return n, false
	}
	n.name = strings.TrimSpace(name)
	for i, p := range []*uint64{&n.rx, &n.rxPackets, &n.rxErr, &n.rxDrop, nil, nil, nil, nil, &n.tx, &n.txPackets, &n.txErr, &n.txDrop} {
		if p == nil {
			continue
		}
		v, err := strconv.ParseUint(cols[i], 10, 64)
		if err != nil {
			return n, false
		}
		*p = v
	}
	return n, true
}

func (n linuxNIC) rates(prev linuxNIC, seconds float64) Metrics {
	m := Metrics{
		"rxTotal": float64(n.rx) / GiB, "txTotal": float64(n.tx) / GiB,
		"rxErrors": float64(n.rxErr), "txErrors": float64(n.txErr),
		"rxDiscards": float64(n.rxDrop), "txDiscards": float64(n.txDrop),
	}
	if prev.name != n.name || seconds <= 0 || n.rx < prev.rx || n.tx < prev.tx {
		return m
	}
	m["rx"] = float64(n.rx-prev.rx) / seconds / MiB
	m["tx"] = float64(n.tx-prev.tx) / seconds / MiB
	if n.rxPackets >= prev.rxPackets {
		m["rxPackets"] = float64(n.rxPackets-prev.rxPackets) / seconds
	}
	if n.txPackets >= prev.txPackets {
		m["txPackets"] = float64(n.txPackets-prev.txPackets) / seconds
	}
	if n.rxErr >= prev.rxErr && n.txErr >= prev.txErr {
		m["netErrors"] = (float64(n.rxErr-prev.rxErr) + float64(n.txErr-prev.txErr)) / seconds
	}
	if n.rxDrop >= prev.rxDrop && n.txDrop >= prev.txDrop {
		m["netDiscards"] = (float64(n.rxDrop-prev.rxDrop) + float64(n.txDrop-prev.txDrop)) / seconds
	}
	return m
}

func (r *Reader) readLinuxNetwork(sys *System, seconds float64) {
	old := r.network
	r.network = map[int]linuxNIC{}
	raw, err := os.ReadFile("/proc/net/dev")
	if err != nil {
		sys.Capabilities["network"] = linuxReadStatus(err)
		return
	}
	counters := map[string]linuxNIC{}
	for line := range strings.Lines(string(raw)) {
		if n, ok := linuxNICRow(line); ok {
			counters[n.name] = n
		}
	}
	interfaces, err := net.Interfaces()
	if err != nil {
		sys.Capabilities["network"] = linuxReadStatus(err)
		return
	}
	var physical, virtual []net.Interface
	for _, iface := range interfaces {
		if iface.Flags&net.FlagLoopback != 0 || iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagRunning == 0 {
			continue
		}
		if _, ok := counters[iface.Name]; !ok {
			continue
		}
		if _, err := os.Stat("/sys/class/net/" + iface.Name + "/device"); err == nil {
			physical = append(physical, iface)
		} else {
			virtual = append(virtual, iface)
		}
	}
	// Select a single layer. Containers generally expose only a virtual NIC.
	visible := physical
	if len(visible) == 0 {
		visible = virtual
	}
	for _, iface := range visible {
		path := "/sys/class/net/" + iface.Name
		n := counters[iface.Name]
		r.network[iface.Index] = n
		m := n.rates(old[iface.Index], seconds)
		for _, key := range []string{"rx", "tx", "netErrors", "netDiscards"} {
			if v, ok := m[key]; ok {
				sys.Values[key] += v
			}
		}
		if speed, err := strconv.ParseUint(linuxText(path+"/speed"), 10, 32); err == nil && speed > 0 && speed < 1<<31 {
			m["rxLink"], m["txLink"] = float64(speed), float64(speed)
		}
		_, wireless := os.Stat(path + "/wireless")
		sys.Adapters = append(sys.Adapters, Adapter{Name: iface.Name, Wireless: wireless == nil, Values: m})
		sys.Capabilities["network"] = "available"
		if sys.IP == "" {
			addrs, _ := iface.Addrs()
			for _, addr := range addrs {
				ip, _, _ := net.ParseCIDR(addr.String())
				if ip.To4() != nil && ip.IsPrivate() {
					sys.IP = ip.String()
					break
				}
			}
		}
	}
}
