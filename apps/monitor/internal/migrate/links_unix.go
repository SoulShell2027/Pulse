//go:build linux || darwin

package migrate

import (
	"io/fs"
	"os"
	"syscall"
)

func linked(info fs.FileInfo) bool { return info.Mode()&fs.ModeSymlink != 0 }
func singleLink(_ *os.File, info fs.FileInfo) bool {
	st, ok := info.Sys().(*syscall.Stat_t)
	return ok && st.Nlink == 1
}
