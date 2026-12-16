package dashboard

import (
	"context"
	"encoding/json"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"time"
	"unicode"

	"pulse.local/monitor/internal/history"
)

// Only the local dashboard may combine extra data its operator selected.
// Resolve the destination from the validated list and never proxy a URL,
// raw response, credentials, cookies or redirects.
func (d *deviceList) grant(address, kind, revision string) (netip.AddrPort, bool) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if !d.invalid && d.config.path != "" && revision != "" && revision == d.revision {
		for _, t := range d.targets {
			if t.Address.String() == address && ((kind == "apps" && t.Apps) || (kind == "history" && t.History)) {
				return t.Address, true
			}
		}
	}
	return netip.AddrPort{}, false
}

type fleetBinding struct {
	Address string       `json:"address"`
	Port    int          `json:"port"`
	Target  string       `json:"target"`
	Product string       `json:"product,omitempty"`
	Process string       `json:"process,omitempty"`
	App     *appIdentity `json:"app,omitempty"`
	Current bool         `json:"current,omitempty"`
	Runtime struct {
		Probe *webCheck `json:"probe,omitempty"`
	} `json:"runtime"`
}
type fleetApps struct {
	Time      int64          `json:"time"`
	Partial   bool           `json:"partial"`
	Listeners []fleetBinding `json:"listeners"`
}

func (s *fleetApps) narrow(addr netip.AddrPort) {
	rows := []fleetBinding{}
	for _, b := range s.Listeners {
		// A peer cannot turn a shortcut into a link to a different host.
		if b.Target != addr.Addr().String() || (b.Address != "0.0.0.0" && b.Address != b.Target) || b.Port < 1 || b.Port > 65535 {
			continue
		}
		if b.App != nil && b.App.Protocol != "http" && b.App.Protocol != "https" {
			continue
		}
		b.Current = b.Current && b.Port == int(addr.Port())
		if strings.ContainsAny(b.Process, `/\:`) || strings.IndexFunc(b.Process, unicode.IsControl) >= 0 || b.Process == "." || b.Process == ".." || len(b.Process) > 100 {
			b.Process = ""
		}
		if b.App == nil && !b.Current {
			switch b.Port {
			case 80, 443, 3000, 3001, 4173, 4200, 5000, 5001, 5173, 5174, 7860, 8000, 8001, 8080, 8081, 8188, 8443, 8888, 9000, 9090, 9443, 11434:
			default:
				continue
			}
		}
		rows = append(rows, b)
	}
	s.Listeners = rows
}

type fleetTrend struct {
	Live struct {
		Time   int64 `json:"time"`
		System struct {
			Drives []struct {
				Health string `json:"health"`
			} `json:"drives"`
		} `json:"system"`
	} `json:"live"`
	History struct {
		Stats    map[string]history.Stat `json:"stats"`
		Insights struct {
			EnergyWh  *float64 `json:"energyWh"`
			EnergySec float64  `json:"energySec"`
			LoadSec   float64  `json:"loadSec"`
			BusySec   float64  `json:"busySec"`
		} `json:"insights"`
		Points []struct {
			T int64 `json:"t"`
			V struct {
				GPU *float64 `json:"gpu,omitempty"`
			} `json:"v"`
		} `json:"points"`
		Step int64 `json:"step"`
	} `json:"history"`
}

func (s *fleetTrend) narrow() {
	for k := range s.History.Stats {
		if k != "gpu" && k != "temp" && k != "power" && k != "vram" {
			delete(s.History.Stats, k)
		}
	}
}

func (d *deviceList) detail(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	kind := r.PathValue("kind")
	if !localDeviceRequest(r) || r.Method != "GET" {
		deviceError(w, 403, "forbidden")
		return
	}
	addr, ok := d.grant(q.Get("address"), kind, q.Get("revision"))
	if !ok {
		deviceError(w, 403, "forbidden")
		return
	}
	var path string
	var apps fleetApps
	var trend fleetTrend
	var out any
	switch kind {
	case "apps":
		path = "/api/apps"
		out = &apps
	case "history":
		span := q.Get("range")
		gpu, err := strconv.Atoi(q.Get("gpu"))
		if (span != "1h" && span != "24h" && span != "7d" && span != "30d") || err != nil || gpu < 0 || gpu > 31 {
			deviceError(w, 400, "invalid")
			return
		}
		path = "/api/snapshot?range=" + span + "&gpu=" + strconv.Itoa(gpu)
		out = &trend
	}
	ctx, cancel := context.WithTimeout(r.Context(), 4*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", "http://"+addr.String()+path, nil)
	if err != nil {
		deviceError(w, 400, "invalid")
		return
	}
	res, err := direct.RoundTrip(req)
	if err != nil {
		deviceError(w, 502, "unreachable")
		return
	}
	defer res.Body.Close()
	if res.StatusCode != 200 || !decodeLimited(res.Body, 4<<20, out) || (kind == "apps" && apps.Time <= 0) || (kind == "history" && trend.Live.Time <= 0) {
		deviceError(w, 502, "unreachable")
		return
	}
	if _, valid := d.grant(q.Get("address"), kind, q.Get("revision")); !valid {
		deviceError(w, 409, "conflict")
		return
	}
	apps.narrow(addr)
	trend.narrow()
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(out)
}
