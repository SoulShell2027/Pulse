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
	"path/filepath"
	"strconv"
	"time"

	"pulse.local/monitor/internal/dashboard"
	"pulse.local/monitor/internal/history"
	"pulse.local/monitor/internal/migrate"
	"pulse.local/monitor/internal/telemetry"
	"pulse.local/monitor/internal/update"
)

//go:embed all:ui
var ui embed.FS
var version = "dev"

var (
	backupTo    = flag.String("backup-to", "", "Copy stopped Pulse history and settings to a new private directory")
	restoreFrom = flag.String("restore-from", "", "Restore a trusted Pulse backup into a new explicit -data directory")
	feed        = flag.String("update-feed", "", "Absolute pulse-release.json path or HTTPS URL; update checks disabled by default")
	publisher   = flag.String("update-key", "", "Absolute path of a trusted Ed25519 publisher public key in SPKI PEM")
	downloads   = flag.String("update-dir", "", "Existing private directory for verified new archives. Omit to check only.")
	variant     = flag.String("update-variant", "", "enhanced for Windows drivers, cli for macOS tarball; default Windows standard, macOS DMG or Linux archive")
	sensors     = flag.Bool("sensors", true, "Enable additional hardware sensors")
	noOpen      = flag.Bool("no-open", false, "Do not open a browser")
	networkUI   = flag.Bool("network-ui", false, "Allow local settings to control explicit listener under the -allow ceiling")
	listen      = flag.String("listen", "127.0.0.1:9610", "Explicit HTTP address (default: automatic private LAN, otherwise localhost)")
	allow       = flag.String("allow", "", "Private IPv4 subnet allowed in addition to localhost")
	discover    = flag.Bool("discover", false, "Announce and receive Pulse ports on a matching private IPv4 LAN (requires -allow and LAN HTTP bind)")
	data        = flag.String("data", "", "History directory")
)

// Handle maintenance before MkdirAll, service dispatch, sensor access or listen.
func runMigration(explicitData bool) (bool, error) {
	var backup, restore, other bool
	flag.Visit(func(f *flag.Flag) {
		switch f.Name {
		case "backup-to":
			backup = true
		case "restore-from":
			restore = true
		case "data", "no-open":
		default:
			other = true
		}
	})
	if !backup && !restore {
		return false, nil
	}
	if other || backup == restore || flag.NArg() != 0 || backup && *backupTo == "" || restore && (*restoreFrom == "" || !explicitData) {
		return true, errors.New("use -backup-to NEW_DIRECTORY [-data SOURCE] or -restore-from BACKUP -data NEW_DIRECTORY, without service or network options")
	}
	exe, err := os.Executable()
	if err != nil {
		return true, err
	}
	fmt.Fprintln(os.Stderr, "仅适用于已停止采集的 Pulse。备份可能含有敏感信息，请妥善保管。")
	var result migrate.Result
	if backup {
		result, err = migrate.Backup(*data, filepath.Dir(exe), *backupTo)
	} else {
		result, err = migrate.Restore(*restoreFrom, filepath.Dir(exe), *data)
	}
	if err != nil {
		return true, err
	}
	if restore {
		fmt.Println("已恢复到全新数据目录。启动前请核对设备列表与局域网授权。")
	} else {
		fmt.Println("已创建备份。")
	}
	fmt.Printf("已写入 %d 个文件，共 %d 字节。\n", result.Files, result.Bytes)
	if result.Review > 0 {
		fmt.Fprintln(os.Stdout, "备份的 review 目录包含独立配置。恢复操作不会启用这些文件。请人工核对后，按需将 apps.json 或旧版 devices.json 放到目标程序旁。")
	}
	return true, nil
}

func run(ctx context.Context, ready func()) error {
	explicit := false
	flag.Visit(func(f *flag.Flag) {
		if f.Name == "listen" || f.Name == "allow" {
			explicit = true
		}
	})
	ln, acl, err := dashboard.ListenDashboard(dashboard.NetworkOptions{
		Listen: *listen, Allow: *allow, Directory: *data,
		Managed:     explicit && !*networkUI || *discover || sensorPrompt(),
		LegacyLocal: *service && !explicit && !*networkUI,
	})
	if err != nil {
		return err
	}
	defer ln.Close()
	*listen = ln.Addr().String()
	networkCtx, cancelNetwork := context.WithCancel(ctx)
	defer cancelNetwork()
	go ln.Watch(networkCtx)
	root, _ := fs.Sub(ui, "ui")
	store := history.Open(*data)
	monitor := dashboard.NewMonitor(acl, *data)
	app := &http.Server{Handler: monitor.Handler(store, root, acl, version), ReadTimeout: 6 * time.Second, WriteTimeout: 10 * time.Second, IdleTimeout: 35 * time.Second, MaxHeaderBytes: 8192}
	monitor.Updates.Start(ctx, update.Config{Feed: *feed, Key: *publisher, Directory: *downloads, Version: version, Variant: *variant})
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
