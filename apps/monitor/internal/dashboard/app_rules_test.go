package dashboard

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"pulse.local/monitor/internal/applications"
)

const exampleRule = `{"process":"Python.EXE","address":"192.168.1.2","port":8003,"name":"Studio","protocol":"http"}`

func TestAppRulesRequireLiveBindings(t *testing.T) {
	file := filepath.Join(t.TempDir(), "apps.json")
	if err := os.WriteFile(file, []byte("\xef\xbb\xbf["+exampleRule+"]"), 0600); err != nil {
		t.Fatal(err)
	}
	rules, err := readAppRules(file)
	if err != nil {
		t.Fatal(err)
	}
	access, err := NewAccess("192.168.1.0/24")
	if err != nil {
		t.Fatal(err)
	}
	s := &sampleApps{applications.Sample{Listeners: []applications.Listener{
		{Process: "python.exe", Port: 8003, Address: "192.168.1.2", PID: 31, Scope: "interface"},
		{Process: "python.exe", Port: 8003, Address: "127.0.0.1", PID: 31, Scope: "loopback"},
		{Process: "other.exe", Port: 8003, Address: "192.168.1.2", PID: 42},
		{Process: "python.exe", Port: 8004, Address: "192.168.1.2", PID: 33},
		{Process: "python.exe", Port: 8003, Address: "0.0.0.0", PID: 34},
	}}}
	mux := http.NewServeMux()
	(&Monitor{}).appRoutes(mux, access, s, rules)
	read := func() appList {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, appRequest("192.168.1.3", "192.168.1.2", "/api/apps"))
		var out appList
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &out) != nil {
			t.Fatal(w.Body.String())
		}
		return out
	}
	view := read()
	if len(view.Listeners) != 5 {
		t.Fatal(view)
	}
	b := view.Listeners[0]
	if b.App == nil || b.App.Name != "Studio" || b.App.Protocol != "http" || b.Target != "192.168.1.2" || b.Check != "" || b.Current {
		t.Fatal(b)
	}
	for _, row := range view.Listeners[1:] {
		if row.App != nil {
			t.Fatalf("unrelated listener matched: %+v", row)
		}
	}
	if view.Listeners[1].Target != "" {
		t.Fatal("remote loopback exposed")
	}
	s.Listeners = nil
	if len(read().Listeners) != 0 {
		t.Fatal("rule created a phantom entry")
	}
}

func TestAppRulesRejectMalformedFiles(t *testing.T) {
	file := filepath.Join(t.TempDir(), "apps.json")
	bad := func(from, to string) string { return "[" + strings.ReplaceAll(exampleRule, from, to) + "]" }
	for i, raw := range []string{
		"", "null", "[] []", "[] junk", "[{}]", "[" + exampleRule + "," + exampleRule + "]",
		bad("Python.EXE", "*"), bad("Python.EXE", "c:/python.exe"),
		bad("8003", "65536"), bad("8003", "0"), bad("192.168.1.2", "localhost"),
		bad("http", "file"), bad("Studio", "   "), bad("Studio", `bad\u0000`),
		bad(`"name":`, `"target":"192.168.4.12","name":`), strings.Repeat(" ", 65536) + "[]",
	} {
		if err := os.WriteFile(file, []byte(raw), 0600); err != nil {
			t.Fatal(err)
		}
		if rules, err := readAppRules(file); err == nil || rules != nil {
			t.Fatalf("invalid rule %d accepted", i)
		}
	}
}
