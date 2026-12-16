// Portable, local-only checks for Windows x64. No installation or remote target.
package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var digests string // fixed by the packager from the exact four verified executables
var versions = [...]string{"7.3.0", "7.4.0", "8.0.0"}

type result struct {
	Version   string `json:"version"`
	State     string `json:"state"`
	Segments  int    `json:"segments,omitempty"`
	Days      int    `json:"priorDays,omitempty"`
	Identical int    `json:"identicalFiles,omitempty"`
	Task      string `json:"task,omitempty"`
}

type report struct {
	Schema  int      `json:"schema"`
	Scope   string   `json:"scope"`
	Results []result `json:"results"`
}

var terminal = regexp.MustCompile(`OK ([0-9.]+)-organic windows/amd64: ([1-9][0-9]*) segments, [0-9]+ GPUs, old sample [0-9]+, restart [0-9]+ -> [0-9]+$`)
var prior = regexp.MustCompile(`Old sample OK, ([0-9]+) populated prior days matched;`)
var identical = regexp.MustCompile(`Migration OK, ([1-9][0-9]*) files identical;`)

// Parse only known aggregate fields, never forward raw benchmark or error output.
func parse(version, text string) result {
	bad := result{Version: version, State: "incomplete"}
	end := terminal.FindStringSubmatch(strings.TrimSpace(text))
	days := prior.FindAllStringSubmatch(text, -1)
	if end == nil || end[1] != version || len(days) != 2 || strings.Contains(text, "Peer online") {
		return bad
	}
	n, err := strconv.Atoi(end[2])
	if err != nil {
		return bad
	}
	r := result{Version: version, State: "passed", Segments: n, Days: 13}
	for _, d := range days {
		i, err := strconv.Atoi(d[1])
		if err != nil || i > 13 {
			return bad
		}
		r.Days = min(r.Days, i)
	}
	if r.Days == 0 {
		r.State = "partial"
	}
	if version != "7.3.0" {
		full := strings.Count(text, "Task fixture: 0 remaining;")
		limited := strings.Count(text, "Task fixture: partial, unverified, no counts;")
		if full+limited != 2 {
			return bad
		}
		r.Task = "zero-confirmed"
		if limited != 0 {
			r.Task = "unverified"
			r.State = "partial"
		}
	}
	if version == "8.0.0" {
		restored := identical.FindStringSubmatch(text)
		if restored == nil {
			return bad
		}
		count, err := strconv.Atoi(restored[1])
		if err != nil || count < r.Segments {
			return bad
		}
		r.Identical = count
	}
	return r
}

func load(dir string) ([][]byte, bool) {
	pins := strings.Split(digests, ",")
	if len(pins) != len(versions)+1 {
		return nil, false
	}
	files := make([][]byte, len(pins))
	for i, pin := range pins {
		name := "check.exe"
		if i != 0 {
			name = "Pulse-" + versions[i-1] + ".exe"
		}
		path := filepath.Join(dir, "checks", name)
		st, err := os.Lstat(path)
		if err != nil || !st.Mode().IsRegular() || st.Size() <= 0 || st.Size() > 64<<20 {
			return nil, false
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return nil, false
		}
		sum := sha256.Sum256(data)
		if hex.EncodeToString(sum[:]) != pin {
			return nil, false
		}
		files[i] = data
	}
	return files, true
}

func runOne(root, version string, probe, app []byte) (r result) {
	r = result{Version: version, State: "prepare-failed"}
	work, err := os.MkdirTemp(root, "Pulse-verify-")
	if err != nil {
		return
	}
	defer func() {
		if os.RemoveAll(work) != nil {
			r.State = "cleanup-failed"
			fmt.Println("临时目录未清理，请检查", work)
		}
	}()
	// Backups must be outside the executable directory.
	program := filepath.Join(work, "program")
	if os.Mkdir(program, 0700) != nil {
		return
	}
	check := filepath.Join(program, "check.exe")
	bin := filepath.Join(program, "pulse.exe")
	if os.WriteFile(check, probe, 0700) != nil || os.WriteFile(bin, app, 0700) != nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, check, bin, version+"-organic")
	cmd.Dir = work
	cmd.Env = append(os.Environ(), "TEMP="+work, "TMP="+work)
	var out bytes.Buffer
	cmd.Stdout = &out
	if cmd.Run() != nil {
		r.State = "check-failed"
		if ctx.Err() != nil {
			r.State = "timeout"
		}
		return
	}
	return parse(version, out.String())
}

func verify() int {
	exe, err := os.Executable()
	if err != nil {
		return 1
	}
	folder := filepath.Dir(exe)
	files, ok := load(folder)
	if !ok {
		fmt.Println("校验失败。请完整解压可信的原始 ZIP 后重试。")
		return 1
	}
	cache, err := os.UserCacheDir()
	if err != nil || !filepath.IsAbs(cache) || strings.HasPrefix(cache, `\\`) {
		fmt.Println("未找到本机用户临时目录。")
		return 1
	}
	file, err := os.CreateTemp(folder, "Pulse-result-*.json")
	if err != nil {
		fmt.Println("结果无法保存，请将完整文件夹复制到可写位置。")
		return 1
	}
	defer file.Close()
	summary := report{Schema: 1, Scope: "windows-amd64-loopback-only"}
	exit := 0
	fmt.Println("Pulse 本机离线验证。请保持本机看板运行，等待本窗口完成。")
	for i, v := range versions {
		fmt.Printf("正在验证 %s (%d/%d)…\n", v, i+1, len(versions))
		r := runOne(cache, v, files[0], files[i+1])
		summary.Results = append(summary.Results, r)
		switch r.State {
		case "passed":
			fmt.Printf("通过。历史片段 %d 个，已核对 %d 个有数据的历史日期。\n", r.Segments, r.Days)
		case "partial":
			fmt.Println("部分验证。缺少历史日样本或完整任务读数。")
			if exit == 0 {
				exit = 2
			}
		default:
			fmt.Println("未通过。请检查本机看板、历史读取权限和磁盘空间。", r.State)
			exit = 1
		}
		if r.State == "cleanup-failed" {
			break
		}
	}
	enc := json.NewEncoder(file)
	enc.SetIndent("", "  ")
	if enc.Encode(summary) != nil || file.Sync() != nil {
		fmt.Println("未能写入报告。")
		return 1
	}
	fmt.Println("本次结果", filepath.Base(file.Name()))
	fmt.Println("仅验证本机。跨设备互读尚未测试。")
	return exit
}

func main() {
	batch := len(os.Args) == 2 && os.Args[1] == "--batch"
	if !batch && len(os.Args) != 1 {
		os.Exit(1)
	}
	code := verify()
	if !batch {
		fmt.Println("按回车键关闭。")
		_, _ = bufio.NewReader(os.Stdin).ReadString('\n')
	}
	os.Exit(code)
}
