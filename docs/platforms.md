# Pulse 8.1.1 · 跨平台使用与验证记录

每台机器独立运行一个看板，采样和历史保存在本机。先在每台机器上确认本机读数，再按需建立设备关系。单机使用无需中心服务器。

## 选择发布包

下载或复制后先用同名 `.sha256` 文件核对完整性。DMG 的文件名前缀是 `Pulse-8.1.1-`，ZIP 和 tar.gz 的前缀是 `Pulse-8.1.1-organic-`。

| 目标 | 文件名后缀 | 启动和说明 |
| --- | --- | --- |
| Windows x64 | `windows-x64.zip` 或 `windows-x64-enhanced.zip` | 双击 `Pulse.exe`。增强包另带 PawnIO 安装材料，按包内《使用说明》决定是否启用。 |
| macOS（Apple 芯片） | `Apple-Silicon.dmg` 或 `darwin-arm64.tar.gz` | 首选 DMG，拖入「应用程序」。命令行版使用 `./pulse` 或 `Start.command`，见 [macOS 使用说明](macos.md) |
| macOS（Intel 处理器） | `Intel.dmg` 或 `darwin-amd64.tar.gz` | 同上，可用读数取决于机型 |
| Linux x64 | `linux-amd64.tar.gz` | `./pulse -no-open`，见 [Linux 使用说明](linux.md) |
| Linux ARM64 | `linux-arm64.tar.gz` | 同上 |

