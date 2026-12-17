package migrate

import (
	"bytes"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var sample = map[string]string{
	".pulse-network-v1.json":                   `{"mode":"local","cidr":""}`,
	"20261214-03.pulse-v1.jsonl":               "hour\n",
	"20261214.pulse-30s-v1.jsonl":              "30s\n",
	"20261214.pulse-5m-v1.jsonl":               "5m\n",
	"20261214.pulse-1h-v1.jsonl":               "1h\n",
	".pulse-health-v1.json":                    "{}",
	".pulse-devices-v1.json":                   "[]",
	".pulse-device-events-v1.json":             "[]",
	"pulse-apps-v1/enabled.json":               "1800000000000",
	"pulse-apps-v1/1800000000000.apps.json.gz": "\x1f\x8b\x00\x00",
}

func write(t *testing.T, root, name, value string) {
	t.Helper()
	target := filepath.Join(root, name)
	if err := os.MkdirAll(filepath.Dir(target), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(target, []byte(value), 0600); err != nil {
		t.Fatal(err)
	}
}
func read(t *testing.T, root, name string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(root, name))
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}
func absent(t *testing.T, root, name string) {
	t.Helper()
	if _, err := os.Lstat(filepath.Join(root, name)); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("%s still exists: %v", name, err)
	}
}

type fixture struct{ base, data, exe, saved, fresh string }

func setup(t *testing.T) fixture {
	t.Helper()
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	f := fixture{base, filepath.Join(base, "source"), filepath.Join(base, "bin"), filepath.Join(base, "saved"), filepath.Join(base, "fresh")}
	for name, value := range sample {
		write(t, f.data, name, value)
	}
	for _, ignored := range []string{"last-error.log", "apps.json", "devices.json", "unknown.dat", "20261214-24.pulse-v1.jsonl", "20260229.pulse-1h-v1.jsonl", "other/.pulse-health-v1.json", "pulse-apps-v1/600001.apps.json.gz", "pulse-apps-v1/000600000.apps.json.gz", "pulse-apps-v1/unknown.json"} {
		write(t, f.data, ignored, "private")
	}
	write(t, f.exe, "apps.json", "rules")
	write(t, f.exe, "devices.json", "legacy")
	write(t, f.exe, "Pulse.exe", "unrelated")
	return f
}
func (f fixture) save(t *testing.T) {
	t.Helper()
	result, err := Backup(f.data, f.exe, f.saved)
	if err != nil {
		t.Fatal(err)
	}
	if result.Files != len(sample)+2 || result.Review != 2 {
		t.Fatal(result)
	}
}

func TestBackupRestore(t *testing.T) {
	f := setup(t)
	f.save(t)
	if strings.Contains(read(t, f.saved, manifestName), "private") {
		t.Fatal("included unrelated file")
	}
	for _, file := range []string{"data/apps.json", "data/devices.json", "data/last-error.log", "data/unknown.dat", "review/Pulse.exe", "data/pulse-apps-v1/600001.apps.json.gz"} {
		absent(t, f.saved, file)
	}
	write(t, f.exe, "apps.json", "new local")
	result, err := Restore(f.saved, f.exe, f.fresh)
	if err != nil || result.Files != len(sample) || result.Review != 2 {
		t.Fatal(result, err)
	}
	for path, want := range sample {
		if read(t, f.fresh, path) != want || read(t, f.data, path) != want {
			t.Fatal(path)
		}
	}
	if read(t, f.saved, "review/apps.json") != "rules" || read(t, f.exe, "apps.json") != "new local" || read(t, f.saved, "review/devices.json") != "legacy" {
		t.Fatal("changed manual settings")
	}
	for _, name := range []string{"apps.json", "devices.json", "review", "manifest.json"} {
		absent(t, f.fresh, name)
	}
}

func TestRejectBackupChangesAndCleanOnlyNewDestination(t *testing.T) {
	for _, which := range []string{"bytes", "length", "missing", "extra", "bad-path", "duplicate", "alternate", "unknown-key", "bad-json", "manual", "manifest-link"} {
		t.Run(which, func(t *testing.T) {
			f := setup(t)
			f.save(t)
			raw := read(t, f.saved, manifestName)
			var m manifest
			if err := json.Unmarshal([]byte(raw), &m); err != nil {
				t.Fatal(err)
			}
			switch which {
			case "bytes":
				write(t, f.saved, "data/.pulse-health-v1.json", "[]")
			case "length":
				write(t, f.saved, "data/.pulse-health-v1.json", "x")
			case "manual":
				write(t, f.saved, "review/devices.json", "tamper")
			case "missing":
				if err := os.Remove(filepath.Join(f.saved, "data/.pulse-health-v1.json")); err != nil {
					t.Fatal(err)
				}
			case "extra":
				write(t, f.saved, "data/note.txt", "unexpected")
			case "bad-json":
				write(t, f.saved, manifestName, "{}{}")
			case "unknown-key":
				write(t, f.saved, manifestName, "{\"other\":1,"+raw[1:])
			case "manifest-link":
				if err := os.Link(filepath.Join(f.saved, manifestName), filepath.Join(f.base, "clone")); err != nil {
					t.Skip(err)
				}
			default:
				if which == "bad-path" {
					m.Files[0].Path = "data/../../escape"
				}
				if which == "alternate" {
					m.Files[0].Path = "data\\..\\escape:alternate"
				}
				if which == "duplicate" {
					m.Files[1].Path = m.Files[0].Path
				}
				b, _ := json.Marshal(m)
				write(t, f.saved, manifestName, string(b))
			}
			if _, err := Restore(f.saved, f.exe, f.fresh); err == nil {
				t.Fatal("accepted altered backup")
			}
			absent(t, f.base, "fresh")
			absent(t, f.base, "escape")
			if read(t, f.exe, "apps.json") != "rules" {
				t.Fatal("overwrote rules")
			}
		})
	}
}

