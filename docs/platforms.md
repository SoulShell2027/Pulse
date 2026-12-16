# Pulse 7.0.0 · 跨平台使用与验证记录

每台机器独立运行一个看板，采样和历史保存在本机。先在每台机器上确认本机读数，再按需建立设备关系。单机使用无需中心服务器。

## 选择发布包

所有包均以 `Pulse-7.0.0-organic-` 开头。下载或复制后先用同名 `.sha256` 文件核对压缩包，解压后按包内说明启动。

| 目标 | 文件名后缀 | 启动和说明 |
| --- | --- | --- |
| Windows x64 | `windows-x64.zip` 或 `windows-x64-enhanced.zip` | 双击 `Pulse.exe`。增强包另带 PawnIO 安装材料，按包内《使用说明》决定是否启用。 |
| Apple 芯片 Mac | `darwin-arm64.tar.gz` | `./pulse` 或 `Start.command`，见 [Mac 使用说明](macos.md) |
| Intel Mac | `darwin-amd64.tar.gz` | 同上，可用读数取决于机型 |
| Linux x86-64 | `linux-amd64.tar.gz` | `./pulse -no-open`，见 [Linux 使用说明](linux.md) |
| Linux ARM64 | `linux-arm64.tar.gz` | 同上 |

默认打开 [本机看板](http://127.0.0.1:9610/)。初次使用不需要安装系统服务。Windows 沿用原双服务方案，macOS 和 Linux 提供可选的[用户登录自启](../deploy/unix/USAGE.md)。Mac 包未使用 Developer ID 签名或公证，请遵循本机的安全策略。

## 将设备加入算力中心

1. 在准备共享的主机上启用局域网访问，设置允许的私有网段。Windows 用包内服务脚本，macOS 和 Linux 可在启动时指定 `-listen 0.0.0.0:9610 -allow 192.168.0.0/24`。按实际环境替换示例网段。
2. 在另一台主机的本机浏览器中打开「设备」，添加目标主机的局域网 IPv4 地址和端口。确认设备名称与最近采样时间。要双向查看，请在对方主机重复配置。
3. 应用与历史汇总分别授权，默认关闭。允许访问本机看板的访客也能看到已接入的摘要。看板使用 HTTP，只在可信网络开放。远程访客无法编辑主机的设备列表。

升级前先备份原数据目录、程序旁的应用和设备规则、服务参数。保留原来的 `-data` 路径、端口和允许网段。同一历史目录只由一个实例写入。页面保存的设备列表随历史目录保留。升级前的采样缺少新指标时，回放保留空缺。

## 三端共用什么

- `apps/monitor/main.go` 共用启动参数和看板逻辑，平台入口负责服务、退出、默认路径和浏览器启动。采集器在 `internal/telemetry`，进程和 TCP 监听关联在 `internal/applications`。
- `internal/dashboard` 提供统一的快照、应用、设备和回放接口。`internal/history` 保留已有字段次序，扩展读数追加在后。旧版主机可以继续提供硬件摘要。
- `apps/web/src` 按平台、体系结构、内存类型和实际采集能力组织硬件与进程视图。可用的零值照常显示。缺失数据不填零，权限受限时保留可见条目。首次采样和计数器重置后需要重新积累差值。
- macOS 使用 Mach、系统设备信息和驱动公开的统计项。热压力与温度分别处理。可选的 `sample-power.sh` 单独采样，看板以普通用户读取摘要。Linux 使用 procfs、sysfs、PSI 和可读的 hwmon、RAPL、NVIDIA 驱动工具。容器视图受当前命名空间和挂载影响。

## 开发和复测

使用仓库声明的 Node、pnpm 和 Go 版本。在根目录执行 `pnpm install --frozen-lockfile`、`pnpm test`、`pnpm package`。Windows 还需要原传感器和资源构建工具。在 Windows 执行 `pnpm package:all` 生成全部六个包，在 macOS 或 Linux 执行该命令生成四个 Unix 包。产物位于 `dist/`。

在 `apps/monitor` 运行 `go vet ./...` 和 `go test -count=1 ./...`。另可将 `PULSE_TEST_PEER` 设为本机测试实例的回环地址和端口，`PULSE_TEST_PLATFORM` 设为对端报告的 `windows`、`darwin` 或 `linux`，执行 `go test -count=1 -run TestLocalPlatformPeer -v ./internal/dashboard` 验证真实设备解码。该测试不写设备配置。

## 2026-12-16 验证范围

升级基线为 `8dcdc43`。正式 Windows 服务保持 6.1.0，本轮使用独立端口和临时数据目录。

| 环境 | 已验证 | 尚未验证或当前限制 |
| --- | --- | --- |
| Windows x64 | 本机启动、七页浏览、应用和进程、传感器编码和华硕主板用例。用 6.1 的 27 段历史副本回放，抽查同一时刻的 CPU、内存、GPU 数值一致。 | 未替换正式服务或重装驱动。 |
| Mac mini M4，macOS 27.2.1，ARM64 | 真机执行采集、应用、历史和看板测试。读到 4 个性能核、6 个能效核、10 核 GPU、24 GiB 统一内存、内存与热压力、磁盘和 Wi-Fi。普通用户能关联本机 Pulse 监听进程。 | 部分监听项受权限限制。未获得温度和风扇转速，未安装常驻采样服务。 |
| Ubuntu x86-64，WSL2 | 本地 Linux 进程运行与 Go 测试、24 个逻辑处理器、内存与 PSI、磁盘、网络、RTX 5090、监听应用和重启后回放。 | 未验证裸机 Linux 的温度、风扇和 RAPL。 |
| Docker | 开发构建在非 root、只读、无外部网络的容器中启动并检查历史恢复。 | 未验证宿主机全量监测或 Docker 管理。 |
| Intel Mac 和 Linux ARM64 | 交叉编译、静态检查、归档格式与校验。 | 无对应实机运行记录。 |

Mac 临时管理员采样约一分钟。一次回放中的 CPU 为 0.226 W、GPU 为 0.005 W、ANE 为 0 W。停止采样后实时数据过期，历史仍可回放。各项只表示该采样窗口的部件功耗。

Windows、Linux、macOS 三个 7.0 看板的设备客户端在六个方向上都成功读取对端快照。Windows 和 Linux 使用回环连接，与 Mac 之间使用临时 SSH 端口转发。Mac 的临时设备列表读取了两台 6.1 Windows 服务，Linux 也读取了旧版主机。未对外新增监听端口。用户登录自启脚本仅做静态检查，未安装验证。

在三端正式打包产物上以桌面宽度和 375 像素宽度逐页打开七个页面，未发现页面级横向溢出或脚本异常。复查 Mac 的无线网卡详情和整机沉浸模式，确认统一内存视图不出现塔式机箱控件。六个压缩包的 SHA-256 与包内清单校验均通过。
