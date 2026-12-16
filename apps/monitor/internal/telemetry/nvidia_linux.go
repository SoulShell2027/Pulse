package telemetry

import (
	"context"
	"encoding/csv"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

const linuxNvidiaColumns = "index,name,driver_version,memory.total,memory.used,memory.free,utilization.gpu,utilization.memory,temperature.gpu,power.draw,power.limit,clocks.gr,clocks.max.gr,fan.speed,pstate,clocks.mem"

// nvidia-smi uses NVML without linking Pulse against a driver at build time.
// Never look up an executable in a working directory or a user-supplied PATH.
func (r *Reader) readNvidia(now time.Time) []GPU {
	if now.Before(r.gpuRetry) {
		return []GPU{}
	}
	r.gpuRetry = now.Add(30 * time.Second)
	if r.smi == "" {
		r.gpuStatus = "unsupported"
		for _, path := range []string{"/usr/bin/nvidia-smi", "/usr/lib/wsl/lib/nvidia-smi", "/usr/local/nvidia/bin/nvidia-smi"} {
			info, e := os.Stat(path)
			if e == nil && info.Mode().IsRegular() && info.Mode().Perm()&0111 != 0 {
				r.smi = path
				break
			}
			if os.IsPermission(e) || e == nil {
				r.gpuStatus = "permission"
			}
		}
		if r.smi == "" {
			return []GPU{}
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 1200*time.Millisecond)
	defer cancel()
	cmd := exec.CommandContext(ctx, r.smi, "--query-gpu="+linuxNvidiaColumns, "--format=csv,noheader,nounits")
	cmd.WaitDelay = 100 * time.Millisecond
	cmd.Env = append(os.Environ(), "LC_ALL=C")
	output, e := cmd.Output()
	r.gpuStatus = "unavailable"
	if e != nil {
		if os.IsPermission(e) || (cmd.ProcessState != nil && cmd.ProcessState.ExitCode() == 4) {
			r.gpuStatus = "permission"
		}
		r.smi = ""
		return []GPU{}
	}
	gpus := linuxNvidiaRows(string(output))
	if len(gpus) != 0 {
		r.gpuStatus = "available"
		r.gpuRetry = time.Time{}
	}
	return gpus
}

func linuxNvidiaRows(text string) []GPU {
	devices := []GPU{}
	for line := range strings.Lines(text) {
		parser := csv.NewReader(strings.NewReader(line))
		parser.TrimLeadingSpace = true
		parser.FieldsPerRecord = strings.Count(linuxNvidiaColumns, ",") + 1
		row, err := parser.Read()
		if err != nil {
			continue
		}
		index, err := strconv.ParseUint(row[0], 10, 16)
		if err != nil || row[1] == "" {
			continue
		}
		m := Metrics{}
		gpu := GPU{Index: int(index), Name: row[1], Driver: row[2], Values: m}
		if n, ok := linuxFloat(row[3]); ok {
			gpu.Total = n / 1024
		}
		if n, ok := linuxFloat(row[10]); ok {
			gpu.Limit = n
		}
		if n, ok := linuxFloat(row[12]); ok && n < 100000 {
			gpu.MaxClock = int(n)
		}
		for i, k := range map[int]string{4: "vram", 5: "free", 6: "gpu", 7: "bus", 8: "temp", 9: "power", 11: "clock", 13: "fan", 15: "memClock"} {
			// Omit N/A, [Not Supported], infinities and malformed fields.
			if n, ok := linuxFloat(row[i]); ok {
				if k == "vram" || k == "free" {
					n /= 1024
				}
				if (k == "gpu" || k == "bus" || k == "fan") && n > 100 {
					continue
				}
				m[k] = n
			}
		}
		if state, ok := strings.CutPrefix(row[14], "P"); ok {
			if n, e := strconv.ParseUint(state, 10, 4); e == nil {
				m["pstate"] = float64(n)
			}
		}
		if n, ok := m["power"]; ok && gpu.Limit > 0 {
			m["powerHeadroom"] = max(0, gpu.Limit-n)
		}
		devices = append(devices, gpu)
	}
	return devices
}
