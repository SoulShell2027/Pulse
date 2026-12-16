package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func expectFailure(t *testing.T, run func()) {
	t.Helper()
	defer func() {
		if recover() == nil {
			t.Error("expected verification to reject bad input")
		}
	}()
	run()
}

func TestReleaseScope(t *testing.T) {
	for _, tt := range []struct {
		version          string
		tasks, migration bool
	}{
		{"7.3.0-organic", false, false}, {"7.4.0-organic", true, false},
		{"8.0.0-organic", true, true}, {"next", true, true},
	} {
		if hasTasks(tt.version) != tt.tasks || hasMigration(tt.version) != tt.migration {
			t.Fatalf("incorrect validation scope %s", tt.version)
		}
	}
}

func TestReplayRequiresMeasurementsAndPreservesZero(t *testing.T) {
	point := func(values string) (s Point) {
		t.Helper()
		if err := json.Unmarshal([]byte(values), &s.V); err != nil {
			t.Fatal(err)
		}
		s.T = 1
		return
	}
	sample := point(`{"cpu":0,"gpu":0,"ram":13.5}`)
	compare(sample, sample)
	for _, values := range []string{`{}`, `{"cpu":0,"ram":13.5}`, `{"cpu":null,"gpu":0,"ram":13.5}`, `{"cpu":0,"gpu":0,"ram":10}`} {
		expectFailure(t, func() { compare(sample, point(values)) })
	}
	empty := point(`{}`)
	expectFailure(t, func() { compare(empty, empty) })
	noGPU := point(`{"cpu":0,"ram":10}`)
	compare(noGPU, noGPU)
}

func TestPreviousDailyCoverage(t *testing.T) {
	before := []reviewDay{{"2026-12-13", totals{}}, {"2026-12-14", totals{120, 90}}, {"2026-12-15", totals{1, 0}}}
	after := append([]reviewDay(nil), before...)
	after[2].Stats.CPUSamples++
	if checkReview(before, after) != 1 {
		t.Fatal("current or empty days counted")
	}
	next := append(append([]reviewDay(nil), after[1:]...), reviewDay{"2026-12-16", totals{}})
	if checkReview(before, next) != 1 {
		t.Fatal("lost previous day crossing midnight")
	}
	next[0].Stats.GPUSamples--
	expectFailure(t, func() { checkReview(before, next) })
	after[1].Stats = totals{}
	expectFailure(t, func() { checkReview(before, after) })
}

func TestRestoreComparedIndependentOfManifest(t *testing.T) {
	src, dst := t.TempDir(), t.TempDir()
	put := func(dir, name, text string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
	}
	const segment = "20261214.pulse-5m-v1.jsonl"
	for _, dir := range []string{src, dst} {
		put(dir, segment, "abc")
		put(dir, ".pulse-devices-v1.json", "[]")
	}
	if checkRestore(src, dst) != 2 {
		t.Fatal("missed segment or temporary peer data")
	}
	put(dst, segment, "abd")
	expectFailure(t, func() { checkRestore(src, dst) })
}
