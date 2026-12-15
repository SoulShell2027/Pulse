package telemetry

// IDs are Windows processor-group/logical-processor pairs, not physical cores.
type Core struct {
	ID   string   `json:"id"`
	Load *float64 `json:"load,omitempty"`
	MHz  *float64 `json:"mhz,omitempty"`
}

// A single physical disk may serve several drive letters.
type Drive struct {
	ID     int     `json:"id"`
	Name   string  `json:"name"`
	Model  string  `json:"model,omitempty"`
	Health string  `json:"health,omitempty"`
	Values Metrics `json:"values"`
}

type Adapter struct {
	Name     string  `json:"name"`
	Wireless bool    `json:"wireless"`
	Values   Metrics `json:"values"`
}

type Sensor struct {
	ID     string  `json:"id,omitempty"`
	Device string  `json:"device,omitempty"`
	Name   string  `json:"name"`
	Unit   string  `json:"unit"`
	Value  float64 `json:"value"`
}
