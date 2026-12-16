package applications

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestTaskAdapterExactNames(t *testing.T) {
	for image, want := range map[string]string{
		"Blender.EXE": "blender", "FFmpeg": "ffmpeg", "ComfyUI": "comfyui", "LM Studio.exe": "lmstudio",
		"com.docker.backend": "docker", "dockerd": "docker", "vllm": "vllm", "ollama_llama_server": "ollama",
		"python.exe": "", "python3.13": "", "docker": "", "ffprobe": "", "blender-helper": "", "ffmpeg foo": "",
		"/bin/vllm": "", "ollama.exe.exe": "", "my-comfyui-render": "", "lms": "",
	} {
		if got := TaskAdapter(image); got != want {
			t.Errorf("adapter of %q = %q", image, got)
		}
	}
}

func TestTaskProcessOptInAndPrivacy(t *testing.T) {
	zero := 0.0
	procs := map[int]process{
		11: {name: "blender", started: 1000, cpu: &zero}, 12: {name: "ffmpeg"}, 13: {name: "python.exe"},
	}
	if out := taskProcesses(procs, nil); len(out) != 0 {
		t.Fatal("not authorized", out)
	}
	enabled := New("blender").taskAdapters
	rows := taskProcesses(procs, enabled)
	if len(rows) != 1 || rows[0].Adapter != "blender" || rows[0].PID != 11 || *rows[0].CPU != 0 || rows[0].RAM != nil {
		t.Fatal(rows)
	}
	s := Sample{TaskProcesses: rows}
	cloned := s.clone()
	*cloned.TaskProcesses[0].CPU = 23
	if *rows[0].CPU != 0 || zero != 0 {
		t.Fatal("cached values mutated")
	}
	raw, err := json.Marshal(s)
	if err != nil || strings.Contains(string(raw), "blender") {
		t.Fatalf("leaked private sample %s", raw)
	}
}
