# 开发 Pulse

[返回首页](../README.md) · [设计规范](../DESIGN.md) · [测试和持续集成](ci.md) · [打包矩阵](platforms.md#开发和复测)

## 启动开发环境

推荐 Node.js 24、pnpm 11.2.2 和 Go 1.26。版本约束见 [package.json](../package.json) 与 [go.mod](../apps/monitor/go.mod)。

- Windows 开发需要 .NET SDK 8、Windows PowerShell 和 NuGet 锁定的依赖。可用 `PULSE_DOTNET` 指定 SDK 可执行文件，也可放在 `output/dotnet/dotnet.exe` 或加入 PATH。重建图标资源需要 Windows SDK 与 Visual C++ 工具，缺失时复用仓库中的资源对象。
- macOS 构建 DMG 需要 Command Line Tools 和系统磁盘映像工具。Linux 归档需要 tar 和 gzip。

在仓库根目录执行以下两条命令。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 [开发看板](http://127.0.0.1:5173/)。Vite 将 `/api` 转给本机 `9611` 上的 Go 服务，开发历史单独存入 `output/dev-history`。前端支持热更新。修改 Go 后按 `Ctrl+C` 停止，再运行 `pnpm dev`。

测试[网络访问](guide.md#网络访问)请使用独立数据目录，直连 Go 看板的实际端口。开发服务显式指定 `-listen`，Vite 代理也不满足网络设置的直连条件。普通启动默认共享到一个私有子网，隔离测试应显式绑定 `127.0.0.1`。运行 `node --test scripts/network-install.test.mjs` 可模拟服务升级，无需启停本机服务。

## 验证与打包

### 更新标志

在 [图标生成器](../scripts/icon.mjs) 修改波形或球面后运行 `pnpm icons`，再用 `pnpm icons:check` 验证网页、主屏、离线页和使用说明。图标地址包含内容摘要，沿用原来的应用 ID。浏览器和系统更新已安装快捷方式的时间可能不同。图标渲染库仅在开发和构建时使用。

Windows 打包时同步生成 ICO 和程序资源。修改图标后，要在有 Windows SDK 和 Visual C++ 工具的机器上更新并提交 `apps/monitor/resource_windows_amd64.syso`。缺少工具时只有图标匹配才会复用。macOS 打包生成 ICNS 和两份菜单栏模板。具体用途见[标志规范](../DESIGN.md#品牌标志)。

### 检查布局与程序包

检查洞察布局时，打开 `/#insights`，从 320 到 2560 像素调整窗口。覆盖 Windows 独显、Linux 三张诊断卡、统一内存无功耗、无 GPU 和运行日报请求失败。每组内每行应从内容区左侧排至右侧，卡片和页面都不应横向溢出。展开和收起 14 天热力图时，检查同排趋势图的高度能随之变化并恢复。

| 目标 | 命令 | 产出或检查内容 |
| --- | --- | --- |
| 日常测试 | `pnpm test` | TypeScript、前端逻辑和归档测试、Go 静态检查与单元测试，Windows 还会构建采集器并测试管道 |
| 构建本机程序 | `pnpm build` | Windows 的 `dist/Pulse.exe` 与 `sensors`，macOS / Linux 的 `dist/pulse` |
| 运行已构建的程序 | `pnpm start` | 使用默认看板端口 9610，先确认没有实例占用 |
| 本机打包 | `pnpm package` | Windows 双 ZIP，macOS 当前架构的 tar.gz 与 DMG，Linux 当前架构的 tar.gz |
| 只打 Windows 标准包 | `pnpm package:standard` | 不打包 PawnIO 安装器 |
| 制作两个 macOS 镜像 | `pnpm package:dmg` | Apple 芯片版和 Intel 版，各含一份 tar.gz 和 DMG |
| 生成跨平台包 | `pnpm package:all` | 产物由[构建平台和 Mac 连接配置](platforms.md#开发和复测)决定 |
| 测试打包后的程序 | `pnpm ci:platform` | 检查本机包、解压并在临时目录启动，验证网页、接口与回放 |
| 从 Windows 手动联测 | `pnpm ci:all` | 用同一份已提交源码在 Windows、WSL 和 Mac 分别构建。加 `--staged` 检查暂存区 |

跨机器打包用 `PULSE_DMG_HOST`，源码联测用 `PULSE_CI_MAC_HOST`。两者相互独立。配置方法见[构建 Mac 镜像](platforms.md#指定-mac-构建镜像)与[本地联测](ci.md#从-windows-手动联测)。

Windows 的真实硬件读取测试需显式设置环境变量 `PULSE_HARDWARE_TEST=1` 后运行 `pnpm test`。增强包首次构建会获取官方 PawnIO 安装器并缓存至 `output/lhm/PawnIO_setup.exe`，每次打包校验 SHA-256 和签名。

### 发布前核对

1. 同步更新根目录、`apps/web` 和 `packages/ui` 的 `package.json` 及说明文件。[版本规则](../scripts/release.mjs)接受正式版和候选版。当前版本为 `8.1.1`，完整看板版本为 `8.1.1-organic`。
2. 停止从同一输出目录启动的预览，再构建。核对 `Ready` 清单、同名 `.sha256` 与包内说明。旧文件可能仍在 `dist/`。
3. [检查当前验证范围](platforms.md)。编译通过、实机启动、硬件读取和浏览器交互要分别记录。[旧版验证摘要](legacy-validation.md)仅作历史参考。

## 生成离线预览

想在没有采集程序的设备上演示三维场景时，可把一帧快照打包为单文件。先安装依赖并启动本机看板。在仓库根目录用 PowerShell 7 运行以下命令。

```powershell
curl.exe --noproxy "*" -fsS "http://127.0.0.1:9610/api/snapshot?range=5m&gpu=0" | node apps/web/preview.mjs
```

在 macOS 或 Linux 上将 `curl.exe` 换为 `curl`。若使用 `pnpm dev`，将端口改为 `9611`。

用浏览器打开 `dist/Pulse-8.1.1-preview.html`。可切换场景、旋转和观察部件。预览只含采样快照和短趋势，不继续采集。导出脚本省略主机名、IP、进程和设备列表，保留平台、部分机型标识、部件型号与读数。分享前请核对画面内容。文件不会进入安装包。

## 在哪里改代码

| 模块 | 主要职责 |
| --- | --- |
| [apps/web](../apps/web) | React 看板、三维场景、页面交互、轮询与重连 |
| [packages/ui](../packages/ui) | 图表、分段选择器、弹窗、菜单与进度条 |
| [apps/monitor](../apps/monitor) | Go 入口、各平台启动与退出、嵌入静态网页 |
| [telemetry](../apps/monitor/internal/telemetry) | 各平台硬件、进程与系统读数 |
| [applications](../apps/monitor/internal/applications) | TCP 监听、地址范围、进程归属与资源采集 |
| [history](../apps/monitor/internal/history) | 落盘、恢复、分层汇总、回放与能耗 |
| [dashboard](../apps/monitor/internal/dashboard) | HTTP 访问限制、指标查询、应用记录和设备管理 |
| [apps/sensors](../apps/sensors) | Windows C# 采集器、增强预览、独立服务和依赖锁定 |
| [deploy](../deploy) · [scripts](../scripts) | 安装入口、随包说明、构建、打包、测试与联测 |

## 看板 API 速查

以下路径相对于看板地址。时间戳均为 Unix 毫秒。请在同一来源调用看板接口，管理操作仅允许本机回环直连。

### 实时、历史与用电

| 请求 | 返回内容 |
| --- | --- |
| `GET /api/network` | 仅本机 `127.0.0.1` 或 `localhost` 按实际端口直连。返回当前生效范围、推荐子网、启动限制及 `revision` |
| `PUT /api/network` | 同源直连，要求 `X-Pulse-Network: 1` 和 JSON 字段 `mode`、`cidr`、`revision`。模式为 `local`、`lan` 或 `custom`。仅本机和自动跟随时 `cidr` 传空字符串。配置冲突时重新获取状态 |
| `GET /api/updates` | 本机同源直连的已缓存更新状态。不会触发联网，不接受 URL、路径和查询参数 |
| `GET /api/health` | 应用标识和版本。首帧尚未生成时可能返回 503 |
| `GET /api/snapshot?range=5m&gpu=0` | 实时快照与所选时段的历史。范围支持 `5m`、`1h`、`6h`、`24h`、`7d`、`30d`、`1y` |
| `GET /api/review?gpu=0` | 按被监测主机当地日期统计的 14 天日报和同期对比 |
| `GET /api/diagnostics?gpu=0` | 设备画像。返回两周对比时段、profiles、parts 与近 24 小时可回放的 events。无可比数据时省略基线 |
| `GET /api/tasks` | 仅本机同源直连，当前匹配进程、任务证据和最近时段，见[任务说明](task-adapters.md)。不接受查询参数，不随设备汇总转发 |
| `GET /api/apps/today` | 主机当地今日的应用实测时间、检查、重启和异常。observedSec 为 0 表示覆盖不足。issues 最多 50 组，truncated 标记截断 |
| `GET /api/replay?gpu=0&t=时间戳` | 近 24 小时原始硬件采样和相邻时间，缺测时无 `sample` |
| `GET /api/energy?gpu=0&from=起始时间戳&to=结束时间戳` | 正区间且最多 24 小时。返回有效秒数 `energySec`，没有有效区间时省略 `energyWh` |

`history.sourceStep` 是原始采样或摘要间隔，`history.step` 是曲线点间隔，两者单位均为毫秒。`peakAt` 为首次达到区间峰值的时间。`values.free` 表示驱动报告的可用显存，单位为 GiB。限频标记在原始快照中为 0 或 1，曲线和 CSV 转换为百分比。

### 设备和汇总

- `GET /api/devices` 返回设备摘要、管理权限 `canManage` 与列表版本 `revision`。摘要缓存约 4 秒。可管理且已设置允许网段时，响应包含 `prefix`。
- `GET /api/devices/events` 与 `GET /api/devices/discovery` 仅本机直连可读，不接受查询参数。前者按时间倒序返回设备动态，后者返回发现状态与未添加候选。通告不会触发 HTTP 请求，只有用户保存才会验证新设备。
- `PUT /api/devices` 请求体包含最新 `revision` 和完整的 `devices` 数组。每项包含 `address`（私有 IPv4 与端口，以冒号分隔），可选 `alias`、`group`、`apps`、`history`。遇到 HTTP 409 时，重新读取列表并核对修改。上述两个接口均不接受查询参数。
- `GET /api/fleet/apps` 与 `GET /api/fleet/history` 限本机直连。查询参数需包含已授权目标的 `address` 和当前列表的 `revision`。历史接口另需 `range`（`1h`、`24h`、`7d` 或 `30d`）和 `gpu`（0–31）。

### 应用

- `GET /api/apps` 返回监听、地址、进程树、近期停止监听的绑定和 `storage` 状态。
- `GET /api/apps/history?id=绑定标识` 查询运行记录，标识来自 `listeners[].runtime.id` 或 `stopped[].id`。
- `GET /api/apps/at?t=时间戳` 返回对应的 30 秒分组中的绑定和峰值。
- `GET /api/apps/check` 限本机直连。用 `X-Pulse-Binding` 和 `X-Pulse-Web` 指定已有绑定和协议。服务核对进程归属并向对应回环地址发一次 HEAD 请求，不跟随跳转，不接受自定义网址。
- `PUT /api/apps/storage` 使用 `{"enabled":true}` 开启本机保存。设为 `false` 将关闭并清除已存储的应用记录。

两个 PUT 接口都需要与本机看板匹配的 `Origin` 和 `Content-Type: application/json`。设备列表另需 `X-Pulse-Devices: 1`，应用记录开关另需 `X-Pulse-Storage: 1`。
