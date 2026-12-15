package telemetry

import (
	"bufio"
	"context"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Only the sensor worker controls this process. Its only protocol is a fixed
// request on stdin and bounded JSON lines on stdout. There is no local port.
type sensorProcess struct {
	cmd    *exec.Cmd
	input  io.WriteCloser
	output *bufio.Scanner
	job    windows.Handle
	bundle sensorBundle
}

// A job also covers a forced stop of the GUI or service, when defer cannot
// run and a driver probe may be blocked instead of waiting for stdin EOF.
func sensorJob() (windows.Handle, error) {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return 0, err
	}
	var limits windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	_, err = windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits)))
	if err != nil {
		windows.CloseHandle(job)
		return 0, err
	}
	return job, nil
}

func launchSensor(ctx context.Context, dir, digest string, requestAdmin bool) (*sensorProcess, error) {
	bundle, err := verifySensors(dir, digest)
	if err != nil {
		return nil, err
	}
	proc := &sensorProcess{bundle: bundle}
	ready := false
	defer func() {
		if !ready {
			proc.close()
		}
	}()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	system, err := windows.GetSystemDirectory()
	if err != nil {
		return nil, err
	}
	proc.job, err = sensorJob()
	if err != nil {
		return nil, err
	}

	cmd := exec.Command(filepath.Join(dir, helperName))
	if requestAdmin {
		cmd.Args = append(cmd.Args, "--request-admin")
	}
	cmd.Dir = dir
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
	// Use the same token as Pulse. Do not pass through process-wide CLR
	// hooks, search paths, or unrelated credentials from the environment.
	cmd.Env = []string{"PATH=" + system}
	for _, key := range []string{"SystemRoot", "WINDIR", "ProgramData", "ProgramFiles", "LOCALAPPDATA", "APPDATA",
		"USERPROFILE", "TEMP", "TMP", "COMPUTERNAME", "USERDOMAIN", "USERNAME"} {
		if value, ok := os.LookupEnv(key); ok {
			cmd.Env = append(cmd.Env, key+"="+value)
		}
	}
	proc.input, err = cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	proc.output = bufio.NewScanner(stdout)
	proc.output.Buffer(nil, 512*1024)
	if err = cmd.Start(); err != nil {
		return nil, err
	}
	proc.cmd = cmd
	handle, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(cmd.Process.Pid))
	if err != nil {
		return nil, err
	}
	defer windows.CloseHandle(handle)
	if err = windows.AssignProcessToJobObject(proc.job, handle); err != nil {
		return nil, err
	}
	ready = true
	return proc, nil
}

func (p *sensorProcess) close() {
	// EOF lets the library release its resources.
	if p.input != nil {
		p.input.Close()
	}
	if p.cmd != nil {
		kill := time.AfterFunc(time.Second, func() { _ = p.cmd.Process.Kill() })
		p.cmd.Wait()
		kill.Stop()
	}
	if p.job != 0 {
		windows.CloseHandle(p.job)
	}
	p.bundle.close()
}

// If the helper hangs in a device call, terminate it before waiting for the
// pipe reader. The next probe starts a clean instance after a cooldown.
func (p *sensorProcess) read(ctx context.Context, timeout time.Duration) boardSample {
	reply := make(chan boardSample, 1)
	go func() {
		at := time.Now()
		if _, err := io.WriteString(p.input, "read\n"); err != nil || !p.output.Scan() {
			reply <- boardSample{status: "error"}
			return
		}
		reply <- parseSensors(p.output.Bytes(), at)
	}()
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case b := <-reply:
		return b
	case <-timer.C:
	case <-ctx.Done():
		// A normal stop should allow an in-flight reading to finish.
		p.input.Close()
		select {
		case <-reply:
			return boardSample{status: "error"}
		case <-time.After(500 * time.Millisecond):
		}
	}
	if windows.TerminateJobObject(p.job, 1) != nil {
		_ = p.cmd.Process.Kill()
	}
	<-reply
	return boardSample{status: "error"}
}
