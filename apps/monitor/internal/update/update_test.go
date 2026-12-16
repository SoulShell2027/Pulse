package update

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestReleaseStage(t *testing.T) {
	in, out := t.TempDir(), t.TempDir()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	put := func(path string, data []byte) {
		t.Helper()
		if err := os.WriteFile(path, data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	c := Config{Feed: filepath.Join(in, "pulse-release.json"), Key: filepath.Join(t.TempDir(), "publisher.pem"), Version: "8.0.0-organic"}
	pk, _ := x509.MarshalPKIXPublicKey(pub)
	put(c.Key, pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: pk}))
	m := manifest{Schema: 1, Product: "Pulse", Edition: "organic", Version: "8.1.0"}
	data := []byte("fixture")
	h := sha256.Sum256(data)
	for _, name := range names(m.Version) {
		m.Files = append(m.Files, archive{name, int64(len(data)), hex.EncodeToString(h[:])})
	}
	write := func() {
		raw, _ := json.Marshal(m)
		sig := ed25519.Sign(priv, append([]byte("pulse-release-v1\n"), raw...))
		envelope, _ := json.Marshal(signed{m, "Ed25519", base64.StdEncoding.EncodeToString(sig)})
		put(c.Feed, append(envelope, '\n'))
	}
	expect := func(expected string) {
		t.Helper()
		if actual := c.check(context.Background()); actual.State != expected {
			t.Fatalf("want %s, got %s", expected, actual.State)
		}
	}
	put(c.Feed, []byte(`{"algorithm":"unsigned"}`))
	expect("untrusted")
	write()
	raw, _ := os.ReadFile(c.Feed)
	put(c.Feed, bytes.ReplaceAll(raw, []byte("8.1.0"), []byte("8.2.0")))
	expect("untrusted")
	name := m.Files[0].Name
	m.Files[0].Name = "../bad"
	write()
	expect("untrusted")
	m.Files[0].Name = name
	write()
	expect("available")
	c.Version = "8.1.0-organic"
	expect("current")
	c.Version = "8.2.0-organic"
	expect("older")
	c.Version = "8.0.9-organic"
	c.Directory = out
	a := m.Files[target(runtime.GOOS, runtime.GOARCH, "")]
	src := filepath.Join(in, a.Name)
	dst := filepath.Join(out, a.Name)
	put(src, []byte("bad"))
	expect("failed")
	put(src, append(data, 'x'))
	expect("failed")
	if list, _ := os.ReadDir(out); len(list) > 0 {
		t.Fatal("incomplete file persisted")
	}
	put(src, data)
	expect("staged")
	expect("staged")
	if got, _ := os.ReadFile(dst); !bytes.Equal(got, data) {
		t.Fatal("archive mismatch")
	}
	put(dst, []byte("existing"))
	expect("failed")
	if got, _ := os.ReadFile(dst); string(got) != "existing" {
		t.Fatal("overwrote existing file")
	}
}

func TestUpdateDefaultsAndTargets(t *testing.T) {
	var w Watch
	w.Start(context.Background(), Config{})
	if w.Status().State != "disabled" {
		t.Fatal("network must be opt-in")
	}
	for _, bad := range []string{"relative", "http://example.org/pulse-release.json", "https://a:b@example.org/pulse-release.json", "https://example.org/pulse-release.json?a=1", "https://example.org/other"} {
		if _, err := (Config{Feed: bad}).open(context.Background(), "pulse-release.json"); err == nil {
			t.Fatal("accepted invalid source")
		}
	}
	tests := [][3]string{{"windows", "amd64", ""}, {"windows", "amd64", "enhanced"}, {"darwin", "arm64", "cli"}, {"darwin", "amd64", "cli"}, {"linux", "amd64", ""}, {"linux", "arm64", ""}, {"darwin", "arm64", ""}, {"darwin", "amd64", ""}}
	for i, r := range tests {
		if target(r[0], r[1], r[2]) != i {
			t.Fatal("platform mismatch")
		}
	}
	for _, s := range []string{"01.2.3", "8.1.1-rc.1", "8.1", "8.1.1.exe", "9.0.0/xx"} {
		if parts(s) != nil {
			t.Fatal("invalid version")
		}
	}
}
