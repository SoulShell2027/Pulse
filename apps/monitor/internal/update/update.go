// Package update only stages authenticated release archives. It cannot
// extract, execute, replace a running service or change its permissions.
package update

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

type archive struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
	SHA  string `json:"sha256"`
}
type manifest struct {
	Schema  int       `json:"schema"`
	Product string    `json:"product"`
	Version string    `json:"version"`
	Edition string    `json:"edition"`
	Files   []archive `json:"artifacts"`
}
type signed struct {
	Manifest  manifest `json:"manifest"`
	Algorithm string   `json:"algorithm"`
	Signature string   `json:"signature"`
}
type Status struct {
	State   string `json:"state"`
	At      int64  `json:"at,omitempty"`
	Version string `json:"version,omitempty"`
	Archive string `json:"archive,omitempty"`
}
type Watch struct{ last atomic.Pointer[Status] }

func (w *Watch) Status() Status {
	if v := w.last.Load(); v != nil {
		return *v
	}
	return Status{State: "disabled"}
}

type Config struct{ Feed, Key, Directory, Version, Variant string }

var triplet = regexp.MustCompile(`^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$`)

func parts(v string) []int {
	parsed := triplet.FindStringSubmatch(v)
	if len(parsed) != 4 {
		return nil
	}
	result := make([]int, 3)
	for i, x := range parsed[1:] {
		result[i], _ = strconv.Atoi(x)
	}
	return result
}
func names(v string) []string {
	prefix := "Pulse-" + v + "-organic-"
	return []string{prefix + "windows-x64.zip", prefix + "windows-x64-enhanced.zip", prefix + "darwin-arm64.tar.gz", prefix + "darwin-amd64.tar.gz", prefix + "linux-amd64.tar.gz", prefix + "linux-arm64.tar.gz", "Pulse-" + v + "-Apple-Silicon.dmg", "Pulse-" + v + "-Intel.dmg"}
}
func target(system, arch, variant string) int {
	switch system + "/" + arch {
	case "windows/amd64":
		if variant == "enhanced" {
			return 1
		}
		if variant == "" {
			return 0
		}
	case "darwin/arm64", "darwin/amd64":
		idx := 0
		if arch == "amd64" {
			idx = 1
		}
		if variant == "cli" {
			return 2 + idx
		}
		if variant == "" {
			return 6 + idx
		}
	case "linux/amd64":
		if variant == "" {
			return 4
		}
	case "linux/arm64":
		if variant == "" {
			return 5
		}
	}
	return -1
}
func verify(raw []byte, key ed25519.PublicKey) (manifest, bool) {
	var s signed
	if len(raw) > 16384 || json.Unmarshal(raw, &s) != nil || s.Algorithm != "Ed25519" || len(key) != ed25519.PublicKeySize {
		return manifest{}, false
	}
	canonical, err := json.Marshal(s)
	if err != nil || !bytes.Equal(append(canonical, '\n'), raw) {
		return manifest{}, false
	}
	sig, err := base64.StdEncoding.Strict().DecodeString(s.Signature)
	if err != nil || len(sig) != ed25519.SignatureSize || base64.StdEncoding.EncodeToString(sig) != s.Signature {
		return manifest{}, false
	}
	m := s.Manifest
	data, _ := json.Marshal(m)
	if !ed25519.Verify(key, append([]byte("pulse-release-v1\n"), data...), sig) || m.Schema != 1 || m.Product != "Pulse" || m.Edition != "organic" || parts(m.Version) == nil {
		return manifest{}, false
	}
	expected := names(m.Version)
	if len(m.Files) != len(expected) {
		return manifest{}, false
	}
	for i, f := range m.Files {
		hash, err := hex.DecodeString(f.SHA)
		if f.Name != expected[i] || f.Size <= 0 || f.Size > 2<<30 || err != nil || len(hash) != sha256.Size || strings.ToLower(f.SHA) != f.SHA {
			return manifest{}, false
		}
	}
	return m, true
}

var invalid = errors.New("invalid release input")

