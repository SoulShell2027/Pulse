package telemetry

import (
	"encoding/binary"
	"unsafe"
)

// GetSystemCpuSetInformation exposes Windows' efficiency classes without
// requiring privileged CPU instructions. Logical IDs match the PDH group
// and index. They do not match LHM's separate physical core numbering.
func readCPUClasses() map[int]string {
	query := kernel.NewProc("GetSystemCpuSetInformation")
	if query.Find() != nil {
		return nil
	}
	var size uint32
	query.Call(0, 0, uintptr(unsafe.Pointer(&size)), 0, 0)
	if size == 0 || size > 1<<20 {
		return nil
	}
	data := make([]byte, size)
	ok, _, _ := query.Call(uintptr(unsafe.Pointer(&data[0])), uintptr(size), uintptr(unsafe.Pointer(&size)), 0, 0)
	if ok == 0 || size > uint32(len(data)) {
		return nil
	}
	return parseCPUClasses(data[:size])
}

// Only label systems exposing exactly two distinct classes. A higher
// EfficiencyClass indicates higher performance, lower power efficiency.
func parseCPUClasses(data []byte) map[int]string {
	classes := map[int]byte{}
	distinct := map[byte]bool{}
	le := binary.LittleEndian
	for len(data) > 0 {
		if len(data) < 8 {
			return nil
		}
		size := int(le.Uint32(data))
		if size < 8 || size > len(data) {
			return nil
		}
		if le.Uint32(data[4:]) == 0 { // CpuSetInformation
			if size < 19 || data[14] >= 64 {
				return nil
			}
			key := int(le.Uint16(data[12:]))*64 + int(data[14])
			if _, exists := classes[key]; exists {
				return nil
			}
			classes[key] = data[18]
			distinct[data[18]] = true
		}
		data = data[size:]
	}
	if len(distinct) != 2 {
		return nil
	}
	var highest byte
	for n := range distinct {
		highest = max(highest, n)
	}
	result := make(map[int]string, len(classes))
	for id, class := range classes {
		result[id] = "E"
		if class == highest {
			result[id] = "P"
		}
	}
	return result
}
