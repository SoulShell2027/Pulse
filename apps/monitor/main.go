package main

import (
	"context"
	"embed"
	"errors"
	"flag"
	"io/fs"
	"net"
	"net/http"
	"strconv"
	"time"

	"pulse.local/monitor/internal/dashboard"
	"pulse.local/monitor/internal/history"
	"pulse.local/monitor/internal/telemetry"
)

//go:embed all:ui
var ui embed.FS
var version = "dev"

var (
	sensors  = flag.Bool("sensors", true, "Enable additional hardware sensors")
	noOpen   = flag.Bool("no-open", false, "Do not open a browser")
	listen   = flag.String("listen", "127.0.0.1:9610", "HTTP bind address")
	allow    = flag.String("allow", "", "Private IPv4 subnet allowed in addition to localhost")
	discover = flag.Bool("discover", false, "Announce and receive Pulse ports on a matching private IPv4 LAN (requires -allow and LAN HTTP bind)")
	data     = flag.String("data", "", "History directory")
)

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
	if *discover {
		stop := monitor.StartDiscovery(ctx, ln.Addr().(*net.TCPAddr).AddrPort())
		defer stop()
	}
	failures := make(chan error, 1)
	go func() { failures <- app.Serve(ln) }()
	ready()
	collector := telemetry.NewWithSensors(*sensors, sensorPrompt())
	collector.SetHealthDirectory(*data)
	defer collector.Close()
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	sample := func() {
		s := collector.Read()
		monitor.AttachProcesses(&s)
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
