package migrate

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	manifestName  = "manifest.json"
	historyPrefix = "data/"
	reviewPrefix  = "review/"
	appDir        = "pulse-apps-v1"
)

var errUnsafe = errors.New("refusing a link, special file, or changed path")

// Only exact, canonical names emitted by the Pulse writers are portable.
// Manifest strings are never used as filesystem paths.
func allowed(name string) bool {
	switch name {
	case "review/apps.json", "review/devices.json",
		"data/.pulse-network-v1.json", "data/.pulse-health-v1.json", "data/.pulse-devices-v1.json", "data/.pulse-device-events-v1.json":
		return true
	}
	file, ok := strings.CutPrefix(name, historyPrefix)
	if !ok {
		return false
	}
	if app, ok := strings.CutPrefix(file, appDir+"/"); ok {
		if app == "enabled.json" {
			return true
		}
		stem, ok := strings.CutSuffix(app, ".apps.json.gz")
		ms, err := strconv.ParseInt(stem, 10, 64)
		return ok && err == nil && ms > 0 && ms%600000 == 0 && strconv.FormatInt(ms, 10) == stem
	}
	for _, suffix := range []string{".pulse-v1.jsonl", ".pulse-30s-v1.jsonl", ".pulse-5m-v1.jsonl", ".pulse-1h-v1.jsonl"} {
		if stem, ok := strings.CutSuffix(file, suffix); ok {
			layout := "20060102"
			if suffix == ".pulse-v1.jsonl" {
				layout = "20060102-15"
			}
			stamp, err := time.Parse(layout, stem)
			return err == nil && stamp.Format(layout) == stem
		}
	}
	return false
}

func directory(info fs.FileInfo) bool { return info.IsDir() && !linked(info) }

// Pin each existing directory component separately. OpenRoot alone would
// follow a user-supplied symlink in the path used to establish the root.
func rootAt(abs string) (*os.Root, error) {
	volume := filepath.VolumeName(abs)
	if !filepath.IsAbs(abs) || strings.HasPrefix(volume, "\\") {
		return nil, errUnsafe
	}
	root, err := os.OpenRoot(volume + string(os.PathSeparator))
	if err != nil {
		return nil, err
	}
	parts := strings.Split(filepath.ToSlash(abs[len(volume):]), "/")
	for _, part := range parts {
		if part == "" {
			continue
		}
		next, err := child(root, part)
		root.Close()
		if err != nil {
			return nil, err
		}
		root = next
	}
	return root, nil
}

func child(parent *os.Root, name string) (*os.Root, error) {
	before, err := parent.Lstat(name)
	if err != nil {
		return nil, err
	}
	if !directory(before) {
		return nil, errUnsafe
	}
	root, err := parent.OpenRoot(name)
	if err != nil {
		return nil, err
	}
	actual, err := root.Stat(".")
	if err != nil || !os.SameFile(before, actual) {
		root.Close()
		return nil, errUnsafe
	}
	return root, nil
}

func checkParents(root *os.Root, name string) error {
	if !fs.ValidPath(name) || strings.ContainsAny(name, "\\:") {
		return errUnsafe
	}
	for part := path.Dir(name); part != "."; part = path.Dir(part) {
		info, err := root.Lstat(part)
		if err != nil || !directory(info) {
			return errUnsafe
		}
	}
	return nil
}

type sourceFile struct {
	root  *os.Root
	local string
	name  string
	info  fs.FileInfo
}

func (s sourceFile) unchanged(info fs.FileInfo) bool {
	return info.Mode().IsRegular() && !linked(info) && os.SameFile(s.info, info) && info.Size() == s.info.Size() && info.ModTime().Equal(s.info.ModTime())
}

func (s sourceFile) open() (*os.File, error) {
	if !s.info.Mode().IsRegular() || linked(s.info) || checkParents(s.root, s.local) != nil {
		return nil, errUnsafe
	}
	file, err := s.root.Open(s.local)
	if err != nil {
		return nil, err
	}
	current, err := file.Stat()
	if err != nil || !s.unchanged(current) || !singleLink(file, current) {
		file.Close()
		return nil, errUnsafe
	}
	return file, nil
}

// Backup ignores unrelated files in the live directory. Restore accepts only
// the layout written by Backup and verifies even the review-only attachments.
func inventory(root, exe *os.Root) ([]sourceFile, error) {
	strict := exe == nil
	prefix := historyPrefix
	if strict {
		prefix = ""
		info, err := root.Lstat("data")
		if err != nil || !directory(info) {
			return nil, errors.New("missing backup data directory")
		}
	}
	var items []sourceFile
	err := fs.WalkDir(root.FS(), ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if name == "." {
			return nil
		}
		if d.Type()&fs.ModeSymlink != 0 {
			return errUnsafe
		}
		full := prefix + name
		switch full {
		case "data", "review", "data/" + appDir:
			info, err := root.Lstat(name)
			if err != nil || !directory(info) {
				return errUnsafe
			}
			return nil
		case manifestName:
			if strict && d.Type().IsRegular() {
				return nil
			}
		}
		if !allowed(full) {
			if strict {
				return errors.New("unrecognized entry in backup")
			}
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		info, err := root.Lstat(name)
		if err != nil || !info.Mode().IsRegular() || linked(info) {
			return fmt.Errorf("%s: %w", full, errUnsafe)
		}
		items = append(items, sourceFile{root, name, full, info})
		return nil
	})
	if err != nil {
		return nil, err
	}
	if !strict {
		for _, name := range []string{"apps.json", "devices.json"} {
			info, e := exe.Lstat(name)
			if errors.Is(e, fs.ErrNotExist) {
				continue
			}
			if e != nil {
				return nil, e
			}
			if !info.Mode().IsRegular() || linked(info) {
				return nil, fmt.Errorf("%s: %w", name, errUnsafe)
			}
			items = append(items, sourceFile{exe, name, reviewPrefix + name, info})
		}
	}
	if len(items) == 0 {
		return nil, errors.New("no supported Pulse data found")
	}
	slices.SortFunc(items, func(a, b sourceFile) int { return strings.Compare(a.name, b.name) })
	return items, nil
}
