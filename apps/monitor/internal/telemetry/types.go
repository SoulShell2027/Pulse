package telemetry

// Metrics never encodes an unavailable sensor as zero. Capacities are GiB,
// process memory is MiB, and network rates are MiB/s.
type Metrics map[string]float64
type GPU struct {
	Unified     bool `json:"unified,omitempty"`
	adapterLUID string
	Engines     Metrics  `json:"engines,omitempty"`
	Index       int      `json:"index"`
	Name        string   `json:"name"`
	Driver      string   `json:"driver"`
	Total       float64  `json:"total"`
	Limit       float64  `json:"limit"`
	MaxClock    int      `json:"maxClock"`
	Fans        []GPUFan `json:"fans,omitempty"`
	Values      Metrics  `json:"values"`
}
type GPUFan struct {
	Index int    `json:"index"`
	RPM   uint32 `json:"rpm"`
}
type Disk struct {
	Letter string  `json:"letter"`
	Total  float64 `json:"total"`
	Used   float64 `json:"used"`
}
type System struct {
	Platform        string            `json:"platform,omitempty"`
	Architecture    string            `json:"architecture,omitempty"`
	Manufacturer    string            `json:"manufacturer,omitempty"`
	Model           string            `json:"model,omitempty"`
	Chassis         string            `json:"chassis,omitempty"`
	UnifiedMemory   bool              `json:"unifiedMemory,omitempty"`
	ThermalPressure string            `json:"thermalPressure,omitempty"`
	MemoryPressure  string            `json:"memoryPressure,omitempty"`
	Container       string            `json:"container,omitempty"`
	Capabilities    map[string]string `json:"capabilities,omitempty"`
	Name            string            `json:"name"`
	IP              string            `json:"ip"`
	Uptime          int64             `json:"uptime"`
	CPU             string            `json:"cpu"`
	Threads         int               `json:"threads"`
	Total           float64           `json:"total"`
	Disks           []Disk            `json:"disks"`
	Values          Metrics           `json:"values"`
	Cores           []Core            `json:"cores,omitempty"`
	Drives          []Drive           `json:"drives,omitempty"`
	Adapters        []Adapter         `json:"adapters,omitempty"`
	Modules         []MemorySlot      `json:"modules,omitempty"`
	BootEvents      []BootEvent       `json:"bootEvents,omitempty"`
	Board           *BoardInfo        `json:"board,omitempty"`
	Sensors         []Sensor          `json:"sensors,omitempty"`
	SensorSource    string            `json:"sensorSource"`
	SensorStatus    string            `json:"sensorStatus"`
	SensorWMI       bool              `json:"sensorWMI,omitempty"`
	Health          *HardwareHealth   `json:"health,omitempty"`
}
type Process struct {
	MemoryKnown bool     `json:"-"` // A real per-PID dedicated-memory sample, including zero.
	Started     int64    `json:"started,omitempty"`
	CPU         *float64 `json:"cpu,omitempty"`
	RAM         *float64 `json:"ram,omitempty"`
	Engines     Metrics  `json:"engines,omitempty"`
	IdleSeconds *int64   `json:"idleSeconds,omitempty"`
	PID         int      `json:"pid"`
	Name        string   `json:"name"`
	GPU         *float64 `json:"gpu"`
	Memory      float64  `json:"memory"`
	Shared      float64  `json:"shared"`
}
type Snapshot struct {
	Time      int64     `json:"time"`
	System    System    `json:"system"`
	GPUs      []GPU     `json:"gpus"`
	Processes []Process `json:"processes"`
	Counters  bool      `json:"counters"`
}

const GiB = 1 << 30
const MiB = 1 << 20
