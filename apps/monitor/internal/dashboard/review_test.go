package dashboard

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"pulse.local/monitor/internal/history"
	"pulse.local/monitor/internal/telemetry"
)

func TestReviewReplayQueries(t *testing.T) {
	st := history.Open("")
	st.Push(telemetry.Snapshot{Time: 5000})
	mux := http.NewServeMux()
	registerReviews(mux, st)
	for path, code := range map[string]int{
		"/api/diagnostics?gpu=0":           200,
		"/api/diagnostics?gpu=0&gpu=0":     400,
		"/api/diagnostics?gpu=0&host=test": 400,
		"/api/diagnostics?gpu=5":           404,
		"/api/diagnostics?gpu=-1":          400,
		"/api/diagnostics":                 400,
		"/api/review?gpu=0":                200,
		"/api/review?gpu=0&t=1":            400,
		"/api/review?gpu=0&gpu=1":          400,
		"/api/review?gpu=31":               404,
		"/api/replay?gpu=0&t=5000":         200,
		"/api/replay?gpu=0&t=0":            400,
		"/api/replay?gpu=0&t=5001":         404,
		"/api/replay?gpu=0&t=2000&t=3000":  400,
		"/api/replay?gpu=32&t=5000":        400,
		"/api/replay?t=5000":               400,
		"/api/replay?gpu=0&t=bad":          400,
	} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		if w.Code != code {
			t.Errorf("%s got %d want %d", path, w.Code, code)
		}
	}
}
