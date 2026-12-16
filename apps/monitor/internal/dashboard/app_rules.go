package dashboard

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"unicode"
	"unicode/utf8"

	"pulse.local/monitor/internal/applications"
)

// Labels alone are passive. Only explicit host-side monitoring modes may
// contact a matching listener, with a fixed method and path.
type appIdentity struct {
	Name     string `json:"name"`
	Protocol string `json:"protocol"`
	Monitor  string `json:"monitor,omitempty"`
	Adapter  string `json:"-"`
}

type appKey struct {
	process string
	address netip.Addr
	port    int
}

type appRules map[appKey]*appIdentity

func hostAppRules() appRules {
	exe, err := os.Executable()
	if err != nil {
		return nil
	}
	rules, err := readAppRules(filepath.Join(filepath.Dir(exe), "apps.json"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Printf("Pulse: ignoring apps.json: %v", err)
	}
	return rules
}

func readAppRules(path string) (appRules, error) {
	const limit = 64 << 10
	invalid := errors.New("expected a JSON array of distinct application rules")
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > limit {
		return nil, invalid
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil {
		return nil, err
	}
	if len(data) > limit || !utf8.Valid(data) {
		return nil, invalid
	}
	data = bytes.TrimPrefix(data, []byte{0xef, 0xbb, 0xbf})
	var input []struct {
		Process string `json:"process"`
		Address string `json:"address"`
		Port    int    `json:"port"`
		Adapter string `json:"adapter"`
		appIdentity
	}
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if d.Decode(&input) != nil || input == nil || d.Decode(new(any)) != io.EOF {
		return nil, invalid
	}
	out := make(appRules, len(input))
	for _, r := range input {
		if r.Adapter != "" && !supportedAdapter(r.Adapter) {
			return nil, invalid
		}
		if r.Monitor == "process" {
			// A fixed adapter family is not a process pattern or a network target.
			key := processRuleKey(r.Adapter)
			if r.Adapter == "" || r.Address != "" || r.Port != 0 || r.Process != "" || r.Name != "" || r.Protocol != "" || out[key] != nil {
				return nil, invalid
			}
			out[key] = &appIdentity{Adapter: r.Adapter, Monitor: r.Monitor}
			continue
		}
		if nativeMode(r.Monitor) {
			if r.Adapter != "" && r.Adapter != r.Monitor {
				return nil, invalid
			}
			r.Adapter = r.Monitor
		}
		process := strings.ToLower(strings.TrimSpace(r.Process))
		name := strings.TrimSpace(r.Name)
		ip, err := netip.ParseAddr(r.Address)
		if err != nil || ip.Zone() != "" || ip.IsMulticast() || r.Port < 1 || r.Port > 65535 ||
			process == "" || len(process) > 255 || strings.ContainsAny(process, "/\\:*?") || strings.IndexFunc(process, unicode.IsControl) >= 0 ||
			name == "" || utf8.RuneCountInString(name) > 48 || strings.IndexFunc(name, unicode.IsControl) >= 0 ||
			(r.Protocol != "http" && r.Protocol != "https") ||
			(r.Monitor != "" && r.Monitor != "head" && r.Monitor != "get" && r.Monitor != "metrics" && !nativeMode(r.Monitor)) {
			return nil, invalid
		}
		key := appKey{process, ip.Unmap(), r.Port}
		if out[key] != nil {
			return nil, invalid
		}
		out[key] = &appIdentity{Name: name, Protocol: r.Protocol, Monitor: r.Monitor, Adapter: r.Adapter}
	}
	return out, nil
}

func (rules appRules) annotate(bindings []appBinding) {
	if len(rules) == 0 {
		return
	}
	for i := range bindings {
		b := &bindings[i]
		if b.Current || !applications.IsApplicationPID(b.PID) {
			continue
		}
		if ip, err := netip.ParseAddr(b.Address); err == nil {
			b.App = rules[appKey{strings.ToLower(b.Process), ip.Unmap(), b.Port}]
			if b.App != nil && b.App.taskOnly() {
				b.App = &appIdentity{Name: b.App.Name, Protocol: b.App.Protocol}
			}
		}
	}
}
