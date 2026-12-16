package applications

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"runtime"
	"time"
)

type limitedOutput bytes.Buffer

func (w *limitedOutput) Write(p []byte) (int, error) {
	buf := (*bytes.Buffer)(w)
	if len(p) > 16<<20-buf.Len() {
		return 0, errors.New("oversized OS output")
	}
	return buf.Write(p)
}

// Fixed system paths, no shell, no prompts. Never return command output or
// diagnostics to a client on failure: they may include paths and account names.
func localTable(ctx context.Context, path string, args ...string) ([]byte, bool) {
	cmd := exec.CommandContext(ctx, path, args...)
	cmd.Env = []string{"LC_ALL=C", "TZ=UTC0", "PATH=/usr/bin:/bin:/usr/sbin:/sbin"}
	var buf limitedOutput
	cmd.Stdout = &buf
	err := cmd.Run()
	return (*bytes.Buffer)(&buf).Bytes(), err == nil
}

func readSnapshot(_ map[int]process, at time.Time, _ map[string]bool) (Sample, map[int]process, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 2500*time.Millisecond)
	defer cancel()
	// ucomm is the executable name, never argv or environment variables.
	ps, psOK := localTable(ctx, "/bin/ps", "-axww", "-o", "pid=,ppid=,pcpu=,rss=,lstart=,ucomm=")
	table, complete := darwinProcesses(ps, runtime.NumCPU())
	raw, ok := localTable(ctx, "/usr/sbin/lsof", "-nP", "-iTCP", "-sTCP:LISTEN,ESTABLISHED", "-FpftnT")
	s := darwinSockets(raw)
	if !ok || s.partial {
		s.partial = true
		s.established = nil
	}
	// Non-root lsof can silently omit other users' ports. Keep any unowned
	// listeners from the system table, without fabricating PIDs or counters.
	if !ok || os.Geteuid() != 0 {
		status, available := localTable(ctx, "/usr/sbin/netstat", "-an", "-p", "tcp")
		if !available || !s.mergeDarwinListeners(status) {
			s.partial = true
		}
	}
	s.partial = s.partial || !psOK || !complete
	return s.report(table, at), table, nil
}
