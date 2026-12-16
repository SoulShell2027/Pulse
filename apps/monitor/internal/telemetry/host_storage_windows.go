package telemetry

import (
	"bytes"
	"encoding/binary"
	"strconv"
	"strings"

	"golang.org/x/sys/windows"
)

// STORAGE_BUS_TYPE and MSFT_Disk.BusType. Unknown controllers remain unspecified.
func storageBus(code uint32) string {
	switch code {
	case 1:
		return "SCSI"
	case 3:
		return "ATA"
	case 7:
		return "USB"
	case 8:
		return "RAID"
	case 9:
		return "iSCSI"
	case 10:
		return "SAS"
	case 11:
		return "SATA"
	case 12:
		return "SD"
	case 13:
		return "MMC"
	case 14:
		return "Virtual"
	case 16:
		return "Storage Spaces"
	case 17:
		return "NVMe"
	}
	return ""
}

// Device metadata uses IOCTL_STORAGE_QUERY_PROPERTY only. No raw disk access
// rights are requested and unsupported queries simply omit the corresponding field.
func driveInfo(id int) Drive {
	d := Drive{ID: id, Values: Metrics{}}
	path, _ := windows.UTF16PtrFromString(`\\.\PhysicalDrive` + strconv.Itoa(id))
	handle, err := windows.CreateFile(path, 0, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, nil, windows.OPEN_EXISTING, 0, 0)
	if err != nil {
		return d
	}
	defer windows.CloseHandle(handle)
	query := func(property uint32, extra ...uint32) []byte {
		const ioctlStorageQueryProperty = 0x2d1400
		var buf [4096]byte
		binary.LittleEndian.PutUint32(buf[:], property)
		for i, v := range extra {
			binary.LittleEndian.PutUint32(buf[8+i*4:], v)
		}
		var received uint32
		if windows.DeviceIoControl(handle, ioctlStorageQueryProperty, &buf[0], uint32(len(buf)), &buf[0], uint32(len(buf)), &received, nil) != nil || received > uint32(len(buf)) {
			return nil
		}
		return buf[:received]
	}
	le := binary.LittleEndian
	descriptor := query(0) // STORAGE_DEVICE_DESCRIPTOR
	if len(descriptor) < 36 {
		return d
	}
	product := le.Uint32(descriptor[16:])
	if product >= 36 && int(product) < len(descriptor) {
		text := descriptor[product:]
		if n := bytes.IndexByte(text, 0); n > 0 && n <= 128 {
			d.Model = strings.TrimSpace(string(text[:n]))
		}
	}
	if status := query(56); len(status) >= 12 { // STORAGE_DEVICE_MANAGEMENT_STATUS
		switch le.Uint32(status[8:]) {
		case 1:
			d.Health = "Unhealthy"
		case 2:
			d.Health = "Warning"
		case 3:
			d.Health = "Healthy"
		}
	}
	d.Bus = storageBus(le.Uint32(descriptor[28:]))
	if d.Bus == "NVMe" {
		// StorageDeviceProtocolSpecificProperty, ProtocolTypeNvme,
		// NVMeDataTypeLogPage, NVME_LOG_PAGE_HEALTH_INFO.
		parseNVMeHealth(query(50, 3, 2, 2, 0, 40, 512), &d)
	}
	if _, ok := d.Values["temp"]; !ok {
		if t := query(52); len(t) >= 40 && le.Uint16(t[12:]) > 0 && le.Uint16(t[24:]) == 0 {
			if c := int16(le.Uint16(t[26:])); c >= -50 && c < 200 {
				d.Values["temp"] = float64(c)
			}
		}
	}
	if _, ok := d.Values["wear"]; !ok {
		if e := query(62); len(e) >= 56 && le.Uint32(e[8:])&4 != 0 {
			if pct := le.Uint32(e[20:]); pct <= 255 {
				d.Values["wear"] = float64(pct)
			}
		}
	}
	return d
}

