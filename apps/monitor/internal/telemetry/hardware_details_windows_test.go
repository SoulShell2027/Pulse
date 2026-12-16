package telemetry

import (
	"encoding/binary"
	"math"
	"os"
	"testing"
	"time"
)

func TestCPUClassesAndAverages(t *testing.T) {
	cpu := func(group uint16, index, class byte) []byte {
		data := make([]byte, 32)
		binary.LittleEndian.PutUint32(data, 32)
		binary.LittleEndian.PutUint16(data[12:], group)
		data[14], data[18] = index, class
		return data
	}
	performance := append(cpu(0, 0, 9), cpu(0, 1, 9)...)
	efficient := append(cpu(0, 2, 3), cpu(1, 2, 3)...)
	both := append(performance, efficient...)
	for _, bad := range [][]byte{nil, both[:4], both[:90], performance, append(both, cpu(1, 2, 9)...), append(both, cpu(0, 6, 7)...), append(both, cpu(0, 65, 9)...)} {
		if parseCPUClasses(bad) != nil {
			t.Error("invalid or non-binary layout classified as P/E")
		}
	}
	s := hostSample{sys: &System{Values: Metrics{}}, classes: parseCPUClasses(both), cores: map[int]*Core{}}
	s.add("0,0", "cpu", 10)
	s.add("0,1", "cpu", 70)
	s.add("0,2", "cpuMHz", 1500)
	s.add("1,2", "cpu", 98)
	s.finish()
	if s.sys.Values["pLoad"] != 40 || s.sys.Values["eLoad"] != 98 || s.sys.Cores[3].Class != "E" {
		t.Fatal(s.sys.Values, s.sys.Cores)
	}
}

func TestSMARTLifetimeCounters(t *testing.T) {
	var data [48 + 512]byte
	le := binary.LittleEndian
	for i, v := range []uint32{48, 48, 3, 2, 2, 0, 40, 512} {
		le.PutUint32(data[i*4:], v)
	}
	log := data[48:]
	log[3] = 98
	for i := 0; i < 10; i++ {
		le.PutUint64(log[32+i*16:], uint64(1000+i))
	}
	le.PutUint64(log[168:], 1)     // media errors overflow uint64
	le.PutUint64(log[176:], 1<<53) // total errors would lose precision
	d := Drive{Values: Metrics{}}
	parseNVMeHealth(data[:], &d)
	for k, want := range (Metrics{"spare": 98, "hours": 1006, "busyMin": 1004, "readGiB": 512000000.0 / GiB, "writeGiB": 1001 * 512000.0 / GiB, "powerCycles": 1005, "unsafeShutdowns": 1007}) {
		if d.Values[k] != want {
			t.Errorf("%s: %v want %v", k, d.Values[k], want)
		}
	}
	for _, k := range []string{"mediaErrors", "errorEntries"} {
		if _, ok := d.Values[k]; ok {
			t.Error("accepted invalid counter", k)
		}
	}
}

func TestHotspotSummary(t *testing.T) {
	var b boardSample
	b.add("/intelcpu/0/clock/2", "P-Core #1", "Clock", 5700)
	b.add("/gpu/0/clock/2", "GPU", "Clock", 1300)
	b.add("/intelcpu/0/clock/3", "E-Core #1", "Clock", 0)
	if len(b.sensors) != 1 || b.sensors[0].Unit != "MHz" {
		t.Fatal(b.sensors)
	}
	b.add("/memory/dimm/0/temperature/0", "DIMM #0", "Temperature", 45.25)
	b.add("/memory/dimm/1/temperature/0", "DIMM #1", "Temperature", 46)
	b.add("/memory/dimm/0/temperature/2", "Thermal Sensor Critical High Limit", "Temperature", 95)
	b.add("/lpc/0/temperature/2", "AUXTIN1", "Temperature", 96)
	b.add("/lpc/0/temperature/3", "VRM MOS", "Temperature", 55)
	b.add("/lpc/0/temperature/4", "PCH_CHIP_TEMP", "Temperature", 62)
	b.add("/lpc/0/temperature/5", "Chipset", "Temperature", 44)
	sys := System{Values: Metrics{}, Sensors: b.sensors, Drives: []Drive{{Values: Metrics{"temp": 46}}, {Values: Metrics{"temp": 33}}}}
	var board boardMonitor
	board.annotate(&sys, time.Now())
	summarizeTemperatures(&sys)
	if len(sys.Values) != 4 || sys.Values["dimmTemp"] != 46 || sys.Values["driveTemp"] != 46 || sys.Values["pchTemp"] != 44 || sys.Values["vrmTemp"] != 55 {
		t.Fatal(sys.Values)
	}
}

