package dashboard

import (
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"pulse.local/monitor/internal/history"
)

func TestPWAStaticDelivery(t *testing.T) {
	assets := fstest.MapFS{
		"index.html":               &fstest.MapFile{Data: []byte("<!doctype html>")},
		"manifest.webmanifest":     &fstest.MapFile{Data: []byte("{}")},
		"pulse-sw.js":              &fstest.MapFile{Data: []byte("self.addEventListener('fetch', () => {})")},
		"assets/index-aabbccdd.js": &fstest.MapFile{Data: []byte("void 0")},
	}
	acl, err := NewAccess("192.168.0.0/24")
	if err != nil {
		t.Fatal(err)
	}
	h := (&Monitor{}).Handler(history.Open(""), assets, acl, "test")
	for _, tc := range []struct{ path, mime, cache string }{
		{"/", "text/html", "no-store"},
		{"/manifest.webmanifest", "application/manifest+json", "no-store"},
		{"/pulse-sw.js", "text/javascript", "no-store"},
		{"/assets/index-aabbccdd.js", "", "public, max-age=31536000, immutable"},
	} {
		req := httptest.NewRequest("GET", "http://localhost:9610"+tc.path, nil)
		req.RemoteAddr = "127.0.0.1:45678"
		out := httptest.NewRecorder()
		h.ServeHTTP(out, req)
		headers := out.Header()
		if out.Code != 200 || !strings.HasPrefix(headers.Get("Content-Type"), tc.mime) || headers.Get("Cache-Control") != tc.cache {
			t.Errorf("%s: %d %v", tc.path, out.Code, headers)
		}
		csp := headers.Get("Content-Security-Policy")
		if !strings.Contains(csp, "default-src 'self'") || !strings.Contains(csp, "connect-src 'self'") || headers.Get("Service-Worker-Allowed") != "" {
			t.Errorf("unexpected policy %s: %v", tc.path, headers)
		}
		// Without explicit overrides these directives inherit default-src.
		for _, directive := range strings.Split(csp, "; ") {
			for _, key := range []string{"script-src", "worker-src", "manifest-src", "child-src"} {
				if strings.HasPrefix(directive, key+" ") && directive != key+" 'self'" {
					t.Errorf("unexpected %s policy: %s", tc.path, directive)
				}
			}
		}
	}
	for _, tc := range []struct {
		method, from, host string
		code               int
	}{
		{"GET", "192.168.0.49", "192.168.0.21", 200},
		{"GET", "192.168.1.50", "192.168.0.21", 403},
		{"GET", "127.0.0.1", "untrusted.invalid", 403},
		{"POST", "127.0.0.1", "localhost", 405},
	} {
		req := httptest.NewRequest(tc.method, "http://"+tc.host+":9610/pulse-sw.js", nil)
		req.RemoteAddr = tc.from + ":45678"
		out := httptest.NewRecorder()
		h.ServeHTTP(out, req)
		if out.Code != tc.code {
			t.Errorf("%+v: %d", tc, out.Code)
		}
	}
}
