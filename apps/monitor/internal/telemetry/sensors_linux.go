package telemetry

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Only live channels qualify. In particular *_max, *_crit and *_alarm are
// not measurements and pwm duty is not fan RPM.
func linuxChannel(file string) (kind, channel, unit string, scale float64) {
	prefix, _, _ := strings.Cut(file, "_")
	for _, spec := range []struct {
		stem, key, unit string
		scale           float64
	}{
		{"temp", "temperature", "°C", 1000}, {"fan", "fan", "RPM", 1}, {"power", "hwmonPower", "W", 1e6},
	} {
		index, ok := strings.CutPrefix(prefix, spec.stem)
		if !ok || file != prefix+"_input" && !(spec.stem == "power" && file == prefix+"_average") {
			continue
		}
		if _, e := strconv.ParseUint(index, 10, 16); e == nil {
			return spec.key, prefix, spec.unit, spec.scale
		}
	}
	return
}

func linuxSensorFailure(sys *System, key, status string) {
	// hwmon power channels can belong to a GPU or peripheral. Only RAPL
	// establishes the CPU package power capability consumed by the dashboard.
	if key == "hwmonPower" {
		return
	}
	if old := sys.Capabilities[key]; old != "available" && old != "permission" {
		sys.Capabilities[key] = status
	}
}

func linuxMax(m Metrics, k string, value float64) {
	if v, ok := m[k]; !ok || v < value {
		m[k] = value
	}
}

func (r *Reader) readLinuxSensors(sys *System, seconds float64) {
	if !r.enabled {
		sys.SensorStatus = "disabled"
		for _, k := range []string{"temperature", "power", "fan"} {
			sys.Capabilities[k] = "disabled"
		}
		return
	}
	readHwmon(sys, "/sys/class/hwmon", "/sys/block")
	r.readRAPL(sys, "/sys/class/powercap", seconds)
	switch {
	case len(sys.Sensors) > 0:
		sys.SensorStatus = "ok"
	case sys.Capabilities["temperature"] == "permission" || sys.Capabilities["power"] == "permission" || sys.Capabilities["fan"] == "permission":
		sys.SensorStatus = "limited"
	default:
		sys.SensorStatus = "unavailable"
	}
}

func readHwmon(sys *System, root, block string) {
	devices, err := os.ReadDir(root)
	if err != nil {
		for _, k := range []string{"temperature", "fan"} {
			linuxSensorFailure(sys, k, linuxReadStatus(err))
		}
		return
	}
	for _, dev := range devices {
		path := filepath.Join(root, dev.Name())
		device := linuxText(path + "/name")
		if device == "" {
			device = dev.Name()
		}
		files, err := os.ReadDir(path)
		if err != nil {
			for _, k := range []string{"temperature", "fan"} {
				linuxSensorFailure(sys, k, linuxReadStatus(err))
			}
			continue
		}
		cpu := device == "coretemp" || device == "k10temp" || device == "zenpower" || device == "cpu_thermal"
		id := "/hwmon/" + dev.Name() + "/"
		if cpu {
			id = "/cpu/" + dev.Name() + "/"
		}
		for _, file := range files {
			k, ch, unit, scale := linuxChannel(file.Name())
			if k == "" {
				continue
			}
			if linuxText(path+"/"+ch+"_fault") == "1" || linuxText(path+"/"+ch+"_enable") == "0" {
				linuxSensorFailure(sys, k, "unavailable")
				continue
			}
			raw, e := os.ReadFile(path + "/" + file.Name())
			if e != nil {
				linuxSensorFailure(sys, k, linuxReadStatus(e))
				continue
			}
			n, e := strconv.ParseInt(strings.TrimSpace(string(raw)), 10, 64)
			v := float64(n) / scale
			if e != nil || (unit == "°C" && (v < -50 || v > 200)) || (unit != "°C" && v < 0) {
				linuxSensorFailure(sys, k, "unavailable")
				continue
			}
			label := linuxText(path + "/" + ch + "_label")
			if label == "" {
				label = ch
			}
			if strings.HasSuffix(file.Name(), "_average") {
				label += " (average)"
			}
			sys.Sensors = append(sys.Sensors, Sensor{ID: id + file.Name(), Device: device, Name: label, Unit: unit, Value: v})
			if k != "hwmonPower" {
				sys.Capabilities[k] = "available"
			}
			if unit != "°C" {
				continue
			}
			switch {
			case device == "coretemp" && strings.HasPrefix(label, "Package id "),
				(device == "k10temp" || device == "zenpower") && label == "Tdie", device == "cpu_thermal":
				linuxMax(sys.Values, "cpuTemp", v)
			case device == "pch_thermal":
				linuxMax(sys.Values, "pchTemp", v)
			case device == "nvme" && label == "Composite":
				// Match actual controllers. hwmon and nvme numbering are unrelated.
				controller, e := filepath.EvalSymlinks(path + "/device")
				if e != nil {
					continue
				}
				for i, d := range sys.Drives {
					link, e := filepath.EvalSymlinks(filepath.Join(block, d.Name, "device"))
					if e == nil && controller == link {
						sys.Drives[i].Values["temp"] = v
						linuxMax(sys.Values, "driveTemp", v)
					}
				}
			}
		}
	}
}

// RAPL package domains are cumulative microjoules. Do not add subdomains
// (cores, DRAM, GPU) to the package, nor infer a value on reset or rollover.
func (r *Reader) readRAPL(sys *System, root string, seconds float64) {
	previous := r.energy
	r.energy = map[string]uint64{}
	dirs, err := os.ReadDir(root)
	if err != nil {
		if os.IsPermission(err) {
			linuxSensorFailure(sys, "power", "permission")
		}
		return
	}
	var watts float64
	packages, valid := 0, 0
	for _, dir := range dirs {
		if !strings.HasPrefix(dir.Name(), "intel-rapl:") || strings.Count(dir.Name(), ":") != 1 {
			continue
		}
		path := filepath.Join(root, dir.Name())
		packageName := linuxText(path + "/name")
		if !strings.HasPrefix(packageName, "package-") {
			continue
		}
		packages++
		raw, e := os.ReadFile(path + "/energy_uj")
		if e != nil {
			linuxSensorFailure(sys, "power", linuxReadStatus(e))
			continue
		}
		energy, e := strconv.ParseUint(strings.TrimSpace(string(raw)), 10, 64)
		if e != nil {
			linuxSensorFailure(sys, "power", "unavailable")
			continue
		}
		r.energy[packageName] = energy
		prev, ok := previous[packageName]
		if !ok || seconds <= 0 || energy < prev {
			linuxSensorFailure(sys, "power", "unavailable")
			continue
		}
		watts += float64(energy-prev) / 1e6 / seconds
		valid++
	}
	if valid > 0 && valid == packages {
		sys.Values["cpuPower"] = watts
		sys.Capabilities["power"] = "available"
		sys.Sensors = append(sys.Sensors, Sensor{ID: "/cpu/rapl/package", Device: "RAPL", Name: "CPU Package Power", Unit: "W", Value: watts})
	}
}
