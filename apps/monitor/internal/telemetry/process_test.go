//go:build windows

package telemetry

import (
	"testing"
	"unsafe"
)

func TestWindowsCounterLayout(t *testing.T) {
	var pair item
	if unsafe.Offsetof(pair.Value) != 16 || unsafe.Sizeof(pair) != 24 {
		t.Fatal("Use Windows x64 PDH layout")
	}
}
