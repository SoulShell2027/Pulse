// Package migrate copies an explicitly stopped Pulse instance to a new local
// directory. It never starts a collector, updates services, or writes beside Pulse.
package migrate

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"strings"
)

const format = "pulse-backup-v1"
const maxManifest = 8 << 20

type Result struct {
	Files  int
	Bytes  int64
	Review int
}

type manifest struct {
	Format string  `json:"format"`
	Files  []entry `json:"files"`
}
type entry struct {
	Path   string `json:"path"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

func readManifest(root *os.Root, items []sourceFile) (manifest, error) {
	invalid := errors.New("invalid or incomplete Pulse backup manifest")
	info, err := root.Lstat(manifestName)
	if err != nil || info.Size() <= 0 || info.Size() > maxManifest {
		return manifest{}, invalid
	}
	file, err := (sourceFile{root, manifestName, manifestName, info}).open()
	if err != nil {
		return manifest{}, err
	}
	defer file.Close()
	b, err := io.ReadAll(io.LimitReader(file, maxManifest+1))
	if err != nil || int64(len(b)) != info.Size() {
		return manifest{}, invalid
	}
	var m manifest
	if json.Unmarshal(b, &m) != nil || m.Format != format || len(m.Files) != len(items) {
		return manifest{}, invalid
	}
	// Require the writer's canonical JSON, including field order. This also
	// rejects duplicate keys, extra properties, and alternate path encodings.
	generated, _ := json.Marshal(m)
	if !bytes.Equal(bytes.TrimSpace(b), generated) {
		return manifest{}, invalid
	}
	for i, item := range items {
		record := m.Files[i]
		if record.Path != item.name || record.Size != item.info.Size() || len(record.SHA256) != sha256.Size*2 {
			return manifest{}, invalid
		}
	}
	return m, nil
}

func (s sourceFile) copy(t *target, name string) (entry, error) {
	file, err := s.open()
	if err != nil {
		return entry{}, err
	}
	defer file.Close()
	if s.info.Size() < 0 || s.info.Size() == math.MaxInt64 {
		return entry{}, errors.New("invalid size")
	}
	h := sha256.New()
	limited := io.LimitReader(file, s.info.Size()+1)
	if t == nil {
		_, err = io.Copy(h, limited)
	} else {
		err = t.write(name, io.TeeReader(limited, h))
	}
	if err != nil {
		return entry{}, err
	}
	pos, err := file.Seek(0, io.SeekCurrent)
	if err != nil || pos != s.info.Size() {
		return entry{}, errors.New("file length changed")
	}
	info, err := file.Stat()
	if err != nil || !s.unchanged(info) {
		return entry{}, errUnsafe
	}
	digest := entry{s.name, pos, hex.EncodeToString(h.Sum(nil))}
	if t != nil {
		// Verify bytes on disk, not only the hash of the input stream.
		st, err := t.dir.Lstat(name)
		if err != nil {
			return entry{}, err
		}
		check, err := (sourceFile{t.dir, name, s.name, st}).copy(nil, "")
		if err != nil || check != digest {
			return entry{}, errors.New("destination verification failed")
		}
	}
	return digest, nil
}

func Backup(dataDir, exeDir, destination string) (Result, error) {
	return transfer(dataDir, exeDir, destination, false)
}

func Restore(backupDir, exeDir, destination string) (Result, error) {
	return transfer(backupDir, exeDir, destination, true)
}

func under(base, name string) bool {
	base = strings.ToLower(filepath.ToSlash(base))
	name = strings.ToLower(filepath.ToSlash(name))
	return name == base || strings.HasPrefix(name, strings.TrimSuffix(base, "/")+"/")
}

func transfer(source, exe, dest string, restore bool) (result Result, err error) {
	for _, dir := range []*string{&source, &exe, &dest} {
		if strings.TrimSpace(*dir) == "" {
			return Result{}, errors.New("missing directory")
		}
		*dir, err = filepath.Abs(*dir)
		if err != nil {
			return Result{}, err
		}
	}
	if under(source, dest) || under(exe, dest) {
		return Result{}, errors.New("choose a new destination outside the source and program directories")
	}
	src, err := rootAt(source)
	if err != nil {
		return Result{}, err
	}
	defer src.Close()
	var program *os.Root
	if !restore {
		program, err = rootAt(exe)
		if err != nil {
			return Result{}, err
		}
		defer program.Close()
	}
	items, err := inventory(src, program)
	if err != nil {
		return Result{}, err
	}
	m := manifest{Format: format}
	if restore {
		m, err = readManifest(src, items)
		if err != nil {
			return Result{}, err
		}
	}
	out, err := createTarget(dest)
	if err != nil {
		return Result{}, fmt.Errorf("destination must be a new directory: %w", err)
	}
	defer out.finish(&err)
	if !restore {
		if err = out.mkdir("data"); err != nil {
			return Result{}, err
		}
	}
	for i, s := range items {
		target, name := out, s.name
		review := strings.HasPrefix(name, reviewPrefix)
		if restore {
			if review {
				target = nil
			} else {
				name = strings.TrimPrefix(name, historyPrefix)
			}
		}
		record, e := s.copy(target, name)
		if e != nil {
			return Result{}, fmt.Errorf("%s: %w", s.name, e)
		}
		if restore {
			if record != m.Files[i] {
				return Result{}, fmt.Errorf("checksum mismatch for %s", s.name)
			}
		} else {
			m.Files = append(m.Files, record)
		}
		if review {
			result.Review++
		}
		if target != nil {
			result.Files++
			result.Bytes += record.Size
		}
	}
	current, err := inventory(src, program)
	if err != nil || len(current) != len(items) {
		return Result{}, errors.New("source changed during migration")
	}
	for i, item := range current {
		if item.name != items[i].name || !items[i].unchanged(item.info) {
			return Result{}, errors.New("source changed during migration")
		}
	}
	if !restore {
		b, e := json.Marshal(m)
		if e != nil || len(b) >= maxManifest {
			return Result{}, errors.New("manifest too large")
		}
		if err = out.write(manifestName, bytes.NewReader(append(b, '\n'))); err != nil {
			return Result{}, err
		}
	}
	return result, nil
}
