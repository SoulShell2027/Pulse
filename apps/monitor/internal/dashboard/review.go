package dashboard

import (
	"encoding/json"
	"net/http"
	"strconv"

	"pulse.local/monitor/internal/history"
)

func registerReviews(mux *http.ServeMux, st *history.Store) {
	for _, path := range []string{"/api/review", "/api/replay", "/api/diagnostics"} {
		mux.HandleFunc("GET "+path, func(w http.ResponseWriter, r *http.Request) {
			params := r.URL.Query()
			gpu, err := strconv.Atoi(params.Get("gpu"))
			if err != nil || gpu < 0 || gpu > 31 || len(params["gpu"]) != 1 {
				http.Error(w, "invalid GPU", 400)
				return
			}
			var result any
			var ok bool
			if path == "/api/replay" {
				at, err := strconv.ParseInt(params.Get("t"), 10, 64)
				if err != nil || at <= 0 || len(params["t"]) != 1 || len(params) != 2 {
					http.Error(w, "invalid timestamp", 400)
					return
				}
				result, ok = st.ReplayAt(at, gpu)
			} else {
				if len(params) != 1 {
					http.Error(w, "invalid review", 400)
					return
				}
				if path == "/api/diagnostics" {
					result, ok = st.Diagnostics(gpu)
				} else {
					result, ok = st.Review(gpu)
				}
			}
			if !ok {
				http.Error(w, "no data", 404)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(result)
		})
	}
}
