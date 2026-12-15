# Pulse 算力看板

Windows x64 单机监控应用。Go 负责采集、历史和只读 HTTP 接口。React 与 TypeScript 页面编译后嵌入 EXE。采集和显示均在目标机和访问它的浏览器中完成。

## 当前部署

- 在可信网络中，用服务主机的局域网地址和端口访问看板。Windows 服务名为 `PulseMonitor`，以 `LocalService` 运行，自动启动。关闭预览电脑不会影响服务主机。
- 预览电脑的 [本机预览](http://127.0.0.1:9610/) 仅显示本机设备，不随系统启动。请用 `dist\Pulse-1.0.1-windows-x64\Pulse.exe` 启动，用同目录的 `Stop-Preview.cmd` 停止。关闭浏览器不会终止程序。
- 当前的 [部署包](dist/Pulse-1.0.1-windows-x64.zip) 和 [SHA-256 文件](dist/Pulse-1.0.1-windows-x64.zip.sha256) 位于 dist。打包不含设备数据、访问凭据和项目源码。

## 使用

概览中的 GPU 利用率标题可切换曲线。点显卡插图可查看完整型号、预留显存、驱动、风扇和磁盘。四个小图可打开指标详情。暂停只影响当前浏览器。切换范围或点继续刷新可恢复更新。
进程页支持按名称或 PID 搜索，点表头排序，点行查看进程。历史页支持 5 分钟、1 小时、6 小时及 24 小时视图，并可导出当前曲线 CSV。新装时只显示真实记录。设置里可切换外观和全屏。

## 安装其他机器

1. 目标机使用 Windows 10/11 x64。需查看 NVIDIA 指标时应有正常工作的 NVIDIA 驱动。无需 CUDA Toolkit、Go、Node 或 pnpm。
2. 校验 ZIP 后完整解压。双击 Pulse.exe 可预览，默认只监听本机。需要正式安装时先停止同端口预览，再双击 Install.cmd 并确认管理员提示。安装、升级及卸载共用 Pulse-Service.ps1。
3. 在同一可信局域网用浏览器打开目标机的 IPv4 地址及端口 9610。配置保存在服务启动参数里。默认自动检测一张活动物理网卡，允许的最大范围为该网卡的 /24 网段。多网卡、定制端口及网段可以从管理员 PowerShell 在解压目录运行以下命令。网段按实际环境修改。

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\Pulse-Service.ps1 -Action Install -Port 9610 -LanCIDR 192.168.0.0/24
Get-Service -Name PulseMonitor
Invoke-RestMethod -Uri http://127.0.0.1:9610/api/health
```

4. 更新时从新包执行同样的安装过程，服务将短暂重启并复用历史数据。卸载用 Uninstall.cmd，历史目录保留。脚本只在当前子进程使用 RemoteSigned。包未签名，使用前请核验来源。若浏览器下载的包被 Windows 标记为外部文件，请按组织的脚本执行策略处理。
5. 当 Windows 防火墙启用时，默认仅为专用和域网络添加指定程序、端口及来源网段的规则。已经管理防火墙的场景可加 `-NoFirewallRule`。应用独立校验 TCP 连接来源，允许本机及指定私网，忽略转发头。未配置登录、TLS 或公网访问。主机名、硬件信息、进程名及 PID 对网段内访问者可见，请勿把端口映射到公网。

### 数据及指标

| 范围 | 位置或口径 |
| --- | --- |
| 服务安装目录 | `%ProgramFiles%\PulseMonitor\Pulse.exe` |
| 服务历史 | `%ProgramData%\PulseMonitor\history` |
| 便携预览历史 | `%LOCALAPPDATA%\PulseMonitor\history` |
| 开发模式历史 | `output\dev-history` |
| GPU | 从系统目录加载 NVIDIA NVML。新版内存接口单列系统预留显存。旧版驱动回退到原显存接口。以 GiB、MiB 显示二进制容量。 |
| 进程 | Windows PDH 读取跨所有 GPU 的进程显存和最忙引擎。进程名与 PID 只在实时快照中提供，不保存进程历史。共享资源可能重复计数。 |
| 系统 | Windows 系统时间差、物理内存、固定磁盘和物理网卡流量。速率以 MiB/s 或 KiB/s 表示。 |
| 历史 | 每 2 秒采样，按 UTC 小时写入 JSONL。显示最近 24 小时，下一次小时轮转清理过期分段。历史点按实际覆盖时长取均值，统计栏保留原始极值。CSV 导出所选曲线的点，使用 ISO 时间。 |

### 项目结构

| 目录 | 职责 |
| --- | --- |
| apps/monitor | Go 服务入口、Windows 服务生命周期、内嵌静态资源 |
| apps/monitor/internal/telemetry | NVML、PDH、系统指标适配 |
| apps/monitor/internal/history | 采样落盘、恢复、区间统计 |
| apps/monitor/internal/dashboard | 来源限制、只读 HTTP 接口、页面分发 |
| apps/web | React 应用、仪表板、进程、历史页、数据轮询和重连 |
| packages/ui | 图表、分段选择器、弹窗、菜单与进度条 |
| deploy | 便携版说明、安装和卸载入口 |
| scripts | 开发、构建、Windows 图标资源和 ZIP 生成 |

### 开发与构建

在 Windows x64 下用 Node.js 24、pnpm 11.2.2 和 Go 1.26.3 验证。Git 仓库中保留了 Windows 图标资源对象。重建资源对象需要 Windows SDK 与 Visual C++ 工具，缺少时可复用该对象。

```powershell
pnpm install --frozen-lockfile
pnpm dev
pnpm test
pnpm build
pnpm package
```

- `pnpm dev` 启动 127.0.0.1:5173 与 127.0.0.1:9611。Web 页面热更新，Go 修改后重启开发命令。Ctrl+C 结束开发进程。
- `pnpm test` 运行 TypeScript 检查、go vet 与单元测试。设置环境变量 PULSE_HARDWARE_TEST=1 可额外执行当前机真实硬件读取测试。
- `pnpm build` 构建单个 Windows EXE。 `pnpm package` 构建 EXE、可独立部署的 ZIP 及校验值。更新版本时同步调整根 package.json 和发包说明。
- `GET /api/health` 查看版本。 `GET /api/snapshot?range=5m&gpu=0` 获取实时快照和聚合历史，range 支持 5m、1h、6h、24h。

### 已验证的范围

两台电脑的实机采集、局域网只读访问、服务主机安装升级与重启后恢复、桌面及手机浏览器布局、进程搜索、图表切换、深色模式、CSV、断线重连均已检查。24 小时跨度使用 43,200 点自动测试。未为验证启动方式重启整台电脑，也未在正式服务上运行卸载命令。
