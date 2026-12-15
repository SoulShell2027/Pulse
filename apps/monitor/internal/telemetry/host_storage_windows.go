package telemetry

import (
	"bytes"
	"encoding/binary"
	"strconv"
	"strings"

	"golang.org/x/sys/windows"
)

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
	if le.Uint32(descriptor[28:]) == 17 { // BusTypeNvme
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
	if hours := le.Uint64(log[128:]); le.Uint64(log[136:]) == 0 && hours < 1<<53 {
		d.Values["hours"] = float64(hours)
	}
}

// Some drive controllers (or service accounts) do not expose low-level
// descriptors. Match only MSFT_Disk.Number, never infer a disk from its letter.
func fillDiskStatus(drives map[int]Drive) {
	localWMI(`ROOT\Microsoft\Windows\Storage`, "SELECT Number, FriendlyName, HealthStatus FROM MSFT_Disk", func(row *wbem) {
		id, ok := row.property("Number").(int)
		d, found := drives[id]
		if !ok || !found {
			return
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
