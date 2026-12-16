package applications

import "strings"

// Match only exact OS image names. A port, a Python runtime or a child
// process of an editor does not establish that a specific task is running.
func TaskAdapter(image string) string {
	switch strings.TrimSuffix(strings.ToLower(image), ".exe") {
	case "comfyui":
		return "comfyui"
	case "ollama", "ollama app", "ollama_llama_server":
		return "ollama"
	case "lm studio", "lmstudio":
		return "lmstudio"
	case "vllm":
		return "vllm"
	case "dockerd", "docker desktop", "com.docker.backend", "docker desktop backend":
		return "docker"
	case "blender":
		return "blender"
	case "ffmpeg":
		return "ffmpeg"
	}
	return ""
}

// No name, arguments, parent links, input paths or freeform fields.
type TaskProcess struct {
	Adapter  string
	PID      int
	Started  int64
	CPU, RAM *float64
}

func taskProcesses(table map[int]process, enabled map[string]bool) []TaskProcess {
	var out []TaskProcess
	for pid, p := range table {
		if !IsApplicationPID(pid) {
			continue
		}
		adapter := p.taskAdapter
		if adapter == "" {
			adapter = TaskAdapter(p.name)
		}
		if adapter != "" && enabled[adapter] {
			out = append(out, TaskProcess{adapter, pid, p.started, copyMetric(p.cpu), copyMetric(p.ram)})
		}
	}
	return out
}
