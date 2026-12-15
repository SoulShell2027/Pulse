package telemetry

import (
	"encoding/binary"
	"math"
	"os"
	"testing"
	"time"
)

func TestHostCounters(t *testing.T) {
	sys := System{Values: Metrics{"cpu": 38}}
	s := hostSample{sys: &sys, cores: map[int]*Core{}, drives: map[int]*Drive{}}
	s.add("1,2", "cpu", 34)
	s.add("0,2", "cpuMHz", 4100)
	s.add("0,2", "cpu", 0)
	s.add("0,10", "cpu", 104)
	s.add("0,_Total", "cpu", 42)
	s.add("_Total", "cpu", 75)
	s.add("_Total", "cpuUtility", 123)
	s.add("_Total", "read", 65)
	s.add("0 C: D:", "iops", 0)
	s.add("0 C: D:", "latency", 0)
	s.add("3", "latency", 0.56)
	s.add("3", "iops", 16)
	s.finish()
	if len(sys.Cores) != 3 || sys.Cores[0].ID != "2" || sys.Cores[2].ID != "1:2" {
		t.Fatalf("processor IDs %+v", sys.Cores)
	}
	if *sys.Cores[0].Load != 0 || *sys.Cores[0].MHz != 4100 || *sys.Cores[1].Load != 100 || sys.Cores[1].MHz != nil {
		t.Fatal("incorrect or invented counters")
	}
	if sys.Values["cpu"] != 38 || sys.Values["cpuUtility"] != 123 {
		t.Fatal("CPU usage and turbo utility should remain separate")
	}
	if len(sys.Drives) != 2 || sys.Drives[0].Name != "0 C: D:" || sys.Drives[1].Values["latency"] != 0.56 || sys.Values["read"] != 65 {
		t.Fatal("disk routing")
	}
	if _, ok := sys.Drives[0].Values["latency"]; ok {
		t.Fatal("idle disk has no latency sample")
	}
	if !validCounter(1, 0) || validCounter(2, 0) || validCounter(0, math.NaN()) || validCounter(0, math.Inf(1)) {
		t.Fatal("invalid PDH counter validation")
	}
}

func TestNVMeHealth(t *testing.T) {
	le := binary.LittleEndian
	descriptor := make([]byte, 48+512)
	for i, v := range []uint32{48, 48, 3, 2, 2, 0, 40, 512} {
		le.PutUint32(descriptor[i*4:], v)
	}
	d := Drive{Values: Metrics{}}
	parseNVMeHealth(descriptor, &d)
	if d.Health != "" || len(d.Values) != 0 {
		t.Fatal("blank logs are missing, not healthy")
	}
	log := descriptor[48:]
	le.PutUint16(log[1:], 312)
	le.PutUint64(log[128:], 12345)
	log[5] = 111
	parseNVMeHealth(descriptor, &d)
	if d.Health != "Healthy" || d.Values["wear"] != 111 || d.Values["temp"] != 39 || d.Values["hours"] != 12345 {
		t.Fatalf("decoded %#v", d)
	}
	log[0] = 4
	parseNVMeHealth(descriptor, &d)
	if d.Health != "Warning" {
		t.Fatal("critical warning lost")
	}
	d = Drive{Values: Metrics{}}
	parseNVMeHealth(descriptor[:511], &d)
	le.PutUint32(descriptor[24:], ^uint32(0))
	parseNVMeHealth(descriptor, &d)
	if len(d.Values) != 0 || d.Health != "" {
		t.Fatal("invalid offset or short data accepted")
	}
}

func TestBoardOptionalSensors(t *testing.T) {
	now := time.Now()
	b := boardSample{processor: Metrics{}, at: now}
	b.add("/intelcpu/0/temperature/0", "CPU Package", "Temperature", 47)
	b.add("/intelcpu/0/temperature/1", "CPU Core #1", "Temperature", 56)
	b.add("/intelcpu/0/power/0", "CPU Package", "Power", 112)
	b.add("/motherboard/0/temperature/0", "CPU Package", "Temperature", 60)
	b.add("/motherboard/0/fan/0", "Water Pump", "Fan", 0)
	b.add("/motherboard/0/voltage/0", "12V", "Voltage", math.NaN())
	b.add("/motherboard/0/fan/1", "Fan", "Fan", -100)
	h := hostSensors{hardware: make(chan boardSample, 1), nextProbe: now.Add(time.Minute)}
	sys := System{Values: Metrics{}}
	h.hardware <- b
	h.board(&sys, now)
	if len(sys.Sensors) != 5 || sys.Values["cpuPower"] != 112 || sys.Values["cpuTemp"] != 47 {
		t.Fatalf("board sample %#v", sys)
	}
	sys = System{Values: Metrics{}}
	h.hardware = make(chan boardSample, 1)
	h.hardware <- b
	h.board(&sys, now.Add(10*time.Second))
	if len(sys.Values) != 0 || len(sys.Sensors) != 0 {
		t.Fatal("stale sensors repeated")
	}
}

func TestWindowsHostHardware(t *testing.T) {
	if os.Getenv("PULSE_HARDWARE_TEST") == "" {
		t.Skip("opt-in host hardware test")
	}
	cpuFound := false
	localWMI(`ROOT\CIMV2`, "SELECT Name FROM Win32_Processor", func(row *wbem) {
		name, _ := row.property("Name").(string)
		cpuFound = cpuFound || name != ""
	})
	t.Log("local WMI readable", cpuFound)
	r := New()
	defer r.Close()
	first := r.system(time.Now())
	time.Sleep(1200 * time.Millisecond)
	sys := r.system(time.Now())
	t.Logf("cores %d, drives %d, adapters %d, optional sensors %d", len(sys.Cores), len(sys.Drives), len(sys.Adapters), len(sys.Sensors))
	if sys.Total <= 0 || math.Abs(sys.Values["available"]+sys.Values["ram"]-sys.Total) > 0.01 {
		t.Error("inconsistent physical memory")
	}
	for _, d := range sys.Drives {
		t.Log("disk", d.ID, d.Health, d.Values)
	}
	fallback := map[int]Drive{}
	for _, d := range sys.Drives {
		fallback[d.ID] = Drive{ID: d.ID}
	}
	fillDiskStatus(fallback)
	for id, d := range fallback {
		t.Log("WMI disk fallback", id, d.Model != "", d.Health)
	}
	if len(first.Adapters) > 0 {
		if _, ok := first.Adapters[0].Values["rx"]; ok {
			t.Error("initial rate fabricated or previous snapshot mutated")
		}
	}
	for _, c := range sys.Cores {
		if c.Load != nil && (*c.Load < 0 || *c.Load > 100) {
			t.Error("invalid logical processor load", c.ID)
		}
	}
}
