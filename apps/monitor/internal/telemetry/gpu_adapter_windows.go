package telemetry

import (
	"fmt"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Windows names engine counters by adapter LUID. GPU enumeration order is not
// shared between WDDM and NVML, especially on hosts with integrated graphics.
type pciAddress struct{ bus, device, function uint32 }

func (n *nvidia) adapterLUID(h uintptr) string {
	// nvmlPciInfo_t, v3. D3DKMT_ADAPTERADDRESS has no PCI domain field.
	var p struct {
		legacy                                   [16]byte
		domain, bus, device, deviceID, subsystem uint32
		busID                                    [32]byte
	}
	if n.call("DeviceGetPciInfo_v3", h, uintptr(unsafe.Pointer(&p))) && p.domain == 0 &&
		strings.HasSuffix(windows.ByteSliceToString(p.busID[:]), ".0") {
		return n.adapters[pciAddress{bus: p.bus, device: p.device}]
	}
	return ""
}

// D3DKMT_ADAPTERINFO from d3dkmthk.h. Do not store native adapter handles.
type gpuAdapter struct {
	handle, low, high, sources, precise uint32
}

var (
	gpuGDI       = windows.NewLazySystemDLL("gdi32.dll")
	enumerateGPU = gpuGDI.NewProc("D3DKMTEnumAdapters2")
	queryGPU     = gpuGDI.NewProc("D3DKMTQueryAdapterInfo")
	closeGPU     = gpuGDI.NewProc("D3DKMTCloseAdapter")
)

func windowsAdapters() map[pciAddress]string {
	if enumerateGPU.Find() != nil || queryGPU.Find() != nil || closeGPU.Find() != nil {
		return nil
	}
	var list struct {
		count uint32
		items *gpuAdapter
	}
	if rc, _, _ := enumerateGPU.Call(uintptr(unsafe.Pointer(&list))); rc != 0 || list.count == 0 || list.count > 256 {
		return nil
	}
	items := make([]gpuAdapter, list.count)
	list.items = &items[0]
	if rc, _, _ := enumerateGPU.Call(uintptr(unsafe.Pointer(&list))); rc != 0 {
		return nil
	}
	addresses := make(map[pciAddress]string)
	for _, adapter := range items[:min(int(list.count), len(items))] {
		var address pciAddress
		info := struct {
			handle, kind uint32
			data         *pciAddress
			size         uint32
		}{adapter.handle, 6, &address, uint32(unsafe.Sizeof(address))} // KMTQAITYPE_ADAPTERADDRESS
		rc, _, _ := queryGPU.Call(uintptr(unsafe.Pointer(&info)))
		closeGPU.Call(uintptr(unsafe.Pointer(&adapter.handle)))
		if rc != 0 {
			continue
		}
		if _, exists := addresses[address]; exists {
			addresses[address] = "" // ambiguous, leave this card unmatched
		} else {
			addresses[address] = fmt.Sprintf("0x%08x_0x%08x", adapter.high, adapter.low)
		}
	}
	return addresses
}
