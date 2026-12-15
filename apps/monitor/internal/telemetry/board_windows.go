package telemetry

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"
	"unicode"

	"golang.org/x/sys/windows/registry"
)

// The service and the desktop reader share this local, non-privileged path.
// Read once at startup, separately from potentially slow hardware operations.
func readBoardInfo() BoardInfo {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, `HARDWARE\DESCRIPTION\System\BIOS`, registry.QUERY_VALUE)
	if err != nil {
		return BoardInfo{}
	}
	defer k.Close()
	field := func(name string) string {
		v, _, _ := k.GetStringValue(name)
		return boardField(v)
	}
	return BoardInfo{Manufacturer: field("BaseBoardManufacturer"), Product: field("BaseBoardProduct"), BIOS: field("BIOSVersion")}
}

func boardField(s string) string {
	s = strings.TrimSpace(s)
	if len(s) > 128 || strings.IndexFunc(s, unicode.IsControl) != -1 {
		return ""
	}
	switch strings.ToLower(s) {
	case "default string", "unknown", "none", "not applicable", "to be filled by o.e.m.", "system product name", "base board product name":
		return ""
	}
	return s
}

// DMI + first Super I/O instance must match exactly. Fan assignments are
// best-effort hypotheses from LHM v0.9.6 SuperIOHardware.cs for PRIME_X870_P
// and ROG_STRIX_Z790_E_GAMING_WIFI_II, respectively. The ASUS manuals document
// the available headers but not their tachometer order. Never call it verified.
type asusBoard struct {
	profile, device, chip, pch string
	analog                     string
	fans                       [7]string
}

var asusBoards = map[string]asusBoard{
	"PRIME Z890-P WIFI": {
		profile: "prime-z890-p-wifi", device: "nct6701d", chip: "Nuvoton NCT6701D", pch: "10",
		analog: "PRIME X870-P",
		fans:   [7]string{"机箱风扇 1", "CPU 风扇", "机箱风扇 2", "机箱风扇 3", "CPU 辅助风扇", "机箱风扇 4", "一体式水冷泵"},
	},
	"ROG STRIX Z790-A GAMING WIFI S": {
		profile: "rog-strix-z790-a-gaming-wifi-s", device: "nct6798d", chip: "Nuvoton NCT6798D", pch: "13",
		analog: "ROG STRIX Z790-E GAMING WIFI II",
		fans:   [7]string{"机箱风扇 1", "CPU 风扇", "机箱风扇 2", "机箱风扇 3", "机箱风扇 4", "机箱风扇 5", "一体式水冷泵"},
	},
}

func matchingBoard(info BoardInfo) asusBoard {
	switch strings.ToUpper(info.Manufacturer) {
	case "ASUS", "ASUSTEK COMPUTER INC.", "ASUSTEK COMPUTER INC":
		return asusBoards[strings.ToUpper(info.Product)]
	}
	return asusBoard{}
}

type boardMonitor struct {
	info   BoardInfo
	recent map[string]thermalInput
}

type thermalInput struct {
	at, jump time.Time
	value    float64
	reason   string
}

// Only unresolved motherboard inputs are evaluated. Never mask a named CPU,
// GPU, VRM, PCH, storage or DIMM measurement because it is hot or changes fast.
func (m *boardMonitor) unknownTemperature(s *Sensor, now time.Time) {
	if m.recent == nil {
		m.recent = make(map[string]thermalInput)
	}
	prev := m.recent[s.ID]
	elapsed := now.Sub(prev.at)
	if !prev.at.IsZero() && elapsed > 0 && elapsed <= 5*time.Second && math.Abs(s.Value-prev.value) >= 45 {
		prev.jump = now
		prev.reason = fmt.Sprintf("近期 %.1f 秒内从 %g 跳至 %g °C，可能空接或读数不稳", elapsed.Seconds(), prev.value, s.Value)
	}
	prev.at, prev.value = now, s.Value
	m.recent[s.ID] = prev
	s.RawOnly = true
	s.Confidence, s.Reason = "unknown", "通道未对应到具体部件，保留原始读数"
	switch {
	case !prev.jump.IsZero() && !now.Before(prev.jump) && now.Sub(prev.jump) < 5*time.Minute:
		s.Confidence, s.Reason = "suspect", prev.reason
	case s.Value <= 5:
		s.Confidence, s.Reason = "suspect", "未确认的低温输入，可能未接探头，请核对实际环境"
	case s.Value >= 90:
		s.Reason = "读数偏高，测点未确认，建议对照 BIOS 的具名温度"
	}
}

