package telemetry

import (
	"os"
	"path/filepath"
	"testing"
)

func linuxSample() System {
	return System{Values: Metrics{}, Capabilities: map[string]string{}}
}

func TestLinuxChassis(t *testing.T) {
	for code, want := range map[string]string{"": "", "0": "", "2": "", "10": "mobile", "13": "all-in-one", "31": "mobile", "35": "mini", "7": "desktop", "17": "server", "23": "server", "28": "server"} {
		if got := linuxChassis(code); got != want {
			t.Errorf("chassis %q: got %q, want %q", code, got, want)
		}
	}
}

func TestLinuxCPU(t *testing.T) {
	sys := linuxSample()
	first := linuxCPUStats(&sys, "cpu 100 0 10 500 5 0 0 0 100 0\ncpu0 10 0 0 2 0\ncpu1 1 2 3 invalid 4", nil)
	if _, ok := sys.Values["cpu"]; ok || len(sys.Cores) != 1 || sys.Cores[0].Load != nil {
		t.Fatal(sys)
	}
	// 5 active ticks, 4 idle, 1 iowait. Guest ticks aren't extra work.
	sys = linuxSample()
	second := linuxCPUStats(&sys, "cpu 105 0 10 504 6 0 0 0 105 0\ncpu0 10 0 0 5 0", first)
	if sys.Values["cpu"] != 50 || sys.Cores[0].Load == nil || *sys.Cores[0].Load != 0 {
		t.Fatal(sys)
	}
	linuxCPUInfo(&sys, "processor : 0\nmodel name : Linux CPU\ncpu MHz : 1234.5\n")
	if sys.CPU != "Linux CPU" || sys.Values["cpuMHz"] != 1234.5 {
		t.Fatal(sys)
	}
	sys = linuxSample()
	linuxCPUStats(&sys, "cpu 1 2 3 4\ncpu0 2 1 2 3", second)
	if _, ok := sys.Values["cpu"]; ok || sys.Cores[0].Load != nil {
		t.Fatal("reset produced a spike", sys)
	}
}

func TestLinuxMemoryPSI(t *testing.T) {
	sys := linuxSample()
	linuxMemory(&sys, "MemTotal: 2097152 kB\nMemAvailable: 524288 kB\nCached: 0 kB\n", "some avg10=0.00 avg60=1.50\nfull avg10=2.0\n")
	if sys.Total != 2 || sys.Values["ram"] != 1.5 || sys.MemoryPressure != "PSI 0.00%" {
		t.Fatal(sys)
	}
	if n, ok := sys.Values["memoryPSI"]; !ok || n != 0 {
		t.Fatal(sys)
	}
	sys = linuxSample()
	linuxMemory(&sys, "MemTotal: 200 kB\nMemAvailable: 202 kB\n", "some avg10=NaN\n")
	if len(sys.Values) > 0 || sys.MemoryPressure != "" {
		t.Fatal("Invalid data reported", sys)
	}
}

func TestLinuxDiskIO(t *testing.T) {
	id, d, ok := linuxDiskRow("259 0 nvme0n1 2 0 1024 9 1 0 2048 1 0 10 10")
	if !ok || d.name != "nvme0n1" || id != 259<<20 || len(d.rates(linuxBlock{}, 2)) != 1 {
		t.Fatal(d)
	}
	_, newer, ok := linuxDiskRow("259 0 nvme0n1 4 0 5120 16 2 0 4096 3 3 10 19")
	m := newer.rates(d, 2)
	if !ok || m["read"] != 1 || m["write"] != 0.5 || m["iops"] != 1.5 || m["latency"] != 3 || m["queue"] != 3 {
		t.Fatal(m)
	}
	if _, ok := d.rates(d, 2)["latency"]; ok {
		t.Fatal("idle disk should not have measured latency")
	}
	if _, ok := d.rates(newer, 2)["iops"]; ok {
		t.Fatal("counter rollback")
	}
	if _, _, ok := linuxDiskRow("0 0 ../../sda 1 2 3 4 5 6 7 8 9 0 0"); ok {
		t.Fatal("path accepted")
	}
	disks := linuxMounts("1 2 1:1 / / rw - ext4 /dev/sda rw\n2 3 1:1 / /alias rw - ext4 /dev/sda rw\n3 4 2:1 / / rw - nfs server:/data rw")
	if len(disks) != 1 || disks[0].Letter != "/" || disks[0].Total <= 0 {
		t.Fatal(disks)
	}
}