func TestNetworkCounterResets(t *testing.T) {
	first := network{luid: 5, rxErr: 1, txErr: 100, rxDrop: 8, txDrop: 9}
	next := network{luid: 5, rxErr: 5, txErr: 102, rxDrop: 9, txDrop: 9}
	m := Metrics{}
	first.rates(next, 2, m)
	next.rates(network{luid: 8}, 2, m)
	next.rates(first, 0, m)
	if len(m) > 0 {
		t.Fatal("fabricated rates", m)
	}
	next.rates(first, 2, m)
	next.rates(first, 2, m)
	if m["netErrors"] != 6 || m["netDiscards"] != 1 {
		t.Fatal(m)
	}
}

func TestPowerAndLink(t *testing.T) {
	g := GPU{Values: Metrics{"pcieGen": 99}, Limit: 400}
	deriveLinkAndPower(&g)
	if len(g.Values) != 1 {
		t.Fatal(g.Values)
	}
	g.Values["pcieGen"], g.Values["power"] = 5, 325.5
	deriveLinkAndPower(&g)
	if g.Values["powerHeadroom"] != 74.5 || g.Values["pcieSpeed"] != 32 {
		t.Fatal(g.Values)
	}
	g.Values["power"] = 410
	deriveLinkAndPower(&g)
	if g.Values["powerHeadroom"] != 0 {
		t.Fatal(g.Values)
	}
}

func TestBootEventFiltering(t *testing.T) {
	var values [18]eventValue
	values[2] = eventValue{data: 41, kind: 6}
	values[8] = eventValue{data: uint64(11644473600000+123456) * 10000, kind: 17}
	if got, ok := parseBootEvent(values[:]); !ok || got.ID != 41 || got.At != 123456 {
		t.Fatal(got)
	}
	values[2].data = 1001
	if _, ok := parseBootEvent(values[:]); ok {
		t.Fatal("unexpected event type")
	}
	values[2].data = 12
	values[8].kind = 1
	if _, ok := parseBootEvent(values[:]); ok {
		t.Fatal("incorrect variant")
	}
}

func TestOptionalWindowsMetadata(t *testing.T) {
	if os.Getenv("PULSE_HARDWARE_TEST") == "" {
		t.Skip("opt-in read-only system metadata check")
	}
	cpu := readCPUClasses()
	mods := readModules()
	events := readBootEvents()
	t.Logf("identified classes for %d logical processors; %d memory slots; %d boot events", len(cpu), len(mods), len(events))
	for _, m := range mods {
		if m.Capacity <= 0 || math.IsNaN(m.Capacity) {
			t.Error("invalid memory size")
		}
		t.Logf("%.0f GiB · %d MT/s · %d mV", m.Capacity, m.Speed, m.Millivolts)
	}
	for _, e := range events {
		if e.At < 1 || e.At > time.Now().UnixMilli() {
			t.Error("boot timestamp outside expected range")
		}
	}
	var nv nvidia
	defer nv.close()
	for _, g := range nv.read() {
		for _, key := range []string{"pcieSpeed", "powerHeadroom", "powerDefault", "powerMin", "powerMax", "memBus", "memClockMax", "pcieReplays", "barTotal", "barUsed"} {
			if v, ok := g.Values[key]; ok {
				t.Log(key, v)
			}
		}
	}
}
