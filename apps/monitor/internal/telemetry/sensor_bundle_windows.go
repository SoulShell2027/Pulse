package telemetry

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/sys/windows"
)

// Set by the packager after building the helper and all its dependencies.
// A development build never executes an arbitrary EXE found next to it.
var sensorManifestDigest string

const (
	helperName   = "Pulse.Sensors.exe"
	manifestName = "SHA256SUMS.txt"
)

var errBundle = errors.New("sensor directory does not match the application build")

// Hold read-only, non-shared-for-write/delete handles to the verified files
// through process exit. The CLR may load some assemblies lazily.
type sensorBundle []*os.File

func (b sensorBundle) close() {
	for _, f := range b {
		f.Close()
	}
}

func (b *sensorBundle) pin(path string, directory bool) (*os.File, error) {
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return nil, err
	}
	h, err := windows.CreateFile(name, windows.GENERIC_READ, windows.FILE_SHARE_READ,
		nil, windows.OPEN_EXISTING, windows.FILE_FLAG_OPEN_REPARSE_POINT|windows.FILE_FLAG_BACKUP_SEMANTICS, 0)
	if err != nil {
		return nil, err
	}
	f := os.NewFile(uintptr(h), path)
	*b = append(*b, f)
	var info windows.ByHandleFileInformation
	if windows.GetFileInformationByHandle(h, &info) != nil ||
		info.FileAttributes&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 ||
		(info.FileAttributes&windows.FILE_ATTRIBUTE_DIRECTORY != 0) != directory {
		return nil, errBundle
	}
	return f, nil
}

// Authenticate the complete flat directory, not just the executable.
// Never resolve a path from the manifest, even if a package is malformed.
func verifySensors(dir, digest string) (sensorBundle, error) {
	var locked sensorBundle
	valid := false
	defer func() {
		if !valid {
			locked.close()
		}
	}()
	if !filepath.IsAbs(dir) || len(digest) != sha256.Size*2 {
		return nil, errBundle
	}
	if _, err := locked.pin(dir, true); err != nil {
		return nil, err
	}
	f, err := locked.pin(filepath.Join(dir, manifestName), false)
	if err != nil {
		return nil, err
	}
	data, err := io.ReadAll(io.LimitReader(f, 128*1024+1))
	hash := sha256.Sum256(data)
	if err != nil || len(data) > 128*1024 || !strings.EqualFold(hex.EncodeToString(hash[:]), digest) {
		return nil, errBundle
	}

	checksums := make(map[string]string)
	for line := range strings.Lines(string(data)) {
		sha, name, ok := strings.Cut(strings.TrimRight(line, "\r\n"), "  ")
		if !ok || len(sha) != sha256.Size*2 || name == "" || checksums[name] != "" {
			return nil, errBundle
		}
		checksums[name] = sha
	}
	entries, err := os.ReadDir(dir)
	if err != nil || checksums[helperName] == "" || len(entries) != len(checksums)+1 {
		return nil, errBundle
	}
	for _, entry := range entries {
		name := entry.Name()
		if name == manifestName {
			continue
		}
		if checksums[name] == "" || !entry.Type().IsRegular() {
			return nil, errBundle
		}
		file, err := locked.pin(filepath.Join(dir, name), false)
		if err != nil {
			return nil, err
		}
		h := sha256.New()
		if _, err := io.Copy(h, file); err != nil || !strings.EqualFold(hex.EncodeToString(h.Sum(nil)), checksums[name]) {
			return nil, errBundle
		}
	}
	valid = true
	return locked, nil
}
