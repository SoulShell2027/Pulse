package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestOfflineSummary(t *testing.T) {
	const replay = "Old sample OK, 2 populated prior days matched; "
	const counted = "Task fixture: 0 remaining; "
	const limited = "Task fixture: partial, unverified, no counts; "
	const files = "Migration OK, 32 files identical; "
	const end = "OK 8.0.0-organic windows/amd64: 31 segments, 1 GPUs, old sample 1234567890001, restart 1234567890002 -> 1234567890003"
	text := replay + counted + files + replay + counted + end
	r := parse("8.0.0", text)
	if r.State != "passed" || r.Identical != 32 || r.Segments != 31 || r.Days != 2 || r.Task != "zero-confirmed" {
		t.Fatal(r)
	}
	if parse("8.0.0", strings.Replace(text, counted, limited, 1)).State != "partial" {
		t.Fatal("partial fixture counted as complete")
	}
	if parse("8.0.0", strings.Replace(text, "2 populated", "0 populated", 1)).State != "partial" {
		t.Fatal("empty calendar counted as history")
	}
	for _, s := range []string{"", strings.Replace(text, files, "", 1), strings.Replace(text, counted, "", 1), strings.Replace(text, "32 files", "30 files", 1), strings.Replace(text, replay, "", 1), text + " extra", "Peer online" + text, strings.Replace(text, "8.0.0", "7.4.0", 1)} {
		if parse("8.0.0", s).State != "incomplete" {
			t.Fatal("accepted invalid summary")
		}
	}
	for _, v := range versions[:2] {
		s := strings.ReplaceAll(strings.Replace(text, files, "", 1), "8.0.0", v)
		if v == "7.3.0" {
			s = strings.ReplaceAll(s, counted, "")
		}
		if parse(v, s).State != "passed" {
			t.Fatal(v)
		}
	}
	b, err := json.Marshal(parse("8.0.0", "private-value "+text))
	if err != nil || strings.Contains(string(b), "private-value") || strings.Contains(string(b), "123456789") {
		t.Fatal("raw output in report")
	}
}

func TestOfflineFiles(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "checks")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	save := digests
	defer func() { digests = save }()
	var pins []string
	for _, name := range []string{"check.exe", "Pulse-7.3.0.exe", "Pulse-7.4.0.exe", "Pulse-8.0.0.exe"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(name), 0600); err != nil {
			t.Fatal(err)
		}
		sum := sha256.Sum256([]byte(name))
		pins = append(pins, hex.EncodeToString(sum[:]))
	}
	digests = strings.Join(pins, ",")
	if _, ok := load(root); !ok {
		t.Fatal("valid files rejected")
	}
	if err := os.WriteFile(filepath.Join(dir, "Pulse-7.4.0.exe"), []byte("bad"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, ok := load(root); ok {
		t.Fatal("changed input accepted")
	}
}
