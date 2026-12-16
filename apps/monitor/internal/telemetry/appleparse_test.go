package telemetry

import (
	"maps"
	"slices"
	"testing"
)

func TestAppleCoresUseLogicalIDAndDeltas(t *testing.T) {
	topology := `+-o cpu0@0
  "cluster-type" = <"P">
  "logical-cpu-id" = 1
 +-o cpu1@1
  "logical-cpu-id" = 0
  "cluster-type" = <"E">`
	classes := appleClasses(topology, 2)
	if !slices.Equal(classes, []string{"E", "P"}) || appleClasses(topology, 3) != nil || appleClasses(topology+topology, 2) != nil {
		t.Fatalf("unexpected device tree mapping %v", classes)
	}
	old := []appleCPUTicks{{125, 4, 40, 3}, {959, 0, 0, 0}}
	cur := []appleCPUTicks{{125, 4, 50, 3}, {962, 1, 5, 1}}
	s := System{Threads: 2, Values: Metrics{}}
	appleCoreLoads(&s, nil, old, classes)
	if len(s.Cores) != 2 || s.Cores[0].Load != nil || len(s.Values) != 0 {
		t.Fatal("first sample showed CPU load")
	}
	s.Cores = nil
	appleCoreLoads(&s, old, cur, classes)
	if !maps.Equal(s.Values, Metrics{"cpu": 25, "pLoad": 50, "eLoad": 0}) || s.Cores[0].Load == nil || *s.Cores[0].Load != 0 {
		t.Fatalf("invalid core load: %v", s)
	}
	s = System{Threads: 2, Values: Metrics{}}
	appleCoreLoads(&s, cur, old, classes)
	if len(s.Values) > 0 {
		t.Fatalf("counter reset produced readings %v", s.Values)
	}
}

func TestAppleMemoryAndCPUFallback(t *testing.T) {
	s := System{Total: 24, Values: Metrics{}}
	if appleVMStat(&s, "Pages free: 10.", 16384) || appleMemory(&s, 1<<30, 0, 16384) {
		t.Fatal("invalid data accepted")
	}
	if !appleVMStat(&s, "Pages free:    65536.\nPages inactive:   131072.\nPages speculative: 65536.\n", 16384) || !maps.Equal(s.Values, Metrics{"ram": 21, "available": 3}) {
		t.Fatal(s.Values)
	}
	first := "CPU usage: 62.0% user, 13.0% sys, 25.0% idle\n"
	appleCPUFallback(first, s.Values)
	if _, ok := s.Values["cpu"]; ok {
		t.Fatal("used since-boot sample")
	}
	appleCPUFallback(first+"CPU usage: 12.5% user, 2.0% sys, 85.5% idle\n", s.Values)
	if s.Values["cpu"] != 14.5 {
		t.Fatal(s.Values)
	}
}

func TestAppleAcceleratorUsesReportedLoadWithoutDedicatedVRAM(t *testing.T) {
	gpus := appleGPUInfo(`+-o AGXAccelerator
 "gpu-core-count" = 10
 "PerformanceStatistics" = {"Device Utilization %"=0,"Alloc system memory"=1234567890}
 `, "Apple M4", true)
	if len(gpus) != 1 || !gpus[0].Unified || gpus[0].Total != 0 || !maps.Equal(gpus[0].Values, Metrics{"gpu": 0, "gpuCores": 10}) {
		t.Fatal(gpus)
	}
	unknown := appleGPUInfo(`"PerformanceStatistics"={"Device Utilization %"=101}`, "Apple M4", true)
	if len(unknown) != 1 || len(unknown[0].Values) > 0 {
		t.Fatal(unknown)
	}
	if len(appleGPUInfo(`"model"="unrelated"`, "", false)) != 0 {
		t.Fatal("unrelated property produced GPU")
	}
}

func TestAppleBlockStatisticsAndRateResets(t *testing.T) {
	text := `+-o IOBlockStorageDriver
   "Statistics" = {"Bytes (Read)"=10485760,"Bytes (Write)"=500,"Operations (Write)"=42,"Operations (Read)"=123}
   +-o APPLE SSD Media
      "BSD Name" = "disk0"
   +-o IOBlockStorageDriver
    "Statistics" = {"Bytes (Read)"=100,"Bytes (Write)"=200}
     "BSD Name" = "disk20"
   +-o IOBlockStorageDriver
    "Statistics" = {"Bytes (Read)"=0}
     "BSD Name" = "disk21"`
	drives := appleDiskStats(text)
	if len(drives) != 2 || drives[20].write != 200 || drives[20].hasOps {
		t.Fatal(drives)
	}
	rates := appleDiskRates(drives[0], appleIO{8 * MiB, 500, 123, 40, true}, 2)
	if !maps.Equal(rates, Metrics{"read": 1, "write": 0, "iops": 1}) {
		t.Fatal(rates)
	}
	if len(appleDiskRates(drives[20], drives[0], 2)) != 0 || len(appleDiskRates(drives[0], drives[0], 0)) != 0 {
		t.Fatal("negative or invalid counter delta accepted")
	}
}

func TestApplePowerReadingsAreTypedAndIndependent(t *testing.T) {
	v, status := applePower(`
 CPU Power: 3300 mW
 GPU Power: 1.25 W
 ANE Power: 0 mW
 Combined Power (CPU + GPU + ANE): 4550 mW
 GPU HW active frequency: 444 MHz
 GPU HW active residency: 8.2% (444 MHz: 3.0%)
 Current pressure level: Nominal
 Fan: 0 rpm
 CPU die temperature: 49.8 C
 GPU die temperature: 50 C`)
	if status != "nominal" || !maps.Equal(v, Metrics{"cpuPower": 3.3, "gpuPower": 1.25, "anePower": 0, "clock": 444, "gpu": 8.2, "fan": 0, "cpuTemp": 49.8, "gpuTemp": 50}) {
		t.Fatalf("%s %v", status, v)
	}
	v, status = applePower("CPU Power: 9\nGPU Power: -2 W\nCPU Power: 50 C\nANE Power: 9999999 W\nCurrent pressure level: invalid\nCPU die temperature: 1024 C\n")
	if len(v) > 0 || status != "" {
		t.Fatal("invalid power payload", v, status)
	}
}

func TestAppleWirelessPort(t *testing.T) {
	got := appleWirelessPorts("Hardware Port: Ethernet\nDevice: en0\nHardware Port: Wi-Fi\nDevice: en1\nHardware Port: Thunderbolt 1\nDevice: en2\n")
	if len(got) != 1 || !got["en1"] {
		t.Fatal(got)
	}
}