func file(path string) (*os.File, error) {
	stat, err := os.Lstat(path)
	if err != nil || !stat.Mode().IsRegular() {
		return nil, invalid
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	current, err := f.Stat()
	if err != nil || !os.SameFile(stat, current) {
		f.Close()
		return nil, invalid
	}
	return f, nil
}
func publicKey(path string) ed25519.PublicKey {
	if !filepath.IsAbs(path) {
		return nil
	}
	f, err := file(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, 4097))
	if err != nil || len(b) > 4096 || !bytes.HasPrefix(b, []byte("-----BEGIN PUBLIC KEY-----")) {
		return nil
	}
	block, rest := pem.Decode(b)
	if block == nil || block.Type != "PUBLIC KEY" || len(bytes.TrimSpace(rest)) > 0 {
		return nil
	}
	k, err := x509.ParsePKIXPublicKey(block.Bytes)
	if err != nil {
		return nil
	}
	key, _ := k.(ed25519.PublicKey)
	return key
}

// Only the administrator's explicit path or HTTPS origin can be used.
// Neither redirects, cookies, bearer credentials nor URLs from the manifest.
func (c Config) open(ctx context.Context, name string) (io.ReadCloser, error) {
	if filepath.IsAbs(c.Feed) {
		if filepath.Base(c.Feed) != "pulse-release.json" {
			return nil, invalid
		}
		return file(filepath.Join(filepath.Dir(c.Feed), name))
	}
	u, err := url.Parse(c.Feed)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.RawPath != "" || !strings.HasSuffix(u.Path, "/pulse-release.json") {
		return nil, invalid
	}
	u.Path = strings.TrimSuffix(u.Path, "pulse-release.json") + name
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Pulse release client")
	client := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }, Transport: &http.Transport{DisableKeepAlives: true, DisableCompression: true}}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	if res.StatusCode != 200 {
		res.Body.Close()
		return nil, invalid
	}
	return res.Body, nil
}
func matches(src io.Reader, copyTo io.Writer, a archive) bool {
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(h, copyTo), io.LimitReader(src, a.Size+1))
	return err == nil && n == a.Size && hex.EncodeToString(h.Sum(nil)) == a.SHA
}
func (c Config) stage(ctx context.Context, a archive) bool {
	if !filepath.IsAbs(c.Directory) {
		return false
	}
	dir, err := os.Lstat(c.Directory)
	if err != nil || !dir.IsDir() {
		return false
	}
	path := filepath.Join(c.Directory, a.Name)
	if _, err = os.Lstat(path); !os.IsNotExist(err) {
		existing, err := file(path)
		if err != nil {
			return false
		}
		defer existing.Close()
		return matches(existing, io.Discard, a)
	}
	r, err := c.open(ctx, a.Name)
	if err != nil {
		return false
	}
	defer r.Close()
	temp, err := os.CreateTemp(c.Directory, ".pulse-*.part")
	if err != nil {
		return false
	}
	defer os.Remove(temp.Name())
	ok := matches(r, temp, a) && temp.Sync() == nil
	if temp.Close() != nil || !ok || ctx.Err() != nil {
		return false
	}
	// Atomic no-replace, even when another instance staged the file first.
	return os.Link(temp.Name(), path) == nil
}
func (c Config) check(ctx context.Context) Status {
	s := Status{State: "configuration", At: time.Now().UnixMilli()}
	key := publicKey(c.Key)
	platform := target(runtime.GOOS, runtime.GOARCH, c.Variant)
	current := parts(strings.TrimSuffix(c.Version, "-organic"))
	if len(key) == 0 || platform < 0 || len(current) != 3 {
		return s
	}
	s.State = "unavailable"
	r, err := c.open(ctx, "pulse-release.json")
	if err != nil {
		return s
	}
	raw, err := io.ReadAll(io.LimitReader(r, 16385))
	r.Close()
	if err != nil {
		return s
	}
	m, ok := verify(raw, key)
	if !ok {
		s.State = "untrusted"
		return s
	}
	switch slices.Compare(parts(m.Version), current) {
	case -1:
		s.State = "older"
		return s
	case 0:
		s.State = "current"
		return s
	}
	a := m.Files[platform]
	s.State = "available"
	s.Version = m.Version
	s.Archive = a.Name
	if c.Directory != "" {
		s.State = "failed"
		if c.stage(ctx, a) {
			s.State = "staged"
		}
	}
	return s
}
func (w *Watch) Start(ctx context.Context, c Config) {
	if c.Feed == "" && c.Key == "" && c.Directory == "" {
		return
	}
	w.last.Store(&Status{State: "checking"})
	go func() {
		for ctx.Err() == nil {
			check, cancel := context.WithTimeout(ctx, 5*time.Minute)
			status := c.check(check)
			cancel()
			w.last.Store(&status)
			select {
			case <-ctx.Done():
				return
			case <-time.After(24 * time.Hour):
			}
		}
	}()
}
