package telemetry

import (
	"runtime"
	"sort"
	"strconv"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Slow, optional inventory reads never block a sensor tick. Both sources are
// read-only, local and independently optional. Never query memory serials or
// expose event messages, paths, account identities, or free-form event data.
type metadataResult struct {
	manufacturer, model, chassis string
	modules                      []MemorySlot
	events                       []BootEvent
}

type hostMetadata struct {
	value   metadataResult
	pending chan metadataResult
	next    time.Time
}

func (m *hostMetadata) apply(sys *System, now time.Time) {
	select {
	case m.value = <-m.pending:
		m.pending = nil
		m.next = now.Add(30 * time.Minute)
	default:
	}
	if m.pending == nil && !now.Before(m.next) {
		pending := make(chan metadataResult, 1)
		m.pending = pending
		go func() {
			data := metadataResult{modules: readModules(), events: readBootEvents()}
			localWMI(`ROOT\CIMV2`, "SELECT Manufacturer, Model, PCSystemType FROM Win32_ComputerSystem", func(row *wbem) {
				manufacturer, _ := row.property("Manufacturer").(string)
				model, _ := row.property("Model").(string)
				class, _ := row.property("PCSystemType").(int)
				data.manufacturer, data.model, data.chassis = inventoryLabel(manufacturer), inventoryLabel(model), systemClass(class)
			})
			pending <- data
		}()
	}
	sys.Manufacturer, sys.Model, sys.Chassis = m.value.manufacturer, m.value.model, m.value.chassis
	sys.Modules = m.value.modules
	sys.BootEvents = m.value.events
}

// Win32_ComputerSystem.PCSystemType describes a broad system class.
// It cannot identify a specific enclosure, mounting orientation or cooler.
func systemClass(value int) string {
	switch value {
	case 1:
		return "desktop"
	case 2:
		return "mobile"
	case 3:
		return "workstation"
	case 4, 5, 7:
		return "server"
	}
	return ""
}

func memoryTechnology(kind, form int) (string, string) {
	// SMBIOS Type 17 Memory Type, and Win32_PhysicalMemory.FormFactor.
	technology := map[int]string{18: "DDR", 19: "DDR2", 24: "DDR3", 26: "DDR4", 27: "LPDDR", 28: "LPDDR2", 29: "LPDDR3", 30: "LPDDR4", 34: "DDR5", 35: "LPDDR5"}
	factor := map[int]string{8: "DIMM", 12: "SO-DIMM"}
	return technology[kind], factor[form]
}

func readModules() []MemorySlot {
	var modules []MemorySlot
	const fields = "SELECT DeviceLocator, PartNumber, Capacity, ConfiguredClockSpeed, ConfiguredVoltage"
	const source = " FROM Win32_PhysicalMemory"
	visit := func(row *wbem) {
		slot, _ := row.property("DeviceLocator").(string)
		part, _ := row.property("PartNumber").(string)
		capacity, _ := row.property("Capacity").(string)
		speed, _ := row.property("ConfiguredClockSpeed").(int)
		mv, _ := row.property("ConfiguredVoltage").(int)
		size, err := strconv.ParseUint(capacity, 10, 64)
		if err != nil || size == 0 || size == ^uint64(0) || len(modules) >= 128 {
			return
		}
		kind, _ := row.property("SMBIOSMemoryType").(int)
		form, _ := row.property("FormFactor").(int)
		d := MemorySlot{Slot: boardField(slot), Model: boardField(part), Capacity: float64(size) / GiB}
		d.Type, d.FormFactor = memoryTechnology(kind, form)
		if speed > 0 && speed < 65535 {
			d.Speed = speed
		}
		if mv > 0 && mv < 5000 {
			d.Millivolts = mv
		}
		modules = append(modules, d)
	}
	localWMI(`ROOT\CIMV2`, fields+", SMBIOSMemoryType, FormFactor"+source, visit)
	if len(modules) == 0 { // Older WMI providers may lack SMBIOSMemoryType.
		localWMI(`ROOT\CIMV2`, fields+source, visit)
	}
	sort.SliceStable(modules, func(i, j int) bool { return modules[i].Slot < modules[j].Slot })
	return modules
}

type eventValue struct {
	data        uint64
	count, kind uint32
}

// The EvtRenderContextSystem layout is defined by EVT_SYSTEM_PROPERTY_ID.
// Check both EVT_VARIANT types before interpreting their values.
func parseBootEvent(values []eventValue) (BootEvent, bool) {
	if len(values) < 9 || values[2].kind != 6 || values[8].kind != 17 {
		return BootEvent{}, false
	}
	id := int(uint16(values[2].data)) // EvtVarTypeUInt16
	if id != 12 && id != 13 && id != 41 {
		return BootEvent{}, false
	}
	const offset = 11644473600000 // FILETIME epoch (1601) to Unix epoch, in ms
	at := int64(values[8].data/10000) - offset
	return BootEvent{ID: id, At: at}, at > 0 && at <= time.Now().UnixMilli()
}

// Only ask the local System channel for boot and shutdown records from
// their specific providers. An event 41 marks detection at the next boot.
func readBootEvents() []BootEvent {
	runtime.LockOSThread() // EvtQuery handles are bound to the calling thread.
	defer runtime.UnlockOSThread()
	dll := windows.NewLazySystemDLL("wevtapi.dll")
	query, next := dll.NewProc("EvtQuery"), dll.NewProc("EvtNext")
	create, render := dll.NewProc("EvtCreateRenderContext"), dll.NewProc("EvtRender")
	closeHandle := dll.NewProc("EvtClose")
	if query.Find() != nil || next.Find() != nil || create.Find() != nil || render.Find() != nil || closeHandle.Find() != nil {
		return nil
	}
	channel, _ := windows.UTF16PtrFromString("System")
	xpath, _ := windows.UTF16PtrFromString(`*[System[(Provider[@Name='Microsoft-Windows-Kernel-General'] and (EventID=12 or EventID=13)) or (Provider[@Name='Microsoft-Windows-Kernel-Power'] and EventID=41)]]`)
	res, _, _ := query.Call(0, uintptr(unsafe.Pointer(channel)), uintptr(unsafe.Pointer(xpath)), 0x201) // reverse, channel path
	if res == 0 {
		return nil
	}
	defer closeHandle.Call(res)
	ctx, _, _ := create.Call(0, 0, 1) // EvtRenderContextSystem
	if ctx == 0 {
		return nil
	}
	defer closeHandle.Call(ctx)
	var events []BootEvent
	var values [256]eventValue // system values + backing storage
	for range 8 {
		var event uintptr
		var n, used, count uint32
		ok, _, _ := next.Call(res, 1, uintptr(unsafe.Pointer(&event)), 300, 0, uintptr(unsafe.Pointer(&n)))
		if ok == 0 || n != 1 {
			break
		}
		ok, _, _ = render.Call(ctx, event, 0, unsafe.Sizeof(values), uintptr(unsafe.Pointer(&values[0])), uintptr(unsafe.Pointer(&used)), uintptr(unsafe.Pointer(&count)))
		closeHandle.Call(event)
		if ok == 0 || count > uint32(len(values)) || used < count*uint32(unsafe.Sizeof(values[0])) {
			continue
		}
		if item, valid := parseBootEvent(values[:count]); valid {
			events = append(events, item)
		}
	}
	return events
}
