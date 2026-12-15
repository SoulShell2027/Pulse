package telemetry

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

func boardRow(chip string, kind string, index int, name string, value float64) Sensor {
	return Sensor{
		ID: fmt.Sprintf("/lpc/%s/0/%s/%d", chip, kind, index), Device: "Nuvoton " + strings.ToUpper(chip),
		Unit: map[string]string{"temperature": "°C", "voltage": "V", "fan": "RPM"}[kind], Name: name, Value: value,
	}
}

func TestAsusMatchedProfiles(t *testing.T) {
	for _, c := range []struct {
		product, chip, profile, fan5 string
		pch                          int
	}{
		{"PRIME Z890-P WIFI", "nct6701d", "prime-z890-p-wifi", "CPU 辅助风扇", 10},
		{"ROG STRIX Z790-A GAMING WIFI S", "nct6798d", "rog-strix-z790-a-gaming-wifi-s", "机箱风扇 4", 13},
	} {
		t.Run(c.profile, func(t *testing.T) {
			h := boardMonitor{info: BoardInfo{Manufacturer: "ASUSTeK COMPUTER INC.", Product: c.product, BIOS: "2401"}}
			sys := System{Sensors: []Sensor{
				boardRow(c.chip, "temperature", 0, "CPU Core", 103),
				boardRow(c.chip, "temperature", 1, "Temperature #1", 36.5),
				boardRow(c.chip, "temperature", 2, "Temperature #2", 30),
				boardRow(c.chip, "temperature", 4, "Temperature #4", 19),
				boardRow(c.chip, "fan", 4, "Fan #5", 0),
				boardRow(c.chip, "fan", 6, "Fan #7", 3072),
				boardRow(c.chip, "voltage", 11, "Voltage #12", .06),
				boardRow(c.chip, "voltage", 0, "Vcore", 1.23),
				boardRow(c.chip, "temperature", c.pch, "PCH_CHIP_TEMP", 48),
			}}
			original := append([]Sensor(nil), sys.Sensors...)
			h.annotate(&sys, time.Now())
			s := sys.Sensors
			if sys.Board == nil || sys.Board.Profile != c.profile || sys.Board.Chip != s[0].Device || h.info.Profile != "" {
				t.Fatalf("board %+v", sys.Board)
			}
			for i, v := range s {
				if v.ID != original[i].ID || v.Name != original[i].Name || v.Value != original[i].Value || v.Unit != original[i].Unit || v.Reason == "" || v.Confidence == "" {
					t.Fatalf("raw data lost or no evidence: %+v", v)
				}
				if v.RawOnly != (i == 3 || i == 6) {
					t.Fatalf("wrong visibility: %+v", v)
				}
			}
			if s[0].Channel != "PECI_0" || s[0].Confidence != "confirmed" || s[1].Channel != "CPUTIN" || s[2].Channel != "SYSTIN" || s[3].Channel != "AUXTIN1" || s[3].Confidence != "unknown" {
				t.Fatal(s[:4])
			}
			if s[4].Label != c.fan5 || s[4].Confidence != "inferred" || s[5].Confidence != "inferred" || !strings.Contains(s[5].Label, "泵") || s[8].Channel != "PCH_CHIP_TEMP" {
				t.Fatal(s[4:])
			}
			missing := System{}
			h.annotate(&missing, time.Now())
			if missing.Board == nil || missing.Board.Profile != "" || missing.Board.Chip != "" || sys.Board.Profile == "" {
				t.Fatal("persisted a stale match or mutated previous snapshot")
			}
		})
	}
}

