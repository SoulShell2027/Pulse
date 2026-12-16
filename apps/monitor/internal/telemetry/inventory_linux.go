package telemetry

import (
	"os"
	"path/filepath"
	"time"
)

type linuxDriveKey struct {
	id          int
	name, model string
}
type linuxDriveInfo struct {
	bus      string
	capacity float64
}
type linuxDriveInventory struct {
	readings      map[linuxDriveKey]linuxDriveInfo
	pending       chan map[linuxDriveKey]linuxDriveInfo
	next, expires time.Time
}

func linuxDriveAt(path string) linuxDriveInfo {
	// sysfs reports device size in 512 byte sectors regardless of sector geometry.
	info := linuxDriveInfo{capacity: capacityGiB(linuxText(path+"/size"), 512)}
	target, _ := os.Readlink(path + "/device/subsystem")
	// Expose a subsystem name only. A SCSI device need not be a SATA drive.
	switch filepath.Base(target) {
	case "nvme":
		info.bus = "NVMe"
	case "scsi":
		info.bus = "SCSI"
	case "virtio":
		info.bus = "VirtIO"
	case "mmc":
		info.bus = "MMC"
	}
	return info
}

// Optional reads stay off the sampler. A hotplugged disk must match the
// kernel device number, name and model before a cached value can be reused.
func (i *linuxDriveInventory) apply(drives []Drive, now time.Time) {
	select {
	case i.readings = <-i.pending:
		i.pending = nil
	default:
	}
	if len(drives) == 0 {
		return
	}
	key := func(d Drive) linuxDriveKey { return linuxDriveKey{d.ID, d.Name, d.Model} }
	if !now.Before(i.expires) {
		i.readings = nil
	} else {
		for n, d := range drives {
			info := i.readings[key(d)]
			drives[n].Bus, drives[n].Capacity = info.bus, info.capacity
		}
	}
	if i.pending != nil || now.Before(i.next) {
		return
	}
	i.next = now.Add(30 * time.Second)
	i.expires = now.Add(time.Minute)
	pending := make(chan map[linuxDriveKey]linuxDriveInfo, 1)
	i.pending = pending
	jobs := make([]linuxDriveKey, len(drives))
	for n, d := range drives {
		jobs[n] = key(d)
	}
	go func() {
		result := make(map[linuxDriveKey]linuxDriveInfo, len(jobs))
		for _, k := range jobs {
			result[k] = linuxDriveAt("/sys/block/" + k.name)
		}
		pending <- result
	}()
}
