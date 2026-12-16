package telemetry

import (
	"math"
	"unsafe"
)

// The driver may support only a subset of the fields on a given SKU. Check
// every status, even if nvmlDeviceGetFieldValues itself returned success.
// Layout of nvmlFieldValue_t for the Windows x64 ABI (nvml.h).
type nvField struct {
	id, scope          uint32
	timestamp, latency int64
	kind, status       uint32
	raw                uint64
}

func (field nvField) number() (float64, bool) {
	if field.status != 0 {
		return 0, false
	}
	var x float64
	switch field.kind {
	case 0:
		x = math.Float64frombits(field.raw)
	case 1, 2: // unsigned int and unsigned long are both 32-bit on Windows.
		x = float64(uint32(field.raw))
	case 3:
		x = float64(field.raw)
	case 4:
		x = float64(int64(field.raw))
	case 5:
		x = float64(int32(field.raw))
	case 6:
		x = float64(uint16(field.raw))
	default:
		return 0, false
	}
	return x, x >= 0 && x < 1<<63
}

// NVIDIA's current nvml.h uses 74, 269–271 for NVML_FI_DEV_CLOCKS_EVENT_REASON_*
// in nanoseconds. Avoid the old 251–253 IDs now used for power smoothing.
// Never add software and hardware throttle durations; they can overlap.
var gpuFields = [...]struct {
	id      uint32
	key     string
	divisor float64
}{
	{74, "powerCapSec", 1e9},
	{269, "thermalSec", 1e9},
	{270, "hwThermalSec", 1e9},
	{271, "powerBrakeSec", 1e9},
	{82, "memTemp", 1},    // NVML_FI_DEV_MEMORY_TEMP, °C
	{185, "average", 1e3}, // GPU scope, 1 s average, mW
	{186, "instant", 1e3},
	{191, "energyWh", 3_600_000}, // mJ since driver was loaded
}

func (n *nvidia) fields(h uintptr, m Metrics) {
	var fields [len(gpuFields)]nvField
	for i, f := range gpuFields {
		fields[i] = nvField{id: f.id, status: 1}
	}
	if !n.call("DeviceGetFieldValues", h, uintptr(len(fields)), uintptr(unsafe.Pointer(&fields[0]))) {
		return
	}
	for i, f := range gpuFields {
		if x, ok := fields[i].number(); ok && fields[i].id == f.id {
			m[f.key] = x / f.divisor
		}
	}
}

func fillClockReasons(m Metrics, supported, active uint64) {
	// nvmlClocksEventReasonSwPowerCap, SwThermalSlowdown |
	// HwThermalSlowdown, and HwPowerBrakeSlowdown (external brake).
	for _, r := range [...]struct {
		key  string
		mask uint64
	}{{"powerCap", 0x04}, {"thermal", 0x20 | 0x40}, {"powerBrake", 0x80}} {
		if active&r.mask != 0 {
			m[r.key] = 1
		} else if supported&r.mask != 0 {
			m[r.key] = 0
		}
	}
}

