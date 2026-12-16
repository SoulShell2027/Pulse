package telemetry

import (
	"bytes"
	"encoding/binary"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestHealthBaselineGroupsAndRestarts(t *testing.T) {
	dir := t.TempDir()
	r := new(Reader)
	r.SetHealthDirectory(dir)
	sys := System{CPU: "Sensitive model", Values: Metrics{"cpu": 12, "cpuTemp": 46}}
	stamp := time.Date(2026, 6, 1, 23, 40, 0, 0, time.UTC)
	at := func(sec int) { r.health.observe(&sys, nil, stamp.Add(time.Duration(sec)*time.Second)) }
	for sec := 0; sec <= 1800; sec += 2 {
		at(sec)
		p := sys.Health.Profiles[0]
		if p.Minutes != sec/60 || (sec < 1800 && p.Mean != 0) {
			t.Fatalf("premature baseline at %d: %+v", sec, p)
		}
	}
	r.health.close()
	before, err := os.ReadFile(filepath.Join(dir, healthFile))
	if err != nil || bytes.Contains(before, []byte(sys.CPU)) {
		t.Fatal("missing or identifiable profile", err)
	}
	r = new(Reader)
	r.SetHealthDirectory(dir)
	defer r.health.close()
	sys.Values["cpuTemp"] = 66
	at(1802)
	p := sys.Health.Profiles[0]
	if sys.Health.Storage != "saved" || p.Mean != 46 || p.Threshold != 54 || p.Elevated || p.Minutes != 30 {
		t.Fatalf("restart %+v", sys.Health)
	}
	for sec := 1804; sec <= 1832; sec += 2 {
		at(sec)
	}
	if !sys.Health.Profiles[0].Elevated || sys.Health.Attention != 1 {
		t.Fatal("sustained change missed")
	}
	at(1844)
	if sys.Health.Attention != 0 {
		t.Fatal("gap counted as sustained excursion")
	}
	sys.Values["cpu"] = 80
	at(1846)
	if p := sys.Health.Profiles[0]; p.Minutes != 0 || p.Band != "high" {
		t.Fatal("crossed load classes", p)
	}
	delete(sys.Values, "cpu")
	at(1848)
	if p := sys.Health.Profiles[0]; p.Band != "" {
		t.Fatal("missing load treated as idle")
	}
	sys.Values["cpu"] = 12
	sys.CPU = "different model"
	at(1850)
	if sys.Health.Profiles[0].Minutes != 0 {
		t.Fatal("different hardware inherited profile")
	}
	sys.CPU = "Sensitive model"
	at(15 * 86400)
	if sys.Health.Profiles[0].Minutes != 0 {
		t.Fatal("expired profile retained")
	}
}

func TestHealthPreservesUnreadableArchive(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, healthFile)
	corrupt := []byte("{broken")
	if err := os.WriteFile(path, corrupt, 0600); err != nil {
		t.Fatal(err)
	}
	r := new(Reader)
	r.SetHealthDirectory(dir)
	sys := System{Values: Metrics{"dimmTemp": 37}, Sensors: []Sensor{{Unit: "°C", Value: 120, Name: "AUXTIN0", RawOnly: true}}}
	stamp := time.Now().Truncate(time.Minute)
	for sec := 0; sec <= 70; sec += 2 {
		r.health.observe(&sys, nil, stamp.Add(time.Duration(sec)*time.Second))
	}
	r.health.close()
	if body, err := os.ReadFile(path); err != nil || !bytes.Equal(body, corrupt) {
		t.Fatal("overwrote unreadable file")
	}
	if sys.Health.Storage != "unavailable" || len(sys.Health.Profiles) != 1 || sys.Health.Profiles[0].Minutes != 1 || sys.Health.Attention != 0 {
		t.Fatal("missing session fallback or raw probe counted", sys.Health)
	}
}

func TestHardwareSignals(t *testing.T) {
	var a healthArchive
	sys := System{Values: Metrics{"netErrors": 0.5, "cpuTemp": math.NaN()}, Drives: []Drive{{ID: 2, Health: "Warning", Values: Metrics{"mediaErrors": 1, "wear": 109}}}}
	cards := []GPU{{Index: 1, Name: "same", Values: Metrics{"thermal": 1, "powerBrake": 1, "gpu": 22, "temp": 70}}, {Index: 2, Name: "same", Values: Metrics{"gpu": 65, "temp": 80, "eccUncorrected": 1}}}
	a.observe(&sys, cards, time.Now())
	if h := sys.Health; h.Attention != 7 || len(h.Signals) != 7 || len(h.Profiles) != 2 || h.Profiles[0].Band != "medium" || h.Profiles[1].Index != 2 {
		t.Fatal(h)
	}
	a.observe(&sys, nil, time.Now())
	if sys.Health.Attention != 4 {
		t.Fatal("stale GPU alerts persisted")
	}
}
func TestActualFrequencyAndLimit(t *testing.T) {
	sys := System{Values: Metrics{}}
	s := hostSample{sys: &sys, cores: map[int]*Core{}, drives: map[int]*Drive{}}
	s.add("0,3", "cpuMHz", 3700)
	s.add("0,3", "cpuActualMHz", 5187.25)
	s.add("0,3", "cpuPerformanceLimit", 92)
	s.add("0,7", "cpuActualMHz", 0)
	s.add("_Total", "cpuActualMHz", 20001)
	s.add("0,7", "cpuPerformanceLimit", 101)
	s.finish()
	if len(sys.Cores) != 1 || len(sys.Values) != 0 {
		t.Fatal("invalid counters accepted", sys)
	}
	c := sys.Cores[0]
	if *c.ActualMHz != 5187.25 || *c.MHz != 3700 || *c.PerformanceLimit != 92 {
		t.Fatal(c)
	}
}
func TestPacketRates(t *testing.T) {
	a := network{luid: 1, rxUni: 2, rxOther: 8, txUni: 5, txOther: 1}
	b := network{luid: 1, rxUni: 12, rxOther: 10, txUni: 1, txOther: 2}
	m := Metrics{}
	b.packetRates(a, 0, m)
	b.packetRates(network{luid: 2}, 2, m)
	if len(m) != 0 {
		t.Fatal("invalid rates")
	}
	b.packetRates(a, 2, m)
	if m["rxPackets"] != 6 || len(m) != 1 {
		t.Fatal("counter reset or non-unicast ignored", m)
	}
}

