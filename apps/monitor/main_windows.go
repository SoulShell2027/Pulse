//go:build windows

package main

import (
	"context"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"pulse.local/monitor/internal/dashboard"
)

const serviceName = "PulseMonitor"

var (
	service        = flag.Bool("service", false, "Run as Windows service")
	sensorAdmin    = flag.Bool("sensor-admin", false, "Request elevation once for the read-only sensor reader on a 127.0.0.1 preview")
	recommendedLAN = flag.Bool("recommended-lan", false, "Print the suggested private IPv4 subnet for the installer and exit")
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

func sensorPrompt() bool {
	prompt := allowSensorPrompt(*sensorAdmin, *sensors, *service, *listen, *allow)
	if prompt {
		// A service wrapper may omit -service. Never ask from Session 0.
		var session uint32
		prompt = windows.ProcessIdToSessionId(uint32(os.Getpid()), &session) == nil && session != 0
	}
	return prompt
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
	if *recommendedLAN {
		if flag.NFlag() != 1 || flag.NArg() != 0 {
			os.Exit(2)
		}
		fmt.Println(dashboard.RecommendedLAN())
		return
	}
	explicitData := *data != ""
	if *data == "" {
		base := os.Getenv("LOCALAPPDATA")
		if *service {
			base = os.Getenv("ProgramData")
		}
		*data = filepath.Join(base, "PulseMonitor", "history")
	}
	if handled, err := runMigration(explicitData); handled {
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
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