func TestBoardReplaysMeasuredJumps(t *testing.T) {
	// Anonymized 2 s simultaneous samples from both boards.
	for _, c := range []struct {
		product, chip    string
		index            int
		aux              string
		a, b, cpuA, cpuB float64
	}{
		{"PRIME Z890-P WIFI", "nct6701d", 6, "AUXTIN3", 124, 29, 49, 50},
		{"ROG STRIX Z790-A GAMING WIFI S", "nct6798d", 3, "AUXTIN0", 27, 109, 42, 41},
		{"ROG STRIX Z790-A GAMING WIFI S", "nct6798d", 5, "AUXTIN2", 16, 116, 33, 35},
	} {
		h := boardMonitor{info: BoardInfo{Manufacturer: "ASUS", Product: c.product}}
		at := time.Now()
		read := func(sec int, v, cpu float64) Sensor {
			b := boardSample{}
			b.add("/intelcpu/0/temperature/0", "CPU Package", "Temperature", cpu)
			b.sensors = append(b.sensors, boardRow(c.chip, "temperature", c.index, fmt.Sprintf("Temperature #%d", c.index), v))
			b.sensors = append(b.sensors, boardRow(c.chip, "temperature", 7, "VRM", v))
			sys := System{Values: Metrics{}}
			b.publish(&sys)
			h.annotate(&sys, at.Add(time.Duration(sec)*time.Second))
			if sys.Values["cpuTemp"] != cpu || len(sys.Sensors) != 3 {
				t.Fatal("CPU measurement lost")
			}
			var aux Sensor
			for _, s := range sys.Sensors {
				if s.Channel == c.aux {
					aux = s
					continue
				}
				if s.RawOnly || s.Confidence == "suspect" {
					t.Fatalf("hid a named temperature %+v", s)
				}
			}
			if aux.Value != v || !aux.RawOnly || aux.Channel != c.aux {
				t.Fatalf("lost raw input %+v", aux)
			}
			return aux
		}
		if first := read(0, c.a, c.cpuA); first.Confidence != "unknown" {
			t.Fatalf("judged by value alone %+v", first)
		}
		if second := read(2, c.b, c.cpuB); second.Confidence != "suspect" || !strings.Contains(second.Reason, "2.0 秒") {
			t.Fatal(second)
		}
		if read(4, c.b, 106).Confidence != "suspect" || read(304, c.a, 102).Confidence != "unknown" {
			t.Fatal("suspect must persist briefly but not across long gaps")
		}
		if read(306, c.a, 101).Confidence != "unknown" {
			t.Fatal("stale jump")
		}
	}
}

func TestNoForeignBoardInference(t *testing.T) {
	prime := "PRIME Z890-P WIFI"
	for _, b := range []BoardInfo{
		{Manufacturer: "ASUS", Product: prime + " II"}, {Manufacturer: "ASUS", Product: "ROG STRIX Z790-A GAMING WIFI S"},
		{Manufacturer: "Other", Product: prime}, {},
	} {
		sys := System{Sensors: []Sensor{boardRow("nct6701d", "temperature", 2, "Temperature #2", 30), boardRow("nct6701d", "fan", 6, "Fan #7", 3200)}}
		m := boardMonitor{info: b}
		m.annotate(&sys, time.Now())
		if sys.Board.Profile != "" || sys.Sensors[0].Channel != "" || sys.Sensors[1].Label != "" || !sys.Sensors[0].RawOnly {
			t.Fatal(sys)
		}
	}
	m := boardMonitor{info: BoardInfo{Manufacturer: "ASUS", Product: prime}}
	sys := System{Sensors: []Sensor{
		boardRow("nct6701d", "temperature", 2, "VRM", 97),
		boardRow("nct6701d", "temperature", 13, "PCH_CHIP_TEMP", 41),
		boardRow("nct6701d", "temperature", 5, "Temperature #5", 3),
		boardRow("nct6701d", "fan", 2, "Fan #6", 519),
		{ID: "/nvme/0/temperature/1", Name: "Temperature #1", Unit: "°C", Value: 83},
	}}
	m.annotate(&sys, time.Now())
	s := sys.Sensors
	if s[0].Channel != "" || s[0].Confidence != "confirmed" || !s[1].RawOnly || s[2].Confidence != "suspect" || s[3].Label != "" || s[4].Confidence != "" || s[4].RawOnly {
		t.Fatal(s)
	}
	for _, bad := range []string{"Default string", "Unknown", "To Be Filled By O.E.M.", "AB\x00C", strings.Repeat("x", 129)} {
		if boardField(bad) != "" {
			t.Fatal(bad)
		}
	}
	if boardField(" ASUS  ") != "ASUS" {
		t.Fatal("trim")
	}
	raw, _ := json.Marshal(System{Sensors: []Sensor{s[4]}})
	if strings.Contains(string(raw), "confidence") || strings.Contains(string(raw), "board") || strings.Contains(string(raw), "rawOnly") {
		t.Fatal("changed legacy JSON", string(raw))
	}
}
