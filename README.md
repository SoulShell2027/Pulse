# Pulse 3.1.1 · 有机生命

Windows x64 本地算力看板。Go 采集硬件数据并保存历史，React、TypeScript 和 Three.js 编译后随 EXE 一同分发，在浏览器里直接运行。

青绿色与暖橙色的光丝围绕设备舒展，进程和历史页的多层曲面随负载起伏。界面随硬件负载改变节奏，负载降低后光效逐步恢复，数值仍按最新实际读数显示。

光带沿着三维显卡前后流动，背面的光线会被机身遮住。负载改变光带节奏，温度改变光色。显卡为原创示意模型，型号和读数来自采样。扇叶根据驱动报告的风扇百分比按比例转动，未报告或为零时静止，画面转速不代表实际 RPM。场景在 70–86 °C 区间逐步偏暖，此配色仅供展示，温度以数值为准。

在概览里拖动或使用方向键旋转，双击、按 Home 键或点复位按钮恢复视角。点击沉浸模式可放大主体，静置约三秒隐藏工具栏。移动指针、轻触或按 Tab 唤回，按 Esc 或点击退出沉浸返回。

场景在浏览器中用 WebGL 2 绘制，没有三维加速时显示静态插图。打开系统的减少动态效果后可手动旋转。暂停、连接中断、页面进入后台或场景离开视口时停止自动渲染。

## 独立预览

本分支 `codex/organic` 从 Pulse 3.0 融合版的 `3a7c5a1` 创建。在本工作目录执行 `pnpm package` 会生成 [Windows x64 部署包](dist/Pulse-3.1.1-organic-windows-x64.zip) 和 [SHA-256 文件](dist/Pulse-3.1.1-organic-windows-x64.zip.sha256)。包中不含采样数据、访问凭据或项目源码。

在项目根目录运行以下命令后打开 [有机生命本机预览](http://127.0.0.1:9617/)。

```powershell
.\dist\Pulse-3.1.1-organic-windows-x64\Pulse.exe -no-open -listen 127.0.0.1:9617 -data output\preview-organic-history
```

关闭浏览器后预览程序继续采集，运行对应版本目录中的 `Stop-Preview.cmd` 可以停止它。该命令使用独立的本机端口与数据目录，已有的本机预览和远端正式服务可继续运行。三版共用正式服务名 `PulseMonitor`，并排体验时只需运行预览。

## 使用

进程页列出全部显卡上最忙的进程和专用显存占用最高的进程。点名称或概况里的读数查看详情。进程显存条按所有进程中的最大值缩放。历史页悬停或触摸一张曲线可同时查看同一时刻的其他指标，缺失读数显示为横线。按 Esc 或点图表外恢复。

- 从顶部主机菜单切换显卡或查看设备信息。点概览里场景左上角的型号查看型号、系统预留、驱动和磁盘。点场景周围的数字查看指标详情。没有 NVIDIA 显卡时显示 CPU、内存和网络。
- 点主图标题切换指标。GPU 利用率默认显示 0–100%，点放大查看局部变化，再点还原。峰值标记取自原始采样。采样间隔大于曲线步长的 2.3 倍时曲线断开，主图和详情突出显示最长的中断区间。
- 鼠标悬停或手指拖动查看采样，抬手后保留读数，点图外取消。键盘聚焦图表后可用方向键逐点查看，Home、End 跳至首尾，Esc 取消。暂停只影响当前浏览器，切换时间范围或继续刷新即可恢复。
- 进程页支持按名称或 PID 搜索，桌面点表头排序，手机用排序菜单。进程统计覆盖全部显卡。点行查看详情。
- 历史页支持 5 分钟、1 小时、6 小时及 24 小时视图，导出 CSV 包含所选范围的曲线点。新装时只显示真实记录。
- 新用户默认深色，已有外观偏好继续生效。显示设置支持浅色、深色、跟随系统和全屏。浏览器支持时，页面响应减少动态效果、减少透明度和增强对比度偏好。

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
| apps/web | React 应用、三维场景、仪表板、进程、历史页、数据轮询和重连 |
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
- `GET /api/health` 查看版本。 `GET /api/snapshot?range=5m&gpu=0` 获取实时快照和聚合历史，range 支持 5m、1h、6h、24h。2.0 新增实时显卡的 `values.free`（驱动报告的可用 GiB）以及每项历史统计的 `peakAt`（首次达到区间峰值的 Unix 毫秒时间）。历史文件格式不变，可读取 1.0.1 的记录。

### 3.1 有机生命验证

本机真实硬件测试、TypeScript、Go 静态检查和单元测试通过。构建后校验了 ZIP 和包内文件的 SHA-256。解压后验证了滚动时的顶栏变化、动态画面与暂停、指标和进程详情、排序搜索与历史联动。触屏布局、浅色外观和减少动态效果在 Chromium 的模拟设备上检查。

### 3.0 融合版基线验证

在本机 RTX 5090 上通过 TypeScript、Go 静态检查、单元测试和硬件读取测试。已校验 ZIP 及包内各文件的 SHA-256，并用解压后的 EXE 复测实时画面、暂停、切换页面和模拟手机视口的沉浸模式。开发版检查覆盖鼠标与键盘旋转、复位、隐藏和唤回控件。高负载和高温使用模拟响应检查，未对设备施加压力。手机检查使用 Chromium 模拟，未在 iPhone 上实测。

浏览器渲染也会使用显卡资源。对比空闲功耗时，可在另一台设备上访问看板，或切到进程页使三维场景停止绘制。

### 2.0 基线验证

2.0 在预览电脑上使用真实硬件采集，通过 TypeScript 检查、Go 静态检查和单元测试。24 小时聚合测试使用 43,200 个采样点，校验原始峰值及其时间。浏览器检查覆盖桌面和模拟手机尺寸、触摸拖动、键盘、外观切换、进程搜索排序、CSV 导出。多显卡、无 NVIDIA 显卡和断线恢复使用浏览器模拟响应验证。此次未在服务主机上执行服务更新或卸载。
