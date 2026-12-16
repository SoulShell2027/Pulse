package migrate

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
)

type owned struct {
	name string
	info fs.FileInfo
}

type target struct {
	parent, dir *os.Root
	name        string
	created     []owned
	dirs        map[string]bool
}

// Never replace an existing object. Require an existing parent so a failed
// operation can remove only the files and directories it created.
func createTarget(name string) (*target, error) {
	base := filepath.Base(name)
	if !filepath.IsLocal(base) || base == "." || strings.ContainsAny(base, "\\:") || strings.HasSuffix(base, ".") || strings.HasSuffix(base, " ") {
		return nil, errUnsafe
	}
	parent, err := rootAt(filepath.Dir(name))
	if err != nil {
		return nil, err
	}
	if err = parent.Mkdir(base, 0700); err != nil {
		parent.Close()
		return nil, err
	}
	dir, err := child(parent, base)
	if err != nil {
		_ = parent.Remove(base)
		parent.Close()
		return nil, err
	}
	return &target{parent: parent, dir: dir, name: base, dirs: map[string]bool{".": true}}, nil
}

func (t *target) mkdir(name string) error {
	if t.dirs[name] {
		return nil
	}
	if err := t.mkdir(path.Dir(name)); err != nil {
		return err
	}
	if err := checkParents(t.dir, name); err != nil {
		return err
	}
	if err := t.dir.Mkdir(name, 0700); err != nil {
		return err
	}
	t.dirs[name] = true
	info, err := t.dir.Lstat(name)
	if err != nil {
		return err
	}
	t.created = append(t.created, owned{name, info})
	return nil
}

func (t *target) write(name string, from io.Reader) (err error) {
	if !fs.ValidPath(name) || strings.ContainsAny(name, "\\:") {
		return errUnsafe
	}
	if err = t.mkdir(path.Dir(name)); err != nil {
		return err
	}
	if err = checkParents(t.dir, name); err != nil {
		return err
	}
	out, err := t.dir.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, out.Close()) }()
	info, err := out.Stat()
	if err != nil {
		return err
	}
	t.created = append(t.created, owned{name, info})
	if _, err = io.Copy(out, from); err != nil {
		return err
	}
	return out.Sync()
}

func (t *target) finish(err *error) {
	defer t.parent.Close()
	if *err == nil {
		t.dir.Close()
		return
	}
	// Never use RemoveAll: unrelated files created by another process are kept.
	var failed bool
	for i := len(t.created) - 1; i >= 0; i-- {
		item := t.created[i]
		name := item.name
		if checkParents(t.dir, name) != nil {
			failed = true
			continue
		}
		info, e := t.dir.Lstat(name)
		if errors.Is(e, fs.ErrNotExist) {
			continue
		}
		if e != nil || linked(info) || !os.SameFile(item.info, info) {
			failed = true
			continue
		}
		if e := t.dir.Remove(name); e != nil && !errors.Is(e, fs.ErrNotExist) {
			failed = true
		}
	}
	actual, e := t.dir.Stat(".")
	current, check := t.parent.Lstat(t.name)
	t.dir.Close()
	if e != nil || check != nil || !directory(current) || !os.SameFile(actual, current) || t.parent.Remove(t.name) != nil {
		failed = true
	}
	if failed {
		*err = errors.Join(*err, errors.New("could not fully clean the new destination"))
	}
}