func (m *boardMonitor) annotate(sys *System, now time.Time) {
	for key, v := range m.recent {
		if now.Sub(v.at) > 5*time.Minute || now.Before(v.at) {
			delete(m.recent, key)
		}
	}
	board := m.info
	model := matchingBoard(board)
	for i := range sys.Sensors {
		s := &sys.Sensors[i]
		path, lpc := strings.CutPrefix(strings.ToLower(s.ID), "/lpc/")
		if !lpc && !strings.HasPrefix(path, "/motherboard/") {
			continue
		}
		var match asusBoard
		if lpc {
			if board.Chip == "" && s.Device != "" && !strings.HasPrefix(path, "ec/") {
				board.Chip = boardField(s.Device)
			}
			if model.profile != "" && strings.HasPrefix(path, model.device+"/0/") && (s.Device == "" || strings.EqualFold(s.Device, model.chip)) {
				match = model
				board.Chip, board.Profile = model.chip, model.profile
			}
		}
		m.classify(s, match, path, now)
	}
	if board != (BoardInfo{}) {
		sys.Board = &board
	}
}

// The source order is identical for NCT6701D and NCT6798D indices 0–6
// (LibreHardwareMonitor 0.9.6, Nct677X.cs). AUXTIN numbers are not part names.
var nuvotonSources = [...]string{"PECI_0", "CPUTIN", "SYSTIN", "AUXTIN0", "AUXTIN1", "AUXTIN2", "AUXTIN3"}

func (m *boardMonitor) classify(s *Sensor, model asusBoard, path string, now time.Time) {
	s.Confidence, s.Reason = "confirmed", "采集库提供了测点名称"
	var kind, index string
	if model.profile != "" {
		kind, index, _ = strings.Cut(strings.TrimPrefix(path, model.device+"/0/"), "/")
	}
	n, err := strconv.Atoi(index)
	validIndex := err == nil && n >= 0 && strconv.Itoa(n) == index
	switch s.Unit {
	case "°C":
		if s.Name == "PCH_CHIP_TEMP" {
			if kind == "temperature" && index == model.pch {
				s.Channel, s.Label = "PCH_CHIP_TEMP", "芯片组温度"
				s.Reason = "监控芯片的 PCH 专用温度源"
			} else {
				s.RawOnly, s.Confidence, s.Reason = true, "unknown", "未匹配此板型的芯片组温度源"
			}
			return
		}
		if kind == "temperature" && validIndex && n < len(nuvotonSources) {
			if n == 0 && s.Name == "CPU Core" {
				s.Channel, s.Label, s.Reason = nuvotonSources[0], "CPU 温度 · PECI", "处理器通过 PECI 上报的主板侧温度"
				return
			}
			if n > 0 && s.Name == "Temperature #"+index {
				s.Channel = nuvotonSources[n]
				switch n {
				case 1:
					s.Label, s.Confidence = "CPU 温度输入", "inferred"
					s.Reason = "根据 CPUTIN 推测，测点位置待核对，与封装温度分开显示"
				case 2:
					s.Label, s.Confidence = "主板温度", "inferred"
					s.Reason = "根据 SYSTIN 系统温度输入推测，实际位置由主板布线决定"
				default:
					m.unknownTemperature(s, now)
				}
				return
			}
		}
		switch strings.ToUpper(s.Name) {
		case "VRM", "VRM TEMPERATURE", "VRM MOS":
			s.Label = "供电模块温度 · VRM"
		case "PCH", "CHIPSET", "PCH TEMPERATURE":
			s.Label = "芯片组温度"
		case "MOTHERBOARD", "MAINBOARD":
			s.Label = "主板温度"
		default:
			name := strings.ToUpper(s.Name)
			if strings.HasPrefix(name, "TEMPERATURE #") || strings.HasPrefix(name, "AUXTIN") || strings.HasPrefix(name, "TEMPIN") {
				m.unknownTemperature(s, now)
			}
		}
	case "RPM":
		if kind == "fan" && validIndex && n < len(model.fans) && s.Name == "Fan #"+strconv.Itoa(n+1) {
			s.Channel = "FAN" + strconv.Itoa(n+1)
			s.Label, s.Confidence = model.fans[n], "inferred"
			s.Reason = "参考同芯片的 " + model.analog + " 接口顺序，需与本板 BIOS 对照"
		} else if strings.HasPrefix(s.Name, "Fan #") {
			s.Reason = "仅确认风扇转速通道编号，未识别插座"
		}
	case "V":
		if strings.HasPrefix(s.Name, "Voltage #") {
			s.RawOnly, s.Confidence, s.Reason = true, "unknown", "未确认电压线路和分压比例"
		}
	}
}
