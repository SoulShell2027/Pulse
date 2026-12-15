package telemetry

import (
	"bufio"
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// A copy of this test executable acts as the pipe peer, without a .NET
// runtime, a real sensor, elevated privileges, or any command shell.
func TestMain(m *testing.M) {
	if filepath.Base(os.Args[0]) != helperName {
		os.Exit(m.Run())
	}
	mode, err := os.ReadFile("fixture.cfg")
	prompt := string(mode) == "prompt" && len(os.Args) == 2 && os.Args[1] == "--request-admin"
	if err != nil || (len(os.Args) != 1 && !prompt) || os.Getenv("PULSE_TEST_PARENT_ONLY") != "" {
		os.Exit(2)
	}
	count := 0
	input := bufio.NewScanner(os.Stdin)
	for input.Scan() {
		if input.Text() != "read" {
			os.Exit(3)
		}
		count++
		if prompt && count > 1 {
			os.Exit(5) // Exercise the non-interactive restart path.
		}
		switch string(mode) {
		case "hang":
			time.Sleep(60 * time.Second)
		case "crash":
			os.Exit(4)
		case "bad":
			fmt.Println("invalid")
		default:
			if prompt {
				count += 100
			}
			fmt.Printf("{\"status\":\"ok\",\"sensors\":[{\"id\":\"/intelcpu/0/power/0\",\"device\":\"CPU\",\"name\":\"CPU Package\",\"kind\":\"Power\",\"value\":%d}]}\n", count)
		}
	}
	os.Exit(0)
}

func fixture(t *testing.T, mode string) (dir, digest string) {
	t.Helper()
	dir = filepath.Join(t.TempDir(), "传感器 test")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	binary, err := os.ReadFile(exe)
	if err != nil {
		t.Fatal(err)
	}
	manifest := fmt.Sprintf("%x  %s\r\n%x  fixture.cfg\r\n", sha256.Sum256(binary), helperName, sha256.Sum256([]byte(mode)))
	for name, data := range map[string][]byte{helperName: binary, "fixture.cfg": []byte(mode), manifestName: []byte(manifest)} {
		if err := os.WriteFile(filepath.Join(dir, name), data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	return dir, fmt.Sprintf("%x", sha256.Sum256([]byte(manifest)))
}

func TestIntegratedSensors(t *testing.T) {
	dir, digest := fixture(t, "ok")
	t.Setenv("PULSE_TEST_PARENT_ONLY", "not passed along")
	p, err := launchSensor(t.Context(), dir, strings.ToUpper(digest), false)
	if err != nil {
		t.Fatal(err)
	}
	defer p.close()
	for count := 1; count <= 2; count++ {
		got := p.read(t.Context(), 5*time.Second)
		sys := System{Values: Metrics{}}
		got.publish(&sys)
		if got.status != "ok" || len(got.sensors) != 1 || sys.Values["cpuPower"] != float64(count) || got.sensors[0].Device != "CPU" {
			t.Fatalf("bad frame %d: %#v", count, got)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "fixture.cfg"), []byte("changed"), 0600); err == nil {
		t.Fatal("unlocked dependency")
	}
}

func TestSensorIntegrity(t *testing.T) {
	dir, digest := fixture(t, "ok")
	reject := func(d string) {
		t.Helper()
		if bundle, err := verifySensors(dir, d); err == nil {
			bundle.close()
			t.Fatal("accepted an unverified module")
		}
	}
	reject("")
	reject(strings.Repeat("0", 64))
	dependency := filepath.Join(dir, "fixture.cfg")
	if err := os.WriteFile(dependency, []byte("tamper"), 0600); err != nil {
		t.Fatal(err)
	}
	reject(digest)
	if err := os.WriteFile(dependency, []byte("ok"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "extra.dll"), []byte("extra"), 0600); err != nil {
		t.Fatal(err)
	}
	reject(digest)
}

func TestSensorFailures(t *testing.T) {
	for _, mode := range []string{"bad", "crash", "hang"} {
		t.Run(mode, func(t *testing.T) {
			dir, digest := fixture(t, mode)
			p, err := launchSensor(t.Context(), dir, digest, false)
			if err != nil {
				t.Fatal(err)
			}
			start := time.Now()
			b := p.read(t.Context(), 400*time.Millisecond)
			p.close()
			if b.status != "error" || time.Since(start) > 4*time.Second || !p.cmd.ProcessState.Exited() {
				t.Fatalf("failed to collect terminated helper: %#v, %v", b, p.cmd.ProcessState)
			}
		})
	}
}

func TestSensorWorker(t *testing.T) {
	dir, digest := fixture(t, "ok")
	w := startSensorWorker(dir, digest, false)
	defer w.close()
	sys := System{Values: Metrics{}}
	w.sample(&sys, time.Now())
	if sys.SensorStatus != "starting" {
		t.Fatal(sys.SensorStatus)
	}
	deadline := time.Now().Add(4 * time.Second)
	for len(w.results) == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	w.sample(&sys, time.Now())
	if sys.SensorSource != "integrated" || sys.Values["cpuPower"] != 1 {
		t.Fatal(sys)
	}
	w.close()
	if err := os.WriteFile(filepath.Join(dir, "fixture.cfg"), []byte("ok"), 0600); err != nil {
		t.Fatal("module still pinned after shutdown", err)
	}
}

func TestSensorRecovery(t *testing.T) {
	now := time.Now()
	w := &sensorWorker{requests: make(chan struct{}, 1), results: make(chan boardSample, 1)}
	sys := System{Values: Metrics{}}
	w.results <- boardSample{status: "error"}
	w.sample(&sys, now)
	w.sample(&sys, now.Add(20*time.Second))
	if len(w.requests) != 0 || sys.SensorStatus != "error" {
		t.Fatal("missing cooldown")
	}
	w.sample(&sys, now.Add(31*time.Second))
	if len(w.requests) != 1 {
		t.Fatal("worker did not retry")
	}
	<-w.requests
	stale := boardSample{status: "ok", at: now}
	stale.add("/intelcpu/0/power/0", "CPU Package", "Power", 100)
	w.results <- stale
	w.sample(&sys, now.Add(32*time.Second))
	if len(sys.Values) != 0 {
		t.Fatal("stale readings published")
	}
	<-w.requests
	w.results <- boardSample{status: "limited", at: now.Add(32 * time.Second)}
	h := hostSensors{helper: w, nextProbe: now.Add(time.Minute), hardware: make(chan boardSample, 1)}
	h.board(&sys, now.Add(34*time.Second))
	if sys.SensorSource != "integrated" || sys.SensorStatus != "limited" {
		t.Fatal(sys)
	}
	<-w.requests
	w.results <- boardSample{status: "unavailable", at: now.Add(35 * time.Second)}
	b := boardSample{at: now.Add(35 * time.Second)}
	b.add("/amdcpu/0/temperature/0", "Core (Tctl/Tdie)", "Temperature", 48)
	h.hardware <- b
	h.board(&sys, now.Add(36*time.Second))
	if sys.SensorSource != "wmi" || sys.Values["cpuTemp"] != 48 {
		t.Fatal(sys)
	}
	disabled := newSensorWorker(false, true)
	disabled.sample(&sys, now)
	if sys.SensorStatus != "disabled" || disabled.requests != nil {
		t.Fatal("disabled helper running")
	}
}

func TestSensorPromptDoesNotRepeat(t *testing.T) {
	// The test executable only reports its arguments. It never requests UAC.
	dir, digest := fixture(t, "prompt")
	w := startSensorWorker(dir, digest, true)
	defer w.close()
	read := func() boardSample {
		t.Helper()
		w.requests <- struct{}{}
		select {
		case frame := <-w.results:
			return frame
		case <-time.After(5 * time.Second):
			t.Fatal("helper did not respond")
			return boardSample{}
		}
	}
	if first := read(); len(first.sensors) != 1 || first.sensors[0].Value != 101 {
		t.Fatal("expected the initial opt-in flag", first)
	}
	if failed := read(); failed.status != "error" {
		t.Fatal("expected helper exit", failed)
	}
	if next := read(); len(next.sensors) != 1 || next.sensors[0].Value != 1 {
		t.Fatal("restart must not request a second prompt", next)
	}
}

func TestSensorRows(t *testing.T) {
	b := parseSensors([]byte(`{"status":"limited","sensors":[
        {"id":"/intelcpu/0/temperature/0","name":"CPU Package","kind":"Temperature","value":63},
        {"id":"/intelcpu/0/temperature/0","name":"CPU Package","kind":"Temperature","value":78},
        {"id":"/intelcpu/0/power/0","name":"CPU Package","kind":"Power","value":null},
        {"id":"/controller/fan/0","name":"风扇","kind":"Fan","value":0},
        {"id":"/controller/fan/1","name":"风扇","kind":"Fan"},
        {"id":"/controller/fan/2","name":"转速","kind":"Fan","value":-1},
        {"id":"/controller/flow/1","name":"回路","kind":"Flow","value":10.5},
        {"id":"/controller/voltage/1","name":"电压","kind":"Voltage","value":12.1},
        {"id":"/controller/other/1","name":"其他","kind":"Unknown","value":42}
    ]}`), time.Now())
	sys := System{Values: Metrics{}}
	b.publish(&sys)
	if b.status != "limited" || len(sys.Sensors) != 4 || sys.Values["cpuTemp"] != 63 || len(sys.Values) != 1 {
		t.Fatal(b)
	}
	if b.sensors[2].Value != 0 || b.sensors[3].Unit != "L/h" || b.sensors[4].Unit != "V" {
		t.Fatal(b)
	}
}

func TestSensorSupplement(t *testing.T) {
	now := time.Now()
	first := boardSample{status: "limited", at: now}
	first.add("/intelcpu/0/temperature/0", "CPU Package", "Temperature", 50)
	first.add("/gpu-nvidia/0/fan/0", "GPU Fan", "Fan", 1000)
	extra := boardSample{at: now}
	extra.add("/intelcpu/0/temperature/0", "CPU Package", "Temperature", 60)
	extra.add("/intelcpu/0/temperature/1", "CPU Distance to TjMax", "Temperature", 66)
	extra.add("/intelcpu/0/power/0", "CPU Package", "Power", 115)
	extra.add("/intelcpu/0/power/2", "Integrated Graphics", "Power", 0)
	extra.add("/intelcpu/1/power/0", "CPU Package", "Power", 0)
	extra.add("/intelcpu/1/power/1", "CPU Cores", "Power", 0)
	extra.add("/gpu-nvidia/0/fan/0", "GPU Fan", "Fan", 1500)
	extra.filterPower()
	w := &sensorWorker{results: make(chan boardSample, 1)}
	h := hostSensors{helper: w, hardware: make(chan boardSample, 1), nextProbe: now.Add(time.Minute)}
	w.results <- first
	h.hardware <- extra
	sys := System{Values: Metrics{}}
	h.board(&sys, now)
	if sys.SensorSource != "integrated" || !sys.SensorWMI || len(sys.Sensors) != 4 ||
		sys.Values["cpuTemp"] != 50 || sys.Values["cpuPower"] != 115 {
		t.Fatalf("mixed sample: %#v", sys)
	}
	var rpm float64
	for _, row := range sys.Sensors {
		if row.Name == "GPU Fan" {
			rpm = row.Value
		}
	}
	if rpm != 1000 {
		t.Fatal("overwrote native sensor")
	}
	id := "/gpu-intel-integrated/%5C%5C%3Fdevice-instance/power/0"
	safe := sensorID(id)
	if strings.Contains(safe, "%") || strings.Contains(safe, "device-instance") || !strings.HasSuffix(safe, "/power/0") || safe != sensorID(id) {
		t.Fatalf("unexpected sensor ID %q", safe)
	}
}

func TestMemoryJunction(t *testing.T) {
	const name = "NVIDIA GeForce RTX 5090"
	s := Sensor{ID: "/gpu-nvidia/0/temperature/3", Device: name, Name: "GPU Memory Junction", Unit: "°C", Value: 48}
	card := func() GPU { return GPU{Name: name, Values: Metrics{}} }
	gpus := []GPU{{Name: "NVIDIA GeForce RTX 4090", Values: Metrics{}}, card()}
	fillMemoryTemperature(gpus, []Sensor{s})
	if gpus[1].Values["memTemp"] != 48 || len(gpus[0].Values) > 0 {
		t.Fatal("matched by ordinal instead of model")
	}
	gpus[1].Values["memTemp"] = 53
	fillMemoryTemperature(gpus, []Sensor{s})
	if gpus[1].Values["memTemp"] != 53 {
		t.Fatal("replaced NVML")
	}
	gpus = []GPU{card(), card()}
	fillMemoryTemperature(gpus, []Sensor{s})
	if len(gpus[0].Values)+len(gpus[1].Values) != 0 {
		t.Fatal("ambiguous NVML devices")
	}
	other := s
	other.ID = "/gpu-nvidia/1/temperature/3"
	fillMemoryTemperature(gpus[:1], []Sensor{s, other})
	if len(gpus[0].Values) != 0 {
		t.Fatal("ambiguous sensor devices")
	}
	for _, id := range []string{"/gpu-amd/0/temperature/3", "/gpu-nvidia/0/fan/0"} {
		other.ID = id
		fillMemoryTemperature(gpus[:1], []Sensor{other})
		if len(gpus[0].Values) != 0 {
			t.Fatal("wrong sensor family", id)
		}
	}
}