func TestControllerThermometers(t *testing.T) {
	data := make([]byte, 48+512)
	le := binary.LittleEndian
	for i, v := range []uint32{48, 48, 3, 2, 2, 0, 40, 512} {
		le.PutUint32(data[i*4:], v)
	}
	log := data[48:]
	log[0], log[4] = 3, 10
	le.PutUint32(log[192:], 12)
	le.PutUint32(log[196:], ^uint32(0))
	le.PutUint16(log[200:], 305)
	le.PutUint16(log[202:], 65535)
	le.PutUint16(log[214:], 320)
	d := Drive{Values: Metrics{}}
	parseNVMeHealth(data, &d)
	if len(d.Thermometers) != 2 || d.Thermometers[1].Number != 8 || d.Thermometers[0].Degrees != 32 || d.Values["spareThreshold"] != 10 || d.Values["criticalWarning"] != 3 || d.Values["warningMinutes"] != 12 {
		t.Fatal(d)
	}
	if _, ok := d.Values["criticalMinutes"]; ok {
		t.Fatal("invalid time accepted")
	}
}
func TestGPUHotSpot(t *testing.T) {
	const name = "NVIDIA Test"
	readings := []Sensor{{ID: "/gpu-nvidia/4/temperature/1", Device: name, Name: "GPU Hot Spot", Unit: "°C", Value: 68}}
	g := []GPU{{Name: name, Values: Metrics{"memTemp": 58}}}
	fillMemoryTemperature(g, readings)
	if g[0].Values["hotSpot"] != 68 || g[0].Values["memTemp"] != 58 {
		t.Fatal(g)
	}
	delete(g[0].Values, "hotSpot")
	readings[0].RawOnly = true
	fillMemoryTemperature(g, readings)
	if len(g[0].Values) != 1 {
		t.Fatal("accepted unidentified channel")
	}
}

// This opt-in check uses local performance counters, NVML and storage
// descriptors directly. It does not start a service or access a dashboard.
func TestLocalOptionalCounters(t *testing.T) {
	if os.Getenv("PULSE_HARDWARE_TEST") == "" {
		t.Skip("opt-in local counter check")
	}
	var r Reader
	defer r.nv.close()
	defer r.perf.close()
	now := time.Now()
	first := System{Values: Metrics{}}
	r.perf.sample(&first, now)
	r.readNetwork(now, first.Values)
	time.Sleep(1500 * time.Millisecond)
	sys := System{Values: Metrics{}}
	now = time.Now()
	r.perf.sample(&sys, now)
	sys.Adapters = r.readNetwork(now, sys.Values)
	for _, c := range sys.Cores {
		if c.ActualMHz != nil && (*c.ActualMHz <= 0 || *c.ActualMHz > 20000) {
			t.Fatal("invalid CPU frequency")
		}
	}
	t.Log("logical processors", len(sys.Cores), "actual MHz", sys.Values["cpuActualMHz"], "performance limit", sys.Values["cpuPerformanceLimit"])
	for _, key := range []string{"tcp4Retransmits", "tcp6Retransmits", "tcp4Connections", "tcp6Connections"} {
		if n, ok := sys.Values[key]; ok {
			t.Log(key, n)
		}
	}
	for _, net := range sys.Adapters {
		t.Log("packet rates", net.Values["rxPackets"], net.Values["txPackets"])
	}
	for _, d := range sys.Drives {
		info := driveInfo(d.ID)
		t.Log("disk", d.ID, "thermal slots", info.Thermometers, "spare threshold", info.Values["spareThreshold"])
	}
	for _, g := range r.nv.read() {
		t.Log("GPU", g.Index, "fans", g.Fans)
		for _, k := range []string{"shutdownTemp", "slowdownTemp", "maxOperatingTemp", "maxMemoryTemp"} {
			if v, ok := g.Values[k]; ok {
				t.Log(k, v)
			}
		}
	}
}
