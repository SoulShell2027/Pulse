//go:build windows

package main

import (
	"context"
	"embed"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"pulse.local/monitor/internal/dashboard"
	"pulse.local/monitor/internal/history"
	"pulse.local/monitor/internal/telemetry"
)

//go:embed all:ui
var ui embed.FS
var version = "dev"

const serviceName = "PulseMonitor"

var (
	service     = flag.Bool("service", false, "Run as Windows service")
	sensors     = flag.Bool("sensors", true, "Start the bundled hardware sensor reader")
	sensorAdmin = flag.Bool("sensor-admin", false, "Request elevation once for the read-only sensor reader on a 127.0.0.1 preview")
	noOpen      = flag.Bool("no-open", false, "Do not open a browser")
	listen      = flag.String("listen", "127.0.0.1:9610", "HTTP bind address")
	allow       = flag.String("allow", "", "Private IPv4 subnet allowed in addition to localhost")
	data        = flag.String("data", "", "History directory")
)

func openBrowser(url string) {
	verb, _ := windows.UTF16PtrFromString("open")
	to, _ := windows.UTF16PtrFromString(url)
	_ = windows.ShellExecute(0, verb, to, nil, nil, windows.SW_SHOWNORMAL)
}

// Only a local launch flag can opt in. Neither a web request, a LAN bind,
// a service start nor a restart of the helper can display a UAC prompt.
func allowSensorPrompt(requested, enabled, asService bool, bind, subnet string) bool {
	host, _, err := net.SplitHostPort(bind)
	return requested && enabled && !asService && subnet == "" && err == nil && host == "127.0.0.1"
}

func run(ctx context.Context, ready func()) error {
	acl, err := dashboard.NewAccess(*allow)
	if err != nil {
		return err
	}
	root, _ := fs.Sub(ui, "ui")
	store := history.Open(*data)
	monitor := dashboard.NewMonitor(acl, *data)
	app := &http.Server{Handler: monitor.Handler(store, root, acl, version), ReadTimeout: 6 * time.Second, WriteTimeout: 10 * time.Second, IdleTimeout: 35 * time.Second, MaxHeaderBytes: 8192}
	ln, err := net.Listen("tcp4", *listen)
	if err != nil {
		return err
	}
	defer ln.Close()
	failures := make(chan error, 1)
	go func() { failures <- app.Serve(ln) }()
	ready()
	prompt := allowSensorPrompt(*sensorAdmin, *sensors, *service, *listen, *allow)
	if prompt {
		// A service wrapper may omit -service. Never ask from Session 0.
		var session uint32
		prompt = windows.ProcessIdToSessionId(uint32(os.Getpid()), &session) == nil && session != 0
	}
	collector := telemetry.NewWithSensors(*sensors, prompt)
	collector.SetHealthDirectory(*data)
	defer collector.Close()
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	sample := func() {
		s := collector.Read()
		monitor.ObserveGPU(s)
		store.Push(s)
	}
	sample()
	monitorCtx, stopMonitor := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		monitor.Run(monitorCtx)
	}()
	defer func() {
		stopMonitor()
		select {
		case <-done:
		case <-time.After(3 * time.Second):
		}
	}()
	if !*service && !*noOpen {
		openBrowser("http://127.0.0.1:" + strconv.Itoa(ln.Addr().(*net.TCPAddr).Port) + "/")
	}
	for {
		select {
		case <-ctx.Done():
			shutdown, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			return app.Shutdown(shutdown)
		case e := <-failures:
			if errors.Is(e, http.ErrServerClosed) {
				return nil
			}
			return e
		case <-ticker.C:
			sample()
		}
	}
}

type daemon struct{}

func (daemon) Execute(_ []string, requests <-chan svc.ChangeRequest, status chan<- svc.Status) (bool, uint32) {
	status <- svc.Status{State: svc.StartPending, WaitHint: 20000}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ch := make(chan error, 1)
	online := make(chan struct{})
	go func() { ch <- run(ctx, func() { close(online) }) }()
	for {
		select {
		case <-online:
			status <- svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown}
			online = nil
		case req := <-requests:
			switch req.Cmd {
			case svc.Interrogate:
				status <- req.CurrentStatus
			case svc.Stop, svc.Shutdown:
				status <- svc.Status{State: svc.StopPending, WaitHint: 8000}
				cancel()
			}
		case err := <-ch:
			if err != nil {
				writeError(err)
				return false, 1
			}
			return false, 0
		}
	}
}
func writeError(err error) {
	if *data != "" {
		_ = os.MkdirAll(*data, 0750)
		_ = os.WriteFile(filepath.Join(*data, "last-error.log"), []byte(time.Now().Format(time.RFC3339)+" "+err.Error()), 0640)
	}
}
func main() {
	flag.Parse()
	if *data == "" {
		base := os.Getenv("LOCALAPPDATA")
		if *service {
			base = os.Getenv("ProgramData")
		}
		*data = filepath.Join(base, "PulseMonitor", "history")
	}
	if *service {
		if e := svc.Run(serviceName, daemon{}); e != nil {
			writeError(e)
			os.Exit(1)
		}
		return
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	if err := run(ctx, func() { fmt.Println("Pulse", version, *listen) }); err != nil {
		fmt.Fprintln(os.Stderr, err)
		if !*noOpen {
			// A second double click opens an existing local instance.
			host, port, _ := net.SplitHostPort(*listen)
			url := "http://127.0.0.1:" + port + "/"
			if host == "127.0.0.1" {
				client := http.Client{Timeout: 2 * time.Second}
				if r, e := client.Get(url + "api/health"); e == nil {
					r.Body.Close()
					if r.StatusCode == 200 {
						openBrowser(url)
						return
					}
				}
			}
			title, _ := windows.UTF16PtrFromString("Pulse")
			msg, _ := windows.UTF16PtrFromString("无法启动看板，请检查端口是否被占用。\n" + err.Error())
			windows.MessageBox(0, msg, title, windows.MB_ICONERROR)
		}
		os.Exit(1)
	}
}
