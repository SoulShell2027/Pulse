package dashboard

import (
	"encoding/json"
	"net/http"
	"sort"
	"strconv"
)

type appSlice struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Address string `json:"address"`
	Port    int    `json:"port"`
	appBin
}

// A chart cursor selects one *wall clock* bucket, never the nearest busy
// listener in an adjacent bucket. Resource peaks need not be simultaneous.
func (m *Monitor) appsAt(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	t, err := strconv.ParseInt(q.Get("t"), 10, 64)
	if err != nil || t <= 0 || t > 253402300799999 || len(q) != 1 || len(q["t"]) != 1 {
		http.Error(w, "invalid time", http.StatusBadRequest)
		return
	}
	start := t / bucketMS * bucketMS
	rows := []appSlice{}
	m.mu.RLock()
	now := m.at
	if t >= now-dayMS && start <= now {
		for id, tr := range m.tracks {
			i := sort.Search(len(tr.points), func(i int) bool { return tr.points[i].At >= start })
			if i == len(tr.points) {
				continue
			}
			b := tr.points[i]
			if b.Listening < 1 || b.At >= start+bucketMS || b.At < now-dayMS {
				continue
			}
			b.Probe = nil
			e := tr.endpoint
			rows = append(rows, appSlice{id, e.Name, e.Address, e.Port, b})
		}
	}
	m.mu.RUnlock()
	sort.Slice(rows, func(i, j int) bool { return rows[i].ID < rows[j].ID })
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(struct {
		Start int64      `json:"start"`
		End   int64      `json:"end"`
		Time  int64      `json:"time"`
		Apps  []appSlice `json:"apps"`
	}{start, start + bucketMS, now, rows})
}
