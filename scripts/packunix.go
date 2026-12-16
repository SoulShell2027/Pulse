// Construct tar files with Unix executable bits even on a Windows build host.
// Only explicitly listed assets are distributable. Never copy runtime config.
package main

import (
	"archive/tar"
	"compress/gzip"
	"io"
	"os"
	"path/filepath"
)

func check(err error) {
	if err != nil {
		panic(err)
	}
}

func main() {
	dir, label := os.Args[1], os.Args[2]
	output, err := os.Create(filepath.Join(dir, label+".tar.gz"))
	check(err)
	zip := gzip.NewWriter(output)
	w := tar.NewWriter(zip)
	for _, name := range os.Args[3:] {
		file, err := os.Open(filepath.Join(dir, label, name))
		check(err)
		st, err := file.Stat()
		check(err)
		mode := int64(0644)
		if name == "pulse" || name == "pulse-meter.py" || filepath.Ext(name) == ".sh" || filepath.Ext(name) == ".command" {
			mode = 0755
		}
		check(w.WriteHeader(&tar.Header{Name: label + "/" + name, Mode: mode, Size: st.Size(), Typeflag: tar.TypeReg}))
		_, err = io.Copy(w, file)
		check(err)
		check(file.Close())
	}
	check(w.Close())
	check(zip.Close())
	check(output.Close())
}
