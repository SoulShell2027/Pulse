package telemetry

import (
	"math"
	"os"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

func TestGPUABI(t *testing.T) {
	if unsafe.Sizeof(nvField{}) != 40 || unsafe.Offsetof(nvField{}.raw) != 32 ||
		unsafe.Sizeof(gpuAdapter{}) != 20 || unsafe.Sizeof(pciAddress{}) != 12 {
		t.Fatal("Unexpected Windows x64 GPU structures")
	}
	for _, f := range []nvField{
		{status: 3, kind: 1, raw: 10}, {kind: 0, raw: math.Float64bits(math.NaN())},
		{kind: 0, raw: math.Float64bits(math.Inf(1))}, {kind: 4, raw: ^uint64(0)}, {kind: 17},
	} {
		if _, ok := f.number(); ok {
			t.Fatalf("accepted invalid NVML field %+v", f)
		}
	}
	for _, f := range []nvField{
		{kind: 0, raw: math.Float64bits(12)}, {kind: 1, raw: 12 + (1 << 34)}, {kind: 2, raw: 12 + (1 << 32)},
		{kind: 3, raw: 12}, {kind: 4, raw: 12}, {kind: 5, raw: 12}, {kind: 6, raw: 12},
	} {
		if x, ok := f.number(); !ok || x != 12 {
			t.Fatalf("incorrect union decoding %+v", f)
		}
	}
}

func TestGPUClockReasons(t *testing.T) {
	m := Metrics{}
	fillClockReasons(m, 0x04|0x40, 0x40)
	if v, ok := m["powerCap"]; !ok || v != 0 || m["thermal"] != 1 {
		t.Fatal(m)
	}
	if _, ok := m["powerBrake"]; ok {
		t.Fatal("reported unsupported flag")
	}
	fillClockReasons(m, 0, 0x04|0x20)
	if m["powerCap"] != 1 || m["thermal"] != 1 {
		t.Fatal(m)
	}
}

func TestGPUPerEngineAggregation(t *testing.T) {
	if engineKind("Compute_1") != "compute" || engineKind("JPEG_Decode_3") != "" {
		t.Fatal("Numbered and unsupported WDDM engines should be distinguished")
	}
	cardA := "0x00000000_0x00000abc"
	cardB := "0x00000000_0x00000def"
	gpus := []GPU{{adapterLUID: cardB}, {adapterLUID: cardA}, {}}
	var first, second, zero Process
	totals := map[string]float64{}
	recordEngine(&first, "luid_0x00000000_0x00000ABC_phys_0_eng_0_engtype_3D", 10, totals)
	recordEngine(&second, "luid_0x00000000_0x00000ABC_phys_0_eng_0_engtype_3D", 23, totals)
	recordEngine(&first, "luid_0x00000000_0x00000ABC_phys_0_eng_2_engtype_3D", 20, totals)
	recordEngine(&first, "luid_"+cardB+"_phys_0_eng_1_engtype_VideoEncode", 36, totals)
	recordEngine(&first, "luid_"+cardB+"_phys_0_eng_3_engtype_Compute", 42, totals)
	recordEngine(&second, "luid_"+cardB+"_phys_0_eng_3_engtype_Compute", 59, totals)
	recordEngine(&second, "luid_"+cardB+"_phys_0_eng_8_engtype_OtherEngine", 61, totals)
	recordEngine(&zero, "luid_"+cardB+"_phys_0_eng_7_engtype_Copy", 0, totals)
	assignEngines(gpus, totals)
	if *first.GPU != 42 || *second.GPU != 61 || first.Engines["graphics"] != 20 || len(first.Engines) != 3 || zero.GPU == nil || *zero.GPU != 0 {
		t.Fatal(first, second, zero)
	}
	if len(gpus[0].Engines) != 3 || gpus[0].Engines["compute"] != 100 || gpus[0].Engines["encode"] != 36 ||
		gpus[1].Engines["graphics"] != 33 || len(gpus[1].Engines) != 1 || gpus[2].Engines != nil {
		t.Fatal(gpus)
	}
}

func TestGPUResidencyIdentityAndGap(t *testing.T) {
	now := time.Unix(10000, 0)
	start := windows.Filetime{LowDateTime: 1}
	other := windows.Filetime{LowDateTime: 2}
	seen := resident{}.observe(now, start).observe(now.Add(time.Second*2), start)
	if seen.since != now {
		t.Fatal(seen)
	}
	if seen.observe(now.Add(time.Second*4), other).since == now {
		t.Fatal("PID was reused")
	}
	if seen.observe(now.Add(time.Second*7), start).since == now {
		t.Fatal("crossed a sample gap")
	}
}

func TestGPULive(t *testing.T) {
	if os.Getenv("PULSE_HARDWARE_TEST") == "" {
		t.Skip("opt-in hardware check")
	}
	var n nvidia
	var c counters
	defer n.close()
	defer c.close()
	c.read(n.read())
	time.Sleep(1500 * time.Millisecond)
	gpus := n.read()
	rows, _ := c.read(gpus)
	for _, g := range gpus {
		t.Logf("GPU %d LUID matched %t, live values %v, engines %v", g.Index, g.adapterLUID != "", g.Values, g.Engines)
		for name, v := range g.Values {
			if math.IsNaN(v) || math.IsInf(v, 0) {
				t.Fatal(name, v)
			}
		}
	}
	withEngine, low := 0, 0
	for _, row := range rows {
		if len(row.Engines) > 0 {
			withEngine++
		}
		if row.IdleSeconds != nil {
			low++
		}
	}
	t.Logf("Processes: %d total, %d with engines, %d low activity", len(rows), withEngine, low)
	time.Sleep(2100 * time.Millisecond)
	rows, _ = c.read(n.read())
	var longest int64
	for _, row := range rows {
		if row.IdleSeconds != nil {
			longest = max(longest, *row.IdleSeconds)
			if row.Memory < 256 || row.GPU == nil || *row.GPU >= 1 {
				t.Fatal("Unexpected idle process")
			}
		}
	}
	t.Logf("Longest low-activity duration after second observation: %d s", longest)
}
