package telemetry

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestAppleSamplerIsLocalAndFresh(t *testing.T) {
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(base, "sample")
	sample := "CPU Power: 500 mW\n"
	if err := os.WriteFile(path, []byte(sample), 0600); err != nil {
		t.Fatal(err)
	}
	if value, _ := applePowerSample(path); value != sample {
		t.Fatal("fresh sample missing")
	}
	link := filepath.Join(base, "alias")
	if err := os.Symlink(path, link); err != nil {
		t.Fatal(err)
	}
	if _, status := applePowerSample(link); status != "permission" {
		t.Fatal("followed symlink")
	}
	alias := filepath.Join(base, "alias-dir")
	if err := os.Symlink(base, alias); err != nil {
		t.Fatal(err)
	}
	if value, _ := applePowerSample(filepath.Join(alias, "sample")); value != "" {
		t.Fatal("followed intermediate symlink")
	}
	hard := filepath.Join(base, "duplicate")
	if err := os.Link(path, hard); err != nil {
		t.Fatal(err)
	}
	if _, status := applePowerSample(path); status != "permission" {
		t.Fatal("hard link accepted")
	}
	if err := os.Remove(hard); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(path, 0660); err != nil {
		t.Fatal(err)
	}
	if _, status := applePowerSample(path); status != "permission" {
		t.Fatal("group writable sample accepted")
	}
	if err := os.Chmod(path, 0600); err != nil {
		t.Fatal(err)
	}
	past := time.Now().Add(-time.Minute)
	if err := os.Chtimes(path, past, past); err != nil {
		t.Fatal(err)
	}
	if value, _ := applePowerSample(path); value != "" {
		t.Fatal("stale sample reused")
	}
	if _, status := applePowerSample(""); status != "permission" {
		t.Fatal("default should not acquire or imply privilege")
	}
}