// STORAGE_PROTOCOL_DATA_DESCRIPTOR followed by a 512-byte NVME_HEALTH_INFO_LOG.
// The protocol offset is relative to ProtocolSpecificData, eight bytes in.
func parseNVMeHealth(data []byte, d *Drive) {
	le := binary.LittleEndian
	if len(data) < 48 || le.Uint32(data) != 48 || le.Uint32(data[4:]) != 48 || le.Uint32(data[8:]) != 3 || le.Uint32(data[12:]) != 2 {
		return
	}
	start := 8 + int(le.Uint32(data[24:]))
	if start < 48 || le.Uint32(data[28:]) < 512 || start > len(data)-512 {
		return
	}
	log := data[start : start+512]
	if bytes.Equal(log, make([]byte, 512)) || log[0] == 255 {
		return
	}
	if log[0] != 0 {
		if d.Health != "Unhealthy" {
			d.Health = "Warning"
		}
	} else if d.Health == "" {
		d.Health = "Healthy"
	}
	if kelvin := le.Uint16(log[1:]); kelvin >= 223 && kelvin < 473 {
		d.Values["temp"] = float64(kelvin) - 273
	}
	d.Values["wear"] = float64(log[5])
	d.Values["criticalWarning"] = float64(log[0])
	if log[4] > 0 && log[4] <= 100 {
		d.Values["spareThreshold"] = float64(log[4])
	}
	// NVME_HEALTH_INFO_LOG specifies eight optional temperature slots
	// in Kelvin. The controller determines the location of each probe.
	for i := range 8 {
		if k := le.Uint16(log[200+i*2:]); k >= 223 && k < 473 {
			d.Thermometers = append(d.Thermometers, DriveTemperature{Number: i + 1, Degrees: int(k) - 273})
		}
	}
	for i, key := range []string{"warningMinutes", "criticalMinutes"} {
		if n := le.Uint32(log[192+i*4:]); n > 0 && n != ^uint32(0) {
			d.Values[key] = float64(n)
		}
	}
	if log[3] <= 100 && (log[3] > 0 || log[4] > 0 || log[0]&1 != 0) {
		d.Values["spare"] = float64(log[3])
	}
	// NVME_HEALTH_INFO_LOG uses little-endian 128-bit counters. Omit
	// values we can't carry exactly to a JSON number, including all-ones
	// sentinels. A data unit is 1,000 × 512 bytes, rounded up by the drive.
	for _, counter := range [...]struct {
		offset int
		key    string
	}{
		{32, "readGiB"}, {48, "writeGiB"}, {96, "busyMin"}, {112, "powerCycles"},
		{128, "hours"}, {144, "unsafeShutdowns"}, {160, "mediaErrors"}, {176, "errorEntries"},
	} {
		at := counter.offset
		n := le.Uint64(log[at:])
		if le.Uint64(log[at+8:]) != 0 || n >= 1<<53 {
			continue
		}
		x := float64(n)
		if counter.key == "readGiB" || counter.key == "writeGiB" {
			if n == 0 { // Zero data units can also mean the counter isn't reported.
				continue
			}
			x *= 512000.0 / GiB
		}
		d.Values[counter.key] = x
	}
}

// Some drive controllers (or service accounts) do not expose low-level
// descriptors. Match only MSFT_Disk.Number, never infer a disk from its letter.
func fillDiskStatus(drives map[int]Drive) {
	localWMI(`ROOT\Microsoft\Windows\Storage`, "SELECT Number, FriendlyName, HealthStatus, BusType, Size FROM MSFT_Disk", func(row *wbem) {
		id, ok := row.property("Number").(int)
		d, found := drives[id]
		if !ok || !found {
			return
		}
		if d.Bus == "" {
			code, _ := row.property("BusType").(int)
			d.Bus = storageBus(uint32(code))
		}
		if size, ok := row.property("Size").(string); ok {
			d.Capacity = capacityGiB(size, 1)
		}
		if d.Model == "" {
			d.Model, _ = row.property("FriendlyName").(string)
		}
		if d.Health == "" {
			switch row.property("HealthStatus") {
			case 0:
				d.Health = "Healthy"
			case 1:
				d.Health = "Warning"
			case 2:
				d.Health = "Unhealthy"
			}
		}
		drives[id] = d
	})
}
