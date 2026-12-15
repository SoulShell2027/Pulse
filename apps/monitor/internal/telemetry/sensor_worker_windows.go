package telemetry

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"time"
)

func parseSensors(data []byte, at time.Time) boardSample {
	var frame struct {
		Status  string
		Sensors []struct {
			ID, Device, Name, Kind string
			Value                  *float64
		}
	}
	bad := boardSample{status: "error"}
	if json.Unmarshal(data, &frame) != nil || len(frame.Sensors) > 2048 {
		return bad
	}
	b := boardSample{status: frame.Status, at: at}
	switch frame.Status {
	case "unavailable":
		return b
	case "ok", "limited":
	default:
		return bad
	}
	for _, s := range frame.Sensors {
		if s.Value != nil {
			b.addDevice(s.ID, s.Device, s.Name, s.Kind, *s.Value)
		}
	}
	if b.status == "ok" && len(b.sensors) == 0 {
		b.status = "unavailable"
	}
	return b
}

type sensorWorker struct {
	requests chan struct{}
	results  chan boardSample
	done     chan struct{}
	cancel   context.CancelFunc
	// Only touched by the main, two-second sampler.
	source, status string
	waiting        bool
	retry          time.Time
}

func newSensorWorker(enabled, requestAdmin bool) *sensorWorker {
	if !enabled {
		return &sensorWorker{source: "none", status: "disabled"}
	}
	path, err := os.Executable()
	if err != nil || sensorManifestDigest == "" {
		return &sensorWorker{source: "none", status: "unavailable"}
	}
	return startSensorWorker(filepath.Join(filepath.Dir(path), "sensors"), sensorManifestDigest, requestAdmin)
}

func startSensorWorker(dir, digest string, requestAdmin bool) *sensorWorker {
	ctx, cancel := context.WithCancel(context.Background())
	w := &sensorWorker{
		requests: make(chan struct{}, 1), results: make(chan boardSample, 1),
		done: make(chan struct{}), cancel: cancel, source: "none", status: "starting",
	}
	go func() {
		defer close(w.done)
		var p *sensorProcess
		defer func() {
			if p != nil {
				p.close()
			}
		}()
		for {
			select {
			case <-ctx.Done():
				return
			case <-w.requests:
			}
			timeout := 5 * time.Second
			if p == nil {
				timeout = 15 * time.Second // Allow initial driver and device discovery.
				if requestAdmin {
					timeout = 90 * time.Second // Allow time for the one interactive prompt.
				}
				var err error
				p, err = launchSensor(ctx, dir, digest, requestAdmin)
				// Even a failed launch consumes the opt-in. Background recovery
				// must never produce an unexpected prompt later in the session.
				requestAdmin = false
				if err != nil {
					w.results <- boardSample{status: "error"}
					continue
				}
			}
			frame := p.read(ctx, timeout)
			w.results <- frame
			// Limited access or no supported devices are valid replies.
			if frame.status == "error" {
				p.close()
				p = nil
			}
		}
	}()
	return w
}

func (w *sensorWorker) close() {
	if w == nil || w.cancel == nil {
		return
	}
	w.cancel()
	select {
	case <-w.done:
	case <-time.After(2 * time.Second):
		// Do not hold up a Windows service stop on an unresponsive disk.
	}
}

// At most one outstanding request and one use of any given frame. Sending
// on the buffered channel never waits for process creation, I/O or shutdown.
func (w *sensorWorker) sample(sys *System, now time.Time) {
	if w == nil {
		sys.SensorSource, sys.SensorStatus = "none", "disabled"
		return
	}
	select {
	case b := <-w.results:
		w.waiting = false
		switch {
		case b.status == "error":
			w.source, w.status = "none", "error"
			w.retry = now.Add(30 * time.Second)
		case now.Sub(b.at) > 5*time.Second:
			w.source, w.status = "integrated", "starting"
		default:
			w.source, w.status = "integrated", b.status
			b.publish(sys)
		}
	default:
		if w.waiting {
			w.status = "starting"
		}
	}
	sys.SensorSource, sys.SensorStatus = w.source, w.status
	if w.requests != nil && !w.waiting && !now.Before(w.retry) {
		w.waiting = true
		w.requests <- struct{}{}
	}
}