func (n *nvidia) readDetails(h uintptr, m Metrics) []GPUFan {
	var minLimit, maxLimit, defaultLimit, memoryBus, memClockMax, replays uint32
	if n.call("DeviceGetPowerManagementLimitConstraints", h, uintptr(unsafe.Pointer(&minLimit)), uintptr(unsafe.Pointer(&maxLimit))) && minLimit > 0 && maxLimit >= minLimit {
		m["powerMin"], m["powerMax"] = float64(minLimit)/1000, float64(maxLimit)/1000
	}
	if n.call("DeviceGetPowerManagementDefaultLimit", h, uintptr(unsafe.Pointer(&defaultLimit))) && defaultLimit > 0 {
		m["powerDefault"] = float64(defaultLimit) / 1000
	}
	if n.call("DeviceGetMemoryBusWidth", h, uintptr(unsafe.Pointer(&memoryBus))) && memoryBus > 0 {
		m["memBus"] = float64(memoryBus)
	}
	if n.call("DeviceGetMaxClockInfo", h, 2, uintptr(unsafe.Pointer(&memClockMax))) && memClockMax > 0 {
		m["memClockMax"] = float64(memClockMax)
	}
	if n.call("DeviceGetPcieReplayCounter", h, uintptr(unsafe.Pointer(&replays))) {
		m["pcieReplays"] = float64(replays)
	}
	var bar struct{ Total, Free, Used uint64 }
	if n.call("DeviceGetBAR1MemoryInfo", h, uintptr(unsafe.Pointer(&bar))) && bar.Total > 0 && bar.Used <= bar.Total {
		m["barTotal"], m["barUsed"] = float64(bar.Total)/GiB, float64(bar.Used)/GiB
	}
	// Query counts with a zero-sized array. NVML_ERROR_INSUFFICIENT_SIZE (7)
	// reports the current count when there are matching processes. The counts
	// may overlap, don't identify a task, and aren't sampled as history.
	for _, contexts := range [...]struct{ key, method string }{
		{"computeContexts", "DeviceGetComputeRunningProcesses_v3"},
		{"graphicsContexts", "DeviceGetGraphicsRunningProcesses_v3"},
	} {
		if p := n.proc(contexts.method); p != nil {
			var count uint32
			rc, _, _ := p.Call(h, uintptr(unsafe.Pointer(&count)), 0)
			if rc == 0 || (rc == 7 && count > 0) {
				m[contexts.key] = float64(count)
			}
		}
	}
	for i, key := range [...]string{"smClock", "memClock", "videoClock"} {
		var freq uint32
		if n.call("DeviceGetClockInfo", h, uintptr(i+1), uintptr(unsafe.Pointer(&freq))) {
			m[key] = float64(freq)
		}
	}
	for _, link := range [...]struct{ key, method string }{
		{"pcieGen", "DeviceGetCurrPcieLinkGeneration"}, {"pcieGenMax", "DeviceGetMaxPcieLinkGeneration"},
		{"pcieWidth", "DeviceGetCurrPcieLinkWidth"}, {"pcieWidthMax", "DeviceGetMaxPcieLinkWidth"},
	} {
		var x uint32
		if n.call(link.method, h, uintptr(unsafe.Pointer(&x))) && x != 0 {
			m[link.key] = float64(x)
		}
	}
	// NVML reports KB/s averaged over a short window, relative to the GPU.
	for i, key := range [...]string{"pcieTx", "pcieRx"} {
		var kb uint32
		if n.call("DeviceGetPcieThroughput", h, uintptr(i), uintptr(unsafe.Pointer(&kb))) {
			m[key] = float64(kb) / 1024
		}
	}
	for _, media := range [...]struct{ key, method string }{
		{"encode", "DeviceGetEncoderUtilization"}, {"decode", "DeviceGetDecoderUtilization"},
	} {
		var load, period uint32
		if n.call(media.method, h, uintptr(unsafe.Pointer(&load)), uintptr(unsafe.Pointer(&period))) && load <= 100 {
			m[media.key] = float64(load)
		}
	}
	var sessions, fps, latency uint32
	if n.call("DeviceGetEncoderStats", h, uintptr(unsafe.Pointer(&sessions)), uintptr(unsafe.Pointer(&fps)), uintptr(unsafe.Pointer(&latency))) {
		m["encoderSessions"] = float64(sessions)
		if sessions > 0 {
			m["encoderFPS"] = float64(fps)
			m["encoderLatency"] = float64(latency) / 1000
		}
	}
	var fans []GPUFan
	var count uint32
	if !n.call("DeviceGetNumFans", h, uintptr(unsafe.Pointer(&count))) || count > 16 {
		count = 1
	}
	for i := range count {
		var rpm struct{ version, fan, speed uint32 }
		rpm.version = uint32(unsafe.Sizeof(rpm)) | 1<<24 // nvmlFanSpeedInfo_v1
		rpm.fan = i
		if n.call("DeviceGetFanSpeedRPM", h, uintptr(unsafe.Pointer(&rpm))) && rpm.speed < 100000 {
			fans = append(fans, GPUFan{Index: int(i), RPM: rpm.speed})
			if i == 0 {
				m["fanRPM"] = float64(rpm.speed)
			}
		}
	}
	// Optional nvmlTemperatureThresholds_t values describe the device's
	// thermal policy. Only current clock reasons indicate active throttling.
	for index, key := range []string{"shutdownTemp", "slowdownTemp", "maxMemoryTemp", "maxOperatingTemp"} {
		var degrees uint32
		if n.call("DeviceGetTemperatureThreshold", h, uintptr(index), uintptr(unsafe.Pointer(&degrees))) && degrees > 0 && degrees <= 200 {
			m[key] = float64(degrees)
		}
	}
	var active, supported uint64
	if n.call("DeviceGetCurrentClocksEventReasons", h, uintptr(unsafe.Pointer(&active))) ||
		n.call("DeviceGetCurrentClocksThrottleReasons", h, uintptr(unsafe.Pointer(&active))) {
		if !n.call("DeviceGetSupportedClocksEventReasons", h, uintptr(unsafe.Pointer(&supported))) {
			n.call("DeviceGetSupportedClocksThrottleReasons", h, uintptr(unsafe.Pointer(&supported)))
		}
		fillClockReasons(m, supported, active)
	}
	n.fields(h, m)
	var ecc, pending uint32
	if n.call("DeviceGetEccMode", h, uintptr(unsafe.Pointer(&ecc)), uintptr(unsafe.Pointer(&pending))) && ecc <= 1 {
		m["ecc"] = float64(ecc)
		if ecc == 1 {
			for i, key := range [...]string{"eccCorrected", "eccUncorrected"} {
				var count uint64
				if n.call("DeviceGetTotalEccErrors", h, uintptr(i), 0, uintptr(unsafe.Pointer(&count))) {
					m[key] = float64(count) // volatile since driver load
				}
			}
		}
	}
	return fans
}

func deriveLinkAndPower(g *GPU) {
	// Nominal signaling rate per lane at the negotiated generation. Neither
	// PCIe traffic nor VRAM bandwidth can be inferred from this number.
	rates := [...]float64{0, 2.5, 5, 8, 16, 32, 64, 128}
	if gen := int(g.Values["pcieGen"]); gen > 0 && gen < len(rates) {
		g.Values["pcieSpeed"] = rates[gen]
	}
	if power, ok := g.Values["power"]; ok && g.Limit > 0 {
		g.Values["powerHeadroom"] = max(0., g.Limit-power)
	}
}
