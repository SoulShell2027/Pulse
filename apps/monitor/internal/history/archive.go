package history

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const dayLayout = "20060102"

func (t *tier) segment(name string) (time.Time, bool) {
	date, ok := strings.CutSuffix(name, t.suffix)
	if !ok {
		return time.Time{}, false
	}
	day, err := time.Parse(dayLayout, date)
	return day, err == nil && date == day.Format(dayLayout)
}

func (t *tier) load(dir string, entries []os.DirEntry, now int64) {
	// ReadDir sorts by name, so UTC day files arrive in order. Memory
	// stays bounded even when a restart appends a replacement for a row.
	for _, p := range entries {
		day, ok := t.segment(p.Name())
		if !ok || !p.Type().IsRegular() || day.Add(Day).UnixMilli() <= now-t.keep || day.UnixMilli() > now {
			continue
		}
		file, err := os.Open(filepath.Join(dir, p.Name()))
		if err != nil {
			continue
		}
		scan := bufio.NewScanner(file)
		scan.Buffer(nil, 256<<10)
		rows := make(map[int64]*summary)
		for scan.Scan() {
			var row summary
			if json.Unmarshal(scan.Bytes(), &row) != nil || row.Start < now-t.keep || row.Start+t.step > now ||
				row.Start < day.UnixMilli() || row.Start >= day.Add(Day).UnixMilli() || row.Start%t.step != 0 ||
				row.Last < row.Start || row.Last >= row.Start+t.step {
				continue
			}
			rows[row.Start] = &row
		}
		file.Close()
		first := len(t.records)
		for _, row := range rows {
			t.records = append(t.records, row)
		}
		part := t.records[first:]
		sort.Slice(part, func(i, j int) bool { return part[i].Start < part[j].Start })
	}
	t.saved = len(t.records)
}

func (t *tier) prune(dir string, entries []os.DirEntry, now int64) {
	for _, p := range entries {
		if day, ok := t.segment(p.Name()); ok && p.Type().IsRegular() && day.Add(Day).UnixMilli() <= now-t.keep {
			_ = os.Remove(filepath.Join(dir, p.Name()))
		}
	}
}

// A crash can leave a partial JSON record. Separate the next record from
// it without rewriting or truncating any part of the existing segment.
func appendLog(path string, checkTail bool) (*os.File, error) {
	flags := os.O_CREATE | os.O_APPEND | os.O_WRONLY
	if checkTail {
		flags = os.O_CREATE | os.O_APPEND | os.O_RDWR
	}
	file, err := os.OpenFile(path, flags, 0640)
	if err != nil || !checkTail {
		return file, err
	}
	info, err := file.Stat()
	if err == nil && info.Size() > 0 {
		var b [1]byte
		if _, err = file.ReadAt(b[:], info.Size()-1); err == nil && b[0] != '\n' {
			_, err = file.WriteString("\n")
		}
	}
	if err != nil {
		file.Close()
		return nil, err
	}
	return file, nil
}

func (t *tier) save(dir string) bool {
	// A single append per day handles the first-run backfill. On a normal
	// tick only the newly completed bucket is appended, if any. Retry an
	// unsuccessful batch on the next push. Duplicate rows are safe.
	for t.saved < len(t.records)-1 {
		d := time.UnixMilli(t.records[t.saved].Start).UTC()
		path := filepath.Join(dir, d.Format(dayLayout)+t.suffix)
		file, err := appendLog(path, true)
		if err != nil {
			return false
		}
		buf := bufio.NewWriterSize(file, 64<<10)
		enc := json.NewEncoder(buf)
		next := d.Truncate(Day).Add(Day).UnixMilli()
		i := t.saved
		for i < len(t.records)-1 && t.records[i].Start < next {
			if err = enc.Encode(t.records[i]); err != nil {
				break
			}
			i++
		}
		if err == nil {
			err = buf.Flush()
		}
		if file.Close() != nil || err != nil {
			return false
		}
		t.saved = i
	}
	return true
}