默认打开 [本机看板](http://127.0.0.1:9610/)。初次使用不需要安装系统服务。Windows 沿用原双服务方案，macOS 和 Linux 提供可选的[用户登录自启](../deploy/unix/USAGE.md)。macOS 安装包未使用 Developer ID 签名或公证，请遵循本机的安全策略。

## 8.1.1 升级与回退

**升级前请核对网络。** 8.1.1 普通启动在没有已保存设置时默认共享到一个私有子网，不弹选择框。允许范围内的访客无需密码。只想在本机查看时，请先按[网络访问](guide.md#网络访问)指定回环地址启动。

已明确配置网段的服务保留原授权上限。macOS 和 Linux 旧版仅带 `-service` 的用户服务通过 `./service.sh install` 升级时，在没有已保存网络设置的情况下继续仅本机访问。需要共享时可在本机网页调整，详见[登录自启](../deploy/unix/USAGE.md)。

8.0 新增的[桌面与移动端入口](guide.md#桌面和手机)、[离线迁移](migration.md)与[发行清单校验](release.md)继续可用。自动检查、安装包暂存和局域网发现默认关闭。硬件配置详情只向本机直连提供。设备事件仍写入 `.pulse-device-events-v1.json`，网页保存的网络设置写入同一数据目录的 `.pulse-network-v1.json`。

1. 记录当前启动方式、监听地址、私网范围和数据目录。备份原程序、完整数据目录及程序旁的 `apps.json`、`devices.json`（如有），包含隐藏文件。保留旧安装包。两个实例不能共用可写的历史目录。关闭应用持久化时，重启会清空内存中的应用运行记录。
2. Windows 已安装服务时，解压标准 ZIP 后以管理员身份运行包内安装脚本，不传网络参数。沿用已安装的硬件采集服务和 PawnIO。macOS 先退出菜单栏应用，再用新镜像中的 Pulse.app 整体替换原应用。Linux 停止旧实例，沿用启动参数和数据目录。无需重新添加设备。
3. 用 `/api/health` 确认 `8.1.1-organic`。核对服务账户和当前生效的访问范围，抽查升级前的旧时间点，确认最新时间戳继续推进，并检查应用规则、设备列表、硬件读数与历史写入。观察期间关注重启、断线重连、资源占用及跨日汇总。
4. 回退时先停止新版并保留一份现有数据。恢复原启动参数，**在旧程序启动前移除 `-network-ui`**。旧版不读取网页保存的网络设置，请直接核对监听地址、允许网段和防火墙。用原版安装包恢复程序，优先沿用当前数据，仅在确认文件异常后才从备份恢复对应文件，避免覆盖升级后的新记录。

## 将设备加入算力中心

1. 在准备共享的主机上直接打开[本机看板](http://127.0.0.1:9610/)，到「显示设置 → 网络访问」核对允许的来源网段。确认系统防火墙允许查看方访问该端口。
2. 在另一台主机的本机浏览器中打开「设备」，添加目标主机的局域网 IPv4 地址和端口。确认设备名称与最近采样时间。要双向查看，请在对方主机重复配置。
3. 应用与历史汇总分别授权，默认关闭。允许访问本机看板的访客也能看到已接入的摘要。看板使用 HTTP，只在可信网络开放。远程访客无法编辑主机的设备列表。

升级前先备份原数据目录、程序旁的应用和设备规则、服务参数。保留原来的 `-data` 路径、端口和允许网段。同一历史目录只由一个实例写入。页面保存的设备列表随历史目录保留。升级前的采样缺少新指标时，回放保留空缺。

## 三端共用什么

- `apps/monitor/main.go` 共用启动参数和看板逻辑，平台入口负责服务、退出、默认路径和浏览器启动。采集器在 `internal/telemetry`，进程和 TCP 监听关联在 `internal/applications`。
- `internal/dashboard` 提供统一的快照、应用、设备和回放接口。`internal/history` 保留已有字段次序，扩展读数追加在后。旧版主机可以继续提供硬件摘要。
- `apps/web/src` 按平台、体系结构、内存类型和实际采集能力组织硬件与进程视图。可用的零值照常显示。缺失数据不填零，权限受限时保留可见条目。首次采样和计数器重置后需要重新积累差值。
- macOS 使用 Mach、系统设备信息和驱动公开的统计项。热压力与温度分别处理。可选的 `sample-power.sh` 单独采样，看板以普通用户读取摘要。Linux 使用 procfs、sysfs、PSI 和可读的 hwmon、RAPL、NVIDIA 驱动工具。容器视图受当前命名空间和挂载影响。

## 开发和复测

使用仓库声明的 Node.js、pnpm 和 Go 版本。在根目录执行 `pnpm install --frozen-lockfile`、`pnpm test`，再按需运行下表中的命令。Windows 完整构建还需要原传感器和资源构建工具。产物和各自的 SHA-256 文件位于 `dist/`。

| 命令 | Windows | macOS | Linux |
| --- | --- | --- | --- |
| `pnpm package` | 标准和增强两个 ZIP | 当前架构的 tar.gz 和 DMG | 当前架构的 tar.gz |
| `pnpm package:dmg` | 指定 Mac 后生成两份 Mac tar.gz 和两份 DMG | 两份 Mac tar.gz 和两份 DMG | 同 Windows |
| `pnpm package:all` | 两个 ZIP、四个 tar.gz，指定 Mac 后再生成两份 DMG | 四个 tar.gz 和两份 DMG | 四个 tar.gz，指定 Mac 后再生成两份 DMG |

### 指定 Mac 构建镜像

Mac 需要 Command Line Tools 和系统自带的磁盘映像工具。在 Mac 上直接运行命令即可。Windows 或 Linux 可指定 SSH 主机别名或 `用户@主机`。先核对主机密钥，确保当前账户能通过 SSH 和 SCP 以非交互方式连接。自定义端口及密钥路径可使用本机 SSH 配置中的别名。不要把密码或密钥写进项目。

例如，在 Windows PowerShell 中将 `mac-builder` 替换为自己的 SSH 主机别名，执行以下命令。

```powershell
$env:PULSE_DMG_HOST = 'mac-builder'
pnpm package:all
```

在 Linux 上可用 `PULSE_DMG_HOST=mac-builder pnpm package:dmg`。没有指定 Mac 时，Windows 和 Linux 的全量命令会提示跳过 DMG，单独请求 DMG 则会报错。已指定主机但连接、编译或校验失败时，命令会返回失败。旧文件可能仍在 `dist/` 中，发布时请核对本次命令成功后输出的 `Ready` 清单。

远程方式只发送新生成的 Mac 命令行包、校验文件、图标和制作镜像所需的源码与说明。Mac 在临时目录中编译启动器并完成临时签名。脚本只读挂载镜像，核对架构、版本、签名、命令行文件和安装入口，卸载后取回成品并复核 SHA-256。不会安装 Pulse 或写入 Mac 桌面。构建结束时清理临时目录。

在 `apps/monitor` 运行 `go vet ./...` 和 `go test -count=1 ./...`。另可将 `PULSE_TEST_PEER` 设为本机测试实例的回环地址和端口，`PULSE_TEST_PLATFORM` 设为对端报告的 `windows`、`darwin` 或 `linux`，执行 `go test -count=1 -run TestLocalPlatformPeer -v ./internal/dashboard` 验证真实设备解码。该测试不写设备配置。

## 7.0.0 基线验证范围（2026-12-16）

升级基线为 `8dcdc43`。基线验证时 Windows 服务运行 6.1.0，测试使用独立端口和临时数据目录。

| 环境 | 已验证 | 尚未验证或当前限制 |
| --- | --- | --- |
| Windows x64 | 本机启动、七页浏览、应用和进程、传感器编码和华硕主板用例。用 6.1 的 27 段历史副本回放，抽查同一时刻的 CPU、内存、GPU 数值一致。 | 未替换正式服务或重装驱动。 |
| Mac mini（M4），macOS 27.2.1，ARM64 | 真机执行采集、应用、历史和看板测试。读到 4 个性能核、6 个能效核、10 核 GPU、24 GiB 统一内存、内存与热压力、磁盘和 Wi-Fi。普通用户能关联本机 Pulse 监听进程。 | 部分监听项受权限限制。未获得温度和风扇转速，未安装常驻采样服务。 |
| Ubuntu x64，WSL 2 | 本地 Linux 进程运行与 Go 测试、24 个逻辑处理器、内存与 PSI、磁盘、网络、RTX 5090、监听应用和重启后回放。 | 未验证裸机 Linux 的温度、风扇和 RAPL。 |
| Docker | 开发构建在非 root、只读、无外部网络的容器中启动并检查历史恢复。 | 未验证宿主机全量监测或 Docker 管理。 |
| Intel Mac 和 Linux ARM64 | 交叉编译、静态检查、归档格式与校验。 | 无对应实机运行记录。 |

Mac 临时管理员采样约一分钟。一次回放中的 CPU 为 0.226 W、GPU 为 0.005 W、ANE 为 0 W。停止采样后实时数据过期，历史仍可回放。各项只表示该采样窗口的部件功耗。

Windows、Linux、macOS 三个 7.0 看板的设备客户端在六个方向上都成功读取对端快照。Windows 和 Linux 使用回环连接，与 Mac 之间使用临时 SSH 端口转发。Mac 的临时设备列表读取了两台 6.1 Windows 服务，Linux 也读取了旧版主机。未对外新增监听端口。用户登录自启脚本仅做静态检查，未安装验证。

在三端正式打包产物上以桌面宽度和 375 像素宽度逐页打开七个页面，未发现页面级横向溢出或脚本异常。复查 Mac 的无线网卡详情和整机沉浸模式，确认统一内存视图不出现塔式机箱控件。六个压缩包的 SHA-256 与包内清单校验均通过。

### DMG 打包验证

在 Windows x64 通过 SSH 调用 Mac mini（M4），分别运行了 `pnpm package:dmg` 和 `pnpm package:all`。后者产出八个包，均通过 SHA-256 校验。两份镜像都在 Mac 上完成了只读挂载检查，覆盖启动器与采集程序的架构、应用版本、临时签名、中文说明、应用程序目录链接及命令行工具清单。未安装菜单栏应用，也未在 Intel Mac 上试运行。

### 三维场景选择与验证

场景由被监测设备决定。浏览器所在机器只负责绘制。Mac 依据完整机型标识匹配机身，参考 Apple 的 [Mac mini](https://support.apple.com/en-us/102852)、[Mac Studio](https://support.apple.com/en-us/102231)、[MacBook Air](https://support.apple.com/en-us/102869) 和 [MacBook Pro](https://support.apple.com/en-us/108052) 机型列表。接口、封装、内部位置和散热布局均为示意，不能据此判断真实接线、端口数量或维修位置。

Linux 在启动时读取可选的 `/sys/class/dmi/id/chassis_type`，按 [SMBIOS 机箱类型](https://github.com/mirror/dmidecode/blob/master/dmidecode.c#L577-L603) 和产品名称选择工作站或服务器。容器和 WSL 优先使用虚拟算力舱。没有机箱信息时使用资源拓扑，多 GPU 可用机架示意逐卡观察。无需额外权限，也不要求服务器具有图形桌面。

| 覆盖范围 | 验证方式 |
| --- | --- |
| Windows | 本机浏览器连接隔离的测试看板，验证显卡、活动图、三维整机、开放架和主板或显卡近看。 |
| Mac mini（M4） | 普通账户从实机回环接口取得采样，在 Windows 上用 Chrome 回放，验证芯片与整机、部件近看、全屏切换、旋转、缩放和复位。未在 macOS 上用 Safari 验收。 |
| 其他 Mac 与 Linux 机型 | 浏览器模拟 Mac Studio、MacBook、Linux 工作站、多卡服务器、容器和未知机型。模型通过交互检查，未核对这些机器的实物布局。 |
| 兼容性 | 模拟 320 和 375 像素宽度、减少动态效果、WebGL 2 不可用。窄屏检查使用浏览器视口，未在触屏实机验证手势。 |

`pnpm test` 包含场景判定、机型匹配、多卡、缺测与零值测试。手动交互回归可在本机运行 `pnpm dev`，确认开发看板使用 5173 端口，再用支持 WebGL 2 的 Playwright CLI 浏览器运行 `playwright-cli open --browser chrome` 和 `playwright-cli run-code --filename=scripts/check-scenes.js`。脚本只为测试标签页替换采样响应，不写入主机配置。
