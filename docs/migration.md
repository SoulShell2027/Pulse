# 离线备份与恢复

**先停止正在写入该目录的 Pulse 看板，再执行备份。** 命令不会停止服务、修改启动参数或调整系统权限。写入尚未结束时，跨文件数据可能不一致。迁移期间请保持源目录、备份和目标目录不变。

备份未加密，可能含设备地址、应用名、运行时间、共享设置及应用规则。请使用仅受信任用户可访问的本地目录，妥善保管整份备份。SHA-256 用于发现文件损坏，不能证明备份来自可信来源。只恢复自己确认过来源的副本。

## 选择目录

- 备份和恢复分别创建一个全新的目录。它们的父目录必须已存在。已有目录即使为空也不会覆盖。
- 新目录应在源目录和运行这份 Pulse 的程序目录之外。使用本地真实路径，避开符号链接、Windows 目录联接和重解析点。待迁移文件不能是硬链接。
- 备份时省略 `-data` 会读取当前用户的默认数据目录。Windows 服务数据通常位于 `%ProgramData%\PulseMonitor\history`，需要明确指定。恢复时必须使用 `-data` 指定新目录。
- 使用与原规则文件放在一起的 Pulse 可执行文件运行备份。独立规则按该可执行文件所在目录查找。

## Windows PowerShell

下面示例使用已安装的 Windows 服务程序和默认服务数据目录。请确认已停止采集、有权读取该目录，且示例中的两个新目录尚不存在。通过管道可等待图形程序退出并查看输出。

```powershell
$Pulse = Join-Path $env:ProgramFiles 'PulseMonitor\Pulse.exe'
$Source = Join-Path $env:ProgramData 'PulseMonitor\history'
$Backup = Join-Path $HOME 'Pulse-backup'
$Restored = Join-Path $HOME 'Pulse-restored'

& $Pulse -data $Source -backup-to $Backup 2>&1 | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'Pulse backup failed' }

& $Pulse -restore-from $Backup -data $Restored 2>&1 | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'Pulse restore failed' }
```

## macOS 和 Linux

在解压后的命令行版目录运行。示例使用当前用户的默认数据目录。自定义数据目录可在第一条命令中增加 `-data "/实际路径/history"`。

```sh
./pulse -backup-to "$HOME/Pulse-backup"
./pulse -restore-from "$HOME/Pulse-backup" -data "$HOME/Pulse-restored"
```

## 核对结果

1. `manifest.json` 记录每个文件的相对路径、字节数和 SHA-256。请保留原格式和整个目录结构。恢复时会校验所有文件，包括需要人工核对的附件。
2. `data/` 包含识别到的小时历史、30 秒 / 5 分钟 / 1 小时分层历史、硬件健康档案、设备列表与动态、已保存的网络设置 `.pulse-network-v1.json`，以及已保存的应用记录和开关。日志、运行程序、驱动、临时文件和其他不相关内容不进入备份。
3. 恢复只向新目录写入 `data/` 内容。原始数据目录及当前服务保持不变。启动恢复副本前，请核对 `.pulse-devices-v1.json` 中的设备地址和共享选择。启用后的看板将按这些设置访问设备。需要使用新数据时明确指定 `-data`，不要让两个实例同时写入同一目录。
4. 若程序旁存在 `apps.json` 或旧版 `devices.json`，备份会把它们保存在 `review/`。恢复不会自动复制、启用或覆盖这些规则。请逐项核对应用端口、访问地址、设备和授权，确认后按需手工放到目标程序旁。已有新版设备列表时无需复制旧版列表。
5. 浏览器内的主题、布局和收藏等本地偏好，以及服务账户、启动参数、端口、防火墙规则和驱动配置，均不在备份中。

**换机时先核对来源网段。** 恢复后会沿用网页保存的网络设置。自动模式会跟随新机器的私有子网，旧备份缺少该设置时，普通启动也默认允许局域网免密访问。在不可信网络上请先[指定回环地址启动](guide.md#网络访问)。回退至旧版本前移除 `-network-ui` 并恢复原启动参数，旧版不会读取此设置。

成功退出码为 0。失败时应先核对路径、可用空间和文件是否发生变化。可处理的失败会尝试撤销本次创建的文件。断电或强制终止后若有残留，请保留原始目录，另选全新目标重试。
