package dashboard

import (
	"bytes"
	"crypto/rand"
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
)

type deviceTarget struct {
	Address netip.AddrPort `json:"address"`
	Alias   string         `json:"alias,omitempty"`
	Group   string         `json:"group,omitempty"`
	Apps    bool           `json:"apps,omitempty"`
	History bool           `json:"history,omitempty"`
}

type deviceConfig struct {
	path, legacy string
	prefix       netip.Prefix
}

func hostDevices(access Access, data string) deviceList {
	exe, err := os.Executable()
	if err != nil || data == "" {
		return deviceList{invalid: true}
	}
	return deviceConfig{
		path:   filepath.Join(data, ".pulse-devices-v1.json"),
		legacy: filepath.Join(filepath.Dir(exe), "devices.json"),
		prefix: access.prefix,
	}.open()
}

func (c deviceConfig) open() deviceList {
	targets, err := c.read()
	var events *deviceTimeline
	if err != nil {
		log.Printf("Pulse: cannot load device list: %v", err)
	} else if c.path != "" {
		events = loadDeviceTimeline(filepath.Dir(c.path), targets)
	}
	return deviceList{config: c, targets: targets, invalid: err != nil, revision: rand.Text(), fetch: fetchPeer, events: events}
}

func decodeDeviceJSON(raw []byte, out any) bool {
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	return utf8.Valid(raw) && d.Decode(out) == nil && d.Decode(new(any)) == io.EOF
}

func validateDevices(targets []deviceTarget, prefix netip.Prefix) string {
	if targets == nil {
		return "invalid"
	}
	seen := make(map[netip.AddrPort]bool, len(targets))
	for i, target := range targets {
		addr := target.Address
		ip := addr.Addr()
		if !ip.Is4() || !ip.IsPrivate() || addr.Port() == 0 || strings.IndexFunc(target.Alias, unicode.IsControl) >= 0 {
			return "invalid"
		}
		if prefix.IsValid() && !prefix.Contains(ip) {
			return "subnet"
		}
		if seen[addr] {
			return "duplicate"
		}
		seen[addr] = true
		targets[i].Alias = strings.TrimSpace(target.Alias)
		targets[i].Group = strings.TrimSpace(target.Group)
		if utf8.RuneCountInString(targets[i].Alias) > 32 || utf8.RuneCountInString(targets[i].Group) > 24 || strings.IndexFunc(target.Group, unicode.IsControl) >= 0 {
			return "invalid"
		}
	}
	return ""
}

func readDeviceFile(path string, out any) error {
	return readBoundedDeviceFile(path, out, 0)
}

func readBoundedDeviceFile(path string, out any, maximum int64) error {
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if info.Mode().IsRegular() && (maximum == 0 || info.Size() <= maximum) {
		f, err := os.Open(path)
		if err != nil {
			return err
		}
		defer f.Close()
		// Accept a saved list of any size. A concurrent rewrite must not
		// let us consume an unbounded stream or import a truncated list.
		raw, err := io.ReadAll(io.LimitReader(f, info.Size()+1))
		if err != nil {
			return err
		}
		if int64(len(raw)) == info.Size() && decodeDeviceJSON(bytes.TrimPrefix(raw, []byte("\ufeff")), out) {
			return nil
		}
	}
	return errors.New("invalid device file: " + path)
}

// The executable directory may be read-only. Import the original array only
// until the first successful save, including an explicitly saved empty list.
func (c deviceConfig) read() ([]deviceTarget, error) {
	var targets []deviceTarget
	err := readDeviceFile(c.path, &targets)
	if errors.Is(err, os.ErrNotExist) {
		var legacy []netip.AddrPort
		err = readDeviceFile(c.legacy, &legacy)
		if errors.Is(err, os.ErrNotExist) {
			return []deviceTarget{}, nil
		}
		if legacy != nil {
			targets = make([]deviceTarget, len(legacy))
			for i, addr := range legacy {
				targets[i].Address = addr
			}
		}
	}
	if err != nil {
		return nil, err
	}
	if reason := validateDevices(targets, c.prefix); reason != "" {
		return nil, errors.New("cannot use device list: " + reason)
	}
	return targets, nil
}

func (c deviceConfig) save(targets []deviceTarget) error {
	return writeDeviceJSON(c.path, targets)
}

func writeDeviceJSON(path string, value any) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".pulse-devices-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	err = json.NewEncoder(tmp).Encode(value)
	if err == nil {
		err = tmp.Sync()
	}
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}
