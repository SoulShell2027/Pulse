//go:build linux || darwin

package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"syscall"
)

// Unix supervisors run Pulse in the foreground and send SIGTERM on stop.
var service = flag.Bool("service", false, "Run under a service manager, without opening a browser")

func sensorPrompt() bool { return false }

func defaultData() (string, error) {
	if runtime.GOOS == "linux" {
		state := os.Getenv("XDG_STATE_HOME")
		if !filepath.IsAbs(state) {
			home, err := os.UserHomeDir()
			if err != nil {
				return "", err
			}
			state = filepath.Join(home, ".local", "state")
		}
		return filepath.Join(state, "pulse", "history"), nil
	}
	root, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(root, "Pulse", "history"), nil
}

func openBrowser(url string) {
	tool := "/usr/bin/open"
	if runtime.GOOS == "linux" {
		if os.Getenv("DISPLAY") == "" && os.Getenv("WAYLAND_DISPLAY") == "" {
			return
		}
		tool = "/usr/bin/xdg-open"
	}
	go func() { _ = exec.Command(tool, url).Run() }()
}

func start() error {
	flag.Parse()
	explicitData := *data != ""
	if *data == "" {
		dir, err := defaultData()
		if err != nil {
			return fmt.Errorf("use -data to specify an accessible directory: %w", err)
		}
		*data = dir
	}
	if handled, err := runMigration(explicitData); handled {
		return err
	}
	if err := os.MkdirAll(*data, 0700); err != nil {
		return err
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	return run(ctx, func() { fmt.Println("Pulse", version, *listen) })
}
func main() {
	if err := start(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
