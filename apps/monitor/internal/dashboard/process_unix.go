//go:build linux || darwin

package dashboard

import (
	"pulse.local/monitor/internal/applications"
	"pulse.local/monitor/internal/telemetry"
)

// Use the same OS sample as the app inspector. Do not run a second process
// scan during hardware polling, or map system RAM onto dedicated VRAM.
func (m *Monitor) AttachProcesses(s *telemetry.Snapshot) {
	c, ok := m.source.(*applications.Collector)
	if !ok {
		return
	}
	rows := c.Processes()
	s.Processes = make([]telemetry.Process, 0, len(rows))
	for _, p := range rows {
		s.Processes = append(s.Processes, telemetry.Process{PID: p.PID, Name: p.Name, Started: p.Started, CPU: p.CPU, RAM: p.RAM})
	}
}
