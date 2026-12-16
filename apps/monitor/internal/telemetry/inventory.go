package telemetry

import (
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Read only explicitly named vendor/model fields. Reject common placeholders
// and identifiers emitted in place of those fields by some firmware.
var identifier = regexp.MustCompile("(?i)^(?:[[:xdigit:]]{24,}|[[:xdigit:]]{8}-(?:[[:xdigit:]]{4}-){3}[[:xdigit:]]{12})$|\\b(?:serial(?:number)?|s/n|uuid|asset tag)\\b")

func inventoryLabel(s string) string {
	s = strings.TrimSpace(s)
	if len(s) > 128 || !utf8.ValidString(s) || strings.IndexFunc(s, unicode.IsControl) >= 0 || strings.ContainsAny(s, "\\@<>") || identifier.MatchString(s) {
		return ""
	}
	switch strings.ToLower(strings.Trim(s, " .-_")) {
	case "", "0", "n/a", "not applicable", "not available", "not specified", "not set", "unknown", "none", "invalid", "default", "default string", "o.e.m", "oem", "to be filled by o.e.m", "to be filled by oem", "system manufacturer", "system product name", "system version", "base board product name", "base board manufacturer", "all series", "computer":
		return ""
	}
	return s
}

func capacityGiB(s string, unit uint64) float64 {
	n, err := strconv.ParseUint(s, 10, 64)
	if err != nil || unit == 0 || n == 0 || n > (1<<63-1)/unit {
		return 0
	}
	return float64(n*unit) / GiB
}

// Preserve the existing LAN snapshot contract. Only a direct local dashboard
// may receive the extra inventory. Never modify the shared sample or its slices.
func (s System) Shared() System {
	s.Manufacturer = ""
	switch s.Platform {
	case "windows":
		s.Model, s.Chassis = "", ""
	case "linux":
		s.Board = nil
		if s.Chassis != "desktop" && s.Chassis != "server" {
			s.Chassis = ""
		}
	}
	s.Modules = slices.Clone(s.Modules)
	for i := range s.Modules {
		s.Modules[i].Type, s.Modules[i].FormFactor = "", ""
	}
	s.Drives = slices.Clone(s.Drives)
	for i := range s.Drives {
		s.Drives[i].Capacity, s.Drives[i].Bus = 0, ""
	}
	return s
}
