package dashboard

import "pulse.local/monitor/internal/telemetry"

// The Windows reader already supplies GPU engine and memory counters.
func (m *Monitor) AttachProcesses(*telemetry.Snapshot) {}
