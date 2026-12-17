# Pulse

**在浏览器里看实时负载，回放过去 24 小时的硬件读数。** Pulse 8.1.1 支持 Windows、macOS 和 Linux，每 2 秒采样一次，历史保存在本机。准备跑模型时，可以把多台电脑放在一起，找出哪张显卡还有足够的显存。

**[下载最新版](https://github.com/SoulShell2027/Pulse/releases/latest)** · [▶ 24 秒宣传片](docs/media/pulse.mp4) · [▶ 2 分 30 秒全功能导览](docs/media/tour.mp4) · [章节索引](#全功能导览) · [快速开始](#快速开始) · [设备演示](#设备演示)

[![Pulse 8.1.1 总览。左侧是 GeForce RTX 5090 的显存、温度和功耗，右侧是过去五分钟的 GPU 利用率。点击观看宣传片。](docs/media/overview.webp)](docs/media/pulse.mp4)

**显卡最忙时，功耗有多高？** [宣传片中的 5 分钟曲线](docs/media/history.webp)显示，GPU 利用率在 15:23:55 达到峰值 **32%**，当时的功耗是 **91.8 W**。[从 01:27 看怎么查](docs/media/tour.mp4#t=87)。

## 快速开始

先为一台电脑[选择安装包](docs/platforms.md#选择发布包)，无需安装系统服务。已有旧版，请先阅读[升级与回退](docs/platforms.md#811-升级与回退)，备份历史和配置。

> **首次启动默认向一个私有子网共享看板。** 看板使用明文 HTTP，没有登录密码。允许范围内的设备可以看到主机名、硬件、进程和监听端口。请只在可信网络共享。在公共网络上，请[从启动时就限制为仅本机](docs/guide.md#网络访问)。

| 系统 | 按文件名后缀选包并启动 |
| --- | --- |
| [Windows](docs/windows.md) | 完整解压标准版 `windows-x64.zip`，双击 `Pulse.exe`。 |
| [macOS](docs/macos.md) | Apple 芯片选 `Apple-Silicon.dmg`，Intel 选 `Intel.dmg`。将 Pulse 拖入「应用程序」后打开。应用采用本地临时签名，尚未公证。 |
| [Linux](docs/linux.md) | x64 选 `linux-amd64.tar.gz`，ARM64 选 `linux-arm64.tar.gz`。解压后运行 `./pulse`，无桌面环境可用 `./pulse -no-open`。 |

启动后打开 **[本机看板](http://127.0.0.1:9610/)**。在「总览」点读数查看曲线，按 `Ctrl+K` 或 `⌘K` 搜索指标。

- **跟着影片查峰值**　在「历史」选「5 分钟」，点「对比」，选「GPU 利用率」和「GPU 功耗」。点利用率下的「最高点」，再点「回放此刻」查看[当时的采样和应用](docs/guide.md#对比与回放)。
- **调整共享范围**　在运行 Pulse 的电脑上，直接打开本机看板，进入「显示设置 → [网络访问](docs/guide.md#网络访问)」。像片中那样选择「仅本机」并保存，即可停止共享。下次启动沿用此设置。
- **连接第二台电脑**　确认对方允许本机访问，在本机「设备 → 添加设备」粘贴对方的看板地址，点「验证并添加」。[应用和历史汇总](docs/guide.md#汇总其他主机的应用和历史)需分别授权。

可用[发行清单](docs/release.md)核对安装包。只有源码时，可[启动开发环境](docs/development.md#启动开发环境)或[自行打包](docs/development.md#验证与打包)。

## 全功能导览

[从头播放（2 分 30 秒）](docs/media/tour.mp4)，或点击时间跳到对应操作。视频内含中文字幕和 8 个章节。若预览页不支持跳转，可以下载后用支持章节的播放器打开。

| 时间 | 章节与操作 |
| --- | --- |
| [00:00](docs/media/tour.mp4#t=0) | **总览与沉浸模式**　转动显卡，切换[实机、透视和生命视图](docs/guide.md#总览与沉浸模式)，用快捷键查指标。 |
| [00:21](docs/media/tour.mp4#t=21) | **设备与单卡筛选**　从三台渲染站中[找出单卡可用显存至少为 12 GiB 的设备](docs/guide.md#找一块够用的显卡)，对比负载。 |
| [00:39](docs/media/tour.mp4#t=39) | **硬件与温度**　查看[温度分布](docs/guide.md#硬件与温度)、CPU 线程、GPU 引擎和磁盘健康信息。 |
| [00:57](docs/media/tour.mp4#t=57) | **应用与任务成本**　用端口 `8188` 找到 [ComfyUI](docs/guide.md#找到并打开应用)，再比较两台机器的[任务耗时和估算电费](docs/task-adapters.md)。 |
| [01:15](docs/media/tour.mp4#t=75) | **进程与显存**　GPU 利用率只有 0.1%，谁还占着 8 GiB 显存？按[专用显存排序](docs/guide.md#定位占用资源的进程)，查看进程详情。 |
| [01:27](docs/media/tour.mp4#t=87) | **历史对比与回放**　对齐 GPU 利用率和功耗曲线，找到峰值，[回放当时的采样和应用](docs/guide.md#对比与回放)。 |
| [01:45](docs/media/tour.mp4#t=105) | **洞察与用电**　对比[每周用电](docs/guide.md#日报与用电)和[相近功耗下的温度](docs/guide.md#设备画像)，检查[服务未响应记录](docs/guide.md#今日应用活动)。 |
| [02:09](docs/media/tour.mp4#t=129) | **网络、诊断与多端**　限制[访问范围](docs/guide.md#网络访问)，检查采集状态，了解[桌面仪表和手机看板](#把读数放到手边)。 |

## 设备演示

点击画面播放，每段 12 秒。进入[沉浸模式](docs/guide.md#总览与沉浸模式)，用「实机」看外观，用「透视」看内部，用「生命」观察负载变化带来的光流。

| Windows · GeForce RTX 5090 | Windows · RTX PRO 6000 |
| :---: | :---: |
| [![旋转 RTX 5090，查看显存占用、GPU 温度与功耗](docs/media/geforce.webp)](docs/media/geforce.mp4) | [![透视白色工作站机箱，近看 RTX PRO 6000](docs/media/workstation.webp)](docs/media/workstation.mp4) |
| [▶ 显卡与整机](docs/media/geforce.mp4) | [▶ 透视工作站](docs/media/workstation.mp4) |
| **macOS · Mac mini（M4）** | **Linux · WSL 2** |
| [![从 Mac mini 机身切到 M4 芯片，查看 GPU 与统一内存](docs/media/mac-mini.webp)](docs/media/mac-mini.mp4) | [![WSL 2 虚拟算力舱，分层显示计算、GPU、内存和 I/O](docs/media/wsl.webp)](docs/media/wsl.mp4) |
| [▶ 机身与芯片](docs/media/mac-mini.mp4) | [▶ 虚拟算力舱](docs/media/wsl.mp4) |

六段视频均以 **2560 × 1440（2K），30 fps** 输出。画面取自 Windows 浏览器中的 Pulse 8.1.1，使用脱敏实测快照和示例数据。机箱、接口和芯片布局为三维示意。宣传片和导览配有音乐，四段设备演示为静音。

## 把读数放到手边

- **Windows**　看板启动后，双击同一目录下的 [PulseTray.exe](docs/windows-tray.md)。关掉小窗后仍会继续采集。
- **macOS**　从[菜单栏](docs/macos.md#菜单栏与悬浮仪表)选择显示 CPU、GPU、内存或功耗，也可以打开悬浮仪表。
- **Linux**　在解压目录运行 `./pulse-meter.py`，使用[桌面或终端仪表](docs/linux.md#桌面与终端仪表)。
- **手机**　在允许的局域网内用浏览器打开看板。通过可信 HTTPS 访问时，可在「显示设置」查看[安装引导](docs/guide.md#桌面和手机)。

## 更多帮助

服务没响应时，在[今日应用活动](docs/guide.md#今日应用活动)查看重启和异常记录，再看[设备动态](docs/guide.md#调整设备布局与查看动态)区分看板离线和采样停滞。连接或采样异常时，打开「显示设置 → 连接与诊断」。换机前请阅读[备份和恢复](docs/migration.md)。

[使用指南](docs/guide.md) · [温度与功耗](docs/guide.md#硬件与温度) · [应用与服务](docs/guide.md#找到并打开应用) · [连接其他设备](docs/guide.md#连接其他设备) · [平台支持范围](docs/platforms.md) · [开发与 API](docs/development.md) · [设计规范](DESIGN.md) · [测试与联测](docs/ci.md)
