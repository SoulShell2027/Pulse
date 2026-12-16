package telemetry

// IDs are Windows processor-group/logical-processor pairs, not physical cores.
type Core struct {
	ID               string   `json:"id"`
	Class            string   `json:"class,omitempty"`
	Load             *float64 `json:"load,omitempty"`
	MHz              *float64 `json:"mhz,omitempty"`
	ActualMHz        *float64 `json:"actualMHz,omitempty"`
	PerformanceLimit *float64 `json:"performanceLimit,omitempty"`
}

// A single physical disk may serve several drive letters.
type Drive struct {
	ID           int                `json:"id"`
	Name         string             `json:"name"`
	Model        string             `json:"model,omitempty"`
	Bus          string             `json:"bus,omitempty"`
	Capacity     float64            `json:"capacity,omitempty"` // GiB across the whole drive
	Health       string             `json:"health,omitempty"`
	Thermometers []DriveTemperature `json:"thermometers,omitempty"`
	Values       Metrics            `json:"values"`
}

type DriveTemperature struct {
	Number  int `json:"number"`
	Degrees int `json:"degrees"`
}

type Adapter struct {
	Name     string  `json:"name"`
	Wireless bool    `json:"wireless"`
	Values   Metrics `json:"values"`
}

type MemorySlot struct {
	Type       string  `json:"type,omitempty"`
	FormFactor string  `json:"formFactor,omitempty"`
	Slot       string  `json:"slot,omitempty"`
	Model      string  `json:"model,omitempty"`
	Capacity   float64 `json:"capacity,omitempty"`
	Speed      int     `json:"speed,omitempty"`
	Millivolts int     `json:"millivolts,omitempty"`
}

type BootEvent struct {
	ID int   `json:"id"`
	At int64 `json:"at"`
}

type Sensor struct {
	ID     string  `json:"id,omitempty"`
	Device string  `json:"device,omitempty"`
	Name   string  `json:"name"`
	Unit   string  `json:"unit"`
	Value  float64 `json:"value"`
	// Board annotations never replace the measurement or its original identity.
	Label      string `json:"label,omitempty"`
	Channel    string `json:"channel,omitempty"`
	Confidence string `json:"confidence,omitempty"`
	Reason     string `json:"reason,omitempty"`
	RawOnly    bool   `json:"rawOnly,omitempty"`
}

// Only public board identification fields. Do not publish the serial or UUID.
type BoardInfo struct {
	Manufacturer string `json:"manufacturer,omitempty"`
	Product      string `json:"product,omitempty"`
	BIOS         string `json:"bios,omitempty"`
	Chip         string `json:"chip,omitempty"`
	Profile      string `json:"profile,omitempty"`
}