func TestRejectExistingAndNestedDestinations(t *testing.T) {
	f := setup(t)
	f.save(t)
	write(t, f.fresh, "keep", "existing")
	for _, dest := range []string{f.saved, f.fresh, f.data, filepath.Join(f.exe, "new"), filepath.Join(f.saved, "child")} {
		if _, err := Restore(f.saved, f.exe, dest); err == nil {
			t.Fatal("restored into unsafe destination", dest)
		}
	}
	for _, dest := range []string{f.saved, f.fresh, filepath.Join(f.data, "backup"), filepath.Join(f.exe, "backup"), filepath.Join(f.base, "missing", "backup")} {
		if _, err := Backup(f.data, f.exe, dest); err == nil {
			t.Fatal("backed up into unsafe destination", dest)
		}
	}
	if read(t, f.fresh, "keep") != "existing" {
		t.Fatal("overwrote existing data")
	}
}

func TestRejectSourceLinks(t *testing.T) {
	for _, which := range []string{"file", "directory", "ancestor", "attachment", "hardlink"} {
		t.Run(which, func(t *testing.T) {
			f := setup(t)
			target := filepath.Join(f.data, "20261214-03.pulse-v1.jsonl")
			link := filepath.Join(f.data, "20261214-04.pulse-v1.jsonl")
			if which == "directory" {
				if err := os.Rename(filepath.Join(f.data, appDir), filepath.Join(f.data, "other-apps")); err != nil {
					t.Fatal(err)
				}
				link = filepath.Join(f.data, appDir)
				target = filepath.Join(f.data, "other-apps")
			}
			if which == "attachment" {
				link = filepath.Join(f.exe, "apps.json")
				if err := os.Remove(link); err != nil {
					t.Fatal(err)
				}
			}
			if which == "ancestor" {
				link = filepath.Join(f.base, "link")
				target = f.base
				f.data = filepath.Join(link, "source")
			}
			var err error
			if which == "hardlink" {
				err = os.Link(target, link)
			} else {
				err = os.Symlink(target, link)
			}
			if err != nil {
				t.Skip("filesystem or account cannot create test link:", err)
			}
			if _, err = Backup(f.data, f.exe, f.saved); err == nil {
				t.Fatal("followed link")
			}
			absent(t, f.base, "saved")
		})
	}
}

func TestEmptyAndChangingInputs(t *testing.T) {
	f := setup(t)
	empty := filepath.Join(f.base, "empty")
	if err := os.Mkdir(empty, 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := Backup(empty, empty, f.saved); err == nil {
		t.Fatal("empty archive accepted")
	}
	src, err := rootAt(f.data)
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	name := ".pulse-health-v1.json"
	info, err := src.Lstat(name)
	if err != nil {
		t.Fatal(err)
	}
	write(t, f.data, name, "changed")
	if _, err = (sourceFile{src, name, name, info}).copy(nil, ""); err == nil {
		t.Fatal("changed input accepted")
	}
}

func TestFailureDoesNotRemoveUnrelatedEntries(t *testing.T) {
	f := setup(t)
	out, err := createTarget(f.fresh)
	if err != nil {
		t.Fatal(err)
	}
	if err = out.write("owned", bytes.NewBufferString("x")); err != nil {
		t.Fatal(err)
	}
	write(t, f.fresh, "external", "unchanged")
	err = errors.New("injected failure")
	out.finish(&err)
	if !strings.Contains(err.Error(), "clean") || read(t, f.fresh, "external") != "unchanged" {
		t.Fatal(err)
	}
	absent(t, f.fresh, "owned")
}

func TestCleanupPreservesReplacedEntry(t *testing.T) {
	f := setup(t)
	out, err := createTarget(f.fresh)
	if err != nil {
		t.Fatal(err)
	}
	if err = out.write("owned", bytes.NewBufferString("original")); err != nil {
		t.Fatal(err)
	}
	if err = os.Rename(filepath.Join(f.fresh, "owned"), filepath.Join(f.fresh, "moved")); err != nil {
		t.Fatal(err)
	}
	write(t, f.fresh, "owned", "replacement")
	err = errors.New("simulated failure")
	out.finish(&err)
	if read(t, f.fresh, "owned") != "replacement" || read(t, f.fresh, "moved") != "original" {
		t.Fatal("removed somebody else's data")
	}
}
