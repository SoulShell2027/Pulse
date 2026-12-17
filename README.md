# Pulse

**在浏览器里查看电脑的实时负载。** Pulse 支持 Windows、macOS 和 Linux。你可以查看一块显卡的温度和功耗，也可以把多台机器放在一起，找出哪台还有足够的显存。

[▶ 看 24 秒介绍片](docs/media/pulse.mp4)　·　[快速开始](#快速开始)　·　[设备演示](#设备演示)

[![Pulse 总览。左边是 RTX 5090 和实时读数，右边是过去五分钟的 GPU 利用率曲线。点击观看介绍片。](docs/media/overview.webp)](docs/media/pulse.mp4)

## 快速开始

当前版本 **8.1.0**。第一次使用，先在一台电脑上启动即可。已有旧版，请先看[如何保留历史与配置](docs/platforms.md#810-升级与回退)。

> **首次启动默认共享到一个私有网段，无登录密码。** 允许范围内的设备能看到主机名、硬件、进程和监听端口。请只在可信网络启动。在公共网络上，可[从启动时就限制为仅本机](docs/guide.md#网络访问)。

| 系统 | 选择安装包并启动 |
| --- | --- |
| [Windows](docs/windows.md) | 完整解压标准版 `windows-x64.zip`，双击 `Pulse.exe`。 |
| [macOS](docs/macos.md) | Apple 芯片选 `Apple-Silicon.dmg`，Intel 处理器选 `Intel.dmg`。将 Pulse 拖进「应用程序」后打开。 |
| [Linux](docs/linux.md) | x64 选 `linux-amd64.tar.gz`，ARM64 选 `linux-arm64.tar.gz`。解压后在终端运行 `./pulse`。 |

启动后打开 **[本机看板](http://127.0.0.1:9610/)**。在「总览」点一个数字查看曲线，或进入[沉浸模式](docs/guide.md#总览与沉浸模式)，在实机、透视和生命三种模式间切换。找不到指标时，按 `Ctrl+K` 或 `⌘K` 搜索。

上表列出文件名后缀。macOS 安装包采用本地临时签名，尚未公证。只有源码时，可[启动开发环境](docs/development.md#启动开发环境)或[自行打包](docs/development.md#验证与打包)。

## 把读数放到手边

- **Windows** 看板启动后，双击同一目录下的 [PulseTray.exe](docs/windows-tray.md) 打开小窗。关掉仪表不会停止采集。
- **macOS** 点菜单栏图标，可选择显示 CPU、GPU、内存或功耗，也可以打开悬浮仪表。
- **Linux** 在解压目录运行 `./pulse-meter.py`，有图形桌面时可用小窗，服务器支持终端读数。
- **手机** 在可信 HTTPS 看板的「显示设置」里选择安装。普通局域网 HTTP 可直接用浏览器查看。

连接或采样异常时，打开「显示设置 → 连接与诊断」。换机前请阅读[备份和恢复](docs/migration.md)。发行包的来源与完整性可通过[发行清单](docs/release.md)检查。

## 设备演示

点击画面观看 12 秒演示。四段影片都在 Windows 浏览器里用各设备的实测快照录制，分辨率为 2560 × 1440。机箱、接口和芯片布局为三维示意。

| Windows · GeForce RTX 5090 | Windows · RTX PRO 6000 |
| :---: | :---: |
| [![显卡利用率、显存与功耗](docs/media/geforce.webp)](docs/media/geforce.mp4) | [![从白色侧透机箱近看显卡](docs/media/workstation.webp)](docs/media/workstation.mp4) |
| [▶ 显卡与整机](docs/media/geforce.mp4) | [▶ 工作站内部](docs/media/workstation.mp4) |
| **macOS · Mac mini（M4）** | **Linux · WSL 2** |
| [![M4 性能核、能效核、GPU 与统一内存](docs/media/mac-mini.webp)](docs/media/mac-mini.mp4) | [![WSL 里的计算、显卡、内存和 I/O 分层视图](docs/media/wsl.webp)](docs/media/wsl.mp4) |
| [▶ 机身与芯片](docs/media/mac-mini.mp4) | [▶ 虚拟算力舱](docs/media/wsl.mp4) |

## 用 Pulse 找答案

- **设备比以前热了吗？** 在[设备画像](docs/guide.md#设备画像)比较相近功耗下的温度、低载功耗和风扇变化。点「运行线索」回看当时的采样。
- **刚才的任务花了多少钱？** 在本机「应用 → 任务与成本」查看[有执行证据的时段](docs/task-adapters.md)，导入另一台机器的摘要比较。
- **今天哪些服务最忙？** 在[今日应用活动](docs/guide.md#今日应用活动)查看实测活跃时间、重启和未响应记录。
- **哪台机器还能跑下一个模型？** 在[设备](docs/guide.md#找一块够用的显卡)输入所需显存，按单卡余量筛选，点候选数比较温度和负载。
- **哪台设备刚掉线？** 在[设备动态](docs/guide.md#调整设备布局与查看动态)查看连接记录，区分看板离线与采样停滞。
- **显卡很闲，显存为什么还满着？** 在[进程](docs/guide.md#定位占用资源的进程)按显存排序，查看哪些程序仍占用显存。
- **昨天的任务什么时候变慢了？** 在[历史](docs/guide.md#对比与回放)对齐两条曲线，回放近 24 小时的原始采样，核对当时运行的应用。
- **这次任务用了多少电？** 在[洞察](docs/guide.md#日报与用电)开始任务计量，结束后查看显卡耗电估算和有效采样时长。

每台电脑在本地保存历史。准备[连接其他设备](docs/guide.md#连接其他设备)时，先在被查看的电脑上直接打开[本机看板](http://127.0.0.1:9610/)，到「显示设置 → [网络访问](docs/guide.md#网络访问)」核对范围。切换为「仅本机」会立即停止共享。

[使用指南](docs/guide.md)　·　[温度与功耗](docs/guide.md#硬件与温度)　·　[应用与服务](docs/guide.md#找到并打开应用)　·　[平台支持范围](docs/platforms.md)　·　[开发与 API](docs/development.md)　·　[设计规范](DESIGN.md)　·　[测试与联测](docs/ci.md)