func TestLinuxAdapter(t *testing.T) {
	first, ok := linuxNICRow("eth0: 0 1 2 3 4 5 6 7 0 5 7 8 0 0 0 0")
	if !ok {
		t.Fatal("parse error")
	}
	current, ok := linuxNICRow("eth0: 1048576 5 3 4 0 0 0 0 2097152 15 8 11 0 0 0 0")
	m := current.rates(first, 2)
	if !ok || m["rx"] != 0.5 || m["tx"] != 1 || m["netErrors"] != 1 || m["netDiscards"] != 2 || m["rxPackets"] != 2 || m["txPackets"] != 5 {
		t.Fatal(m)
	}
	if _, ok := first.rates(current, 2)["tx"]; ok {
		t.Fatal("reset")
	}
	current.name = "eth1"
	if _, ok := current.rates(first, 2)["rx"]; ok {
		t.Fatal("reused interface")
	}
	if _, ok := linuxNICRow("eth0: bad counter"); ok {
		t.Fatal("truncated line")
	}
}

func TestLinuxHwmon(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "hwmon1")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	for k, v := range map[string]string{
		"name": "coretemp", "temp1_label": "Package id 0", "temp1_input": "47250", "temp1_crit": "110000", "temp1_max": "95000",
		"temp2_input": "129000", "temp2_fault": "1", "temp3_input": "INVALID", "fan1_input": "0", "fan1_target": "900", "power2_average": "1500000",
	} {
		if err := os.WriteFile(filepath.Join(dir, k), []byte(v), 0600); err != nil {
			t.Fatal(err)
		}
	}
	sys := linuxSample()
	readHwmon(&sys, root, "")
	if len(sys.Sensors) != 3 || sys.Values["cpuTemp"] != 47.25 || sys.Capabilities["temperature"] != "available" || sys.Capabilities["fan"] != "available" {
		t.Fatal(sys.Sensors, sys.Capabilities)
	}
	if sys.Sensors[0].Unit != "RPM" || sys.Sensors[0].Value != 0 || sys.Sensors[1].Value != 1.5 {
		t.Fatal(sys.Sensors)
	}
	if _, ok := sys.Values["cpuPower"]; ok || sys.Capabilities["power"] == "available" {
		t.Fatal("arbitrary channel tagged as CPU package")
	}
	if linuxReadStatus(os.ErrPermission) != "permission" || linuxReadStatus(os.ErrNotExist) != "unsupported" {
		t.Fatal("permissions")
	}
	sys = linuxSample()
	r := NewWithSensors(false, false)
	defer r.Close()
	r.readLinuxSensors(&sys, 1)
	if sys.SensorStatus != "disabled" || sys.Capabilities["power"] != "disabled" {
		t.Fatal(sys)
	}
}

func TestLinuxPackagePower(t *testing.T) {
	var r Reader
	root := t.TempDir()
	for _, domain := range []string{"intel-rapl:0", "intel-rapl:0:1"} {
		dir := filepath.Join(root, domain)
		if err := os.Mkdir(dir, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "name"), []byte("package-0"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	read := func(energy string) Metrics {
		sys := linuxSample()
		if err := os.WriteFile(filepath.Join(root, "intel-rapl:0", "energy_uj"), []byte(energy), 0600); err != nil {
			t.Fatal(err)
		}
		r.readRAPL(&sys, root, 2)
		return sys.Values
	}
	if len(read("10000")) != 0 {
		t.Fatal("first delta")
	}
	if n := read("40010000")["cpuPower"]; n != 20 {
		t.Fatal(n)
	}
	if len(read("1")) != 0 {
		t.Fatal("rollover")
	}
}

func TestLinuxNvidia(t *testing.T) {
	gpus := linuxNvidiaRows("bad line\n0, NVIDIA RTX, 610.88, 8192, 1536, 6500, 0, 101, 40, 17.2, 55, 2000, 3100, [N/A], P8, 943\n1, Device, 610.88, N/A, N/A, N/A, NaN, N/A, +Inf, [Not Supported], N/A, 1500, N/A, 20, N/A, N/A")
	if len(gpus) != 2 || gpus[0].Total != 8 || gpus[0].Values["vram"] != 1.5 || gpus[0].Limit != 55 || gpus[0].Values["pstate"] != 8 || gpus[0].Name != "NVIDIA RTX" {
		t.Fatal(gpus)
	}
	if v, ok := gpus[0].Values["gpu"]; !ok || v != 0 {
		t.Fatal("idle load omitted")
	}
	if _, ok := gpus[0].Values["fan"]; ok {
		t.Fatal("fan fabricated")
	}
	if _, ok := gpus[0].Values["bus"]; ok {
		t.Fatal("invalid percent")
	}
	if len(gpus[1].Values) != 2 || gpus[1].Values["fan"] != 20 || gpus[1].Values["clock"] != 1500 {
		t.Fatal(gpus)
	}
}
