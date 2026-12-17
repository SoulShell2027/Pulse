# 在 Windows 上运行 Pulse

[返回首页](../README.md) · [使用指南](guide.md) · [macOS](macos.md) · [Linux](linux.md)

适用于 Windows 10 / 11 x64。运行发布包无需安装 Go、Node.js 或 CUDA Toolkit。查看 NVIDIA 指标需要可用的显卡驱动。内置硬件采集需要 .NET Framework 4.7.2 或更新的 4.x 版本。

## 第一次使用

> **普通启动默认共享到一个私有子网，无登录密码。** 只在可信网络启动。若要从一开始就限制为本机，在解压目录打开 PowerShell，运行 `.\Pulse.exe -listen 127.0.0.1:9610`。

1. 选择文件名以 `windows-x64.zip` 结尾的标准包。需要安装独立整机采集服务时选 `windows-x64-enhanced.zip`。
2. 核对同名 `.sha256` 后完整解压，保留 `sensors` 目录。双击 `Pulse.exe`，在浏览器查看[本机看板](http://127.0.0.1:9610/)。
3. 等几次采样，在「总览」看负载，到「硬件 → 温度与散热」核对可用读数。关闭浏览器后采集仍继续，用同目录的 `Stop-Preview.cmd` 停止预览。

在 ZIP 所在目录打开 PowerShell，可用以下命令核对标准包。使用增强包时修改文件名。

```powershell
$file = 'Pulse-8.1.1-organic-windows-x64.zip'
$expected = ((Get-Content -LiteralPath "$file.sha256" -Raw).Trim() -split '\s+')[0]
if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $expected) {
    throw 'SHA-256 mismatch'
}
```

Pulse 主程序未签名。请核实安装包与校验文件的来源，遵守组织的脚本执行策略。解压目录中的 [使用说明.html](../deploy/使用说明.html) 可离线查看和打印。

## 选择启动方式

| 我要做什么 | 在解压目录运行 | 影响 |
| --- | --- | --- |
| 直接预览 | `Pulse.exe` | 默认允许局域网访问，不装服务或驱动 |
| 本机临时读取更多传感器 | `Start-Enhanced.cmd` | 仅本机访问。需提前装好 PawnIO，按提示授权本次采集 |
| 开机自动采集并共享到局域网 | `Install.cmd` | 首次安装看板服务，需管理员确认 |
| 开机后持续采集主板、温度、风扇等 | 增强包中的 `Install-Enhanced.cmd` | 需管理员确认。添加独立采集服务，仅在缺失时安装 PawnIO |

切换模式前先停止占用同一端口的预览。便携预览和系统服务默认使用不同的数据目录。如果要延续预览历史，请先阅读[数据与迁移](#数据与迁移)。

### 切换网络访问

在这台电脑上直接打开 [127.0.0.1](http://127.0.0.1:9610/) 或 [localhost](http://localhost:9610/)，进入「显示设置 → 网络访问」。可以切换为「仅本机」、自动跟随或固定某个推荐子网，也可指定 RFC 1918 私有来源网段（`/16` 至 `/32`）。保存立即生效，下次沿用。普通预览首次自动选择一个子网，最多 `/24`，优先默认路由。没有合适网段时仅本机可用。

手动指定 `-listen`、`-allow`、启用 `-discover` 或使用增强预览时，由启动参数控制。详见[网络访问](guide.md#网络访问)。

### 安装局域网服务

> 看板通过明文 HTTP 提供访问，无登录密码。允许网段内的人能看到硬件、主机名、进程名、PID 和监听端口等信息。只在可信局域网启用，勿映射到公网。[访问与隐私](guide.md#访问与隐私)

首次安装服务时，脚本从活动物理网卡中选取一个私有子网，范围最多 `/24`。指定了 `-allow` 时，标准服务通过 `-network-ui` 允许页面在该上限内调整范围。安装完成后，在可信设备上打开该电脑的 IPv4 地址和端口，例如 `http://192.168.1.20:9610/`，请替换为实际地址。

没有合适的私网时也能安装。此时脚本不创建防火墙规则，自动模式下暂时只允许本机访问。以后接入合适的私网时，Pulse 会自动跟随。若要从其他设备查看，还需确认系统防火墙允许相应的来源和端口。

需要指定端口或允许网段时，在解压目录打开管理员 PowerShell。将下面的示例网段改成实际允许的私网范围。首次从增强包启用独立采集时，在第一行末尾加 `-CpuService`。

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\Pulse-Service.ps1 -Action Install -Port 9610 -LanCIDR 192.168.1.0/24
Get-Service -Name PulseMonitor
Invoke-RestMethod -Uri http://127.0.0.1:9610/api/health
```

Windows 防火墙启用时，安装脚本默认仅为专用和域网络添加指定程序、端口和来源网段的规则。自行管理规则时可传 `-NoFirewallRule`。看板仍会独立校验连接来源。

## 温度或功耗没有读数

先看「硬件 → 温度与散热」的来源和扩展传感器。显卡利用率、CPU 封装功耗、主板温度可能分别来自不同的采集通道。

- **核对解压目录。** 普通预览使用内置的 [LibreHardwareMonitorLib 0.9.6](https://www.nuget.org/packages/LibreHardwareMonitorLib/0.9.6)，无需另开硬件监测窗口。缺少 `sensors` 或文件校验失败会停用内置读取。依赖许可和源码地址见包内 `sensors/THIRD-PARTY-NOTICES.txt`。
- **核对权限。** 部分 CPU、主板和散热传感器需要 [PawnIO 驱动](https://pawnio.eu/) 和高权限采集。标准包不含驱动。增强包的 `drivers/PawnIO_setup.exe` 为 [PawnIO 2.2.0 官方安装器](https://github.com/namazso/PawnIO.Setup/releases/tag/2.2.0)。增强安装会校验安装器签名和 SHA-256。若提示重启，请重启 Windows 后重新运行增强安装。
- **核对硬件支持。** 接线、控制器和驱动决定可用通道。历史仅记录支持的汇总指标。缺测、陈旧或无效的传感器值会被过滤，旧时间段不会补出新增指标。

<details>
<summary>增强采集的权限边界和数据来源</summary>

- 本机增强预览相当于运行 `Pulse.exe -sensor-admin`。仅在交互式、监听 `127.0.0.1` 且未指定网段时生效。每次启动最多请求一次授权，授权对象是 `Pulse.Sensors.exe`。拒绝或采集进程重启后采用普通权限。用 `-sensors=false` 可主动关闭额外采集。
- 看板 `PulseMonitor` 以 LocalService 运行。独立采集服务保留原名 `PulseCpuSensors`，以 LocalSystem 只读访问本机传感器，不监听网络。短期快照保存在本机内存中，限系统账户和已注册的看板服务读取。网页没有安装驱动、提权或调节风扇与水泵的入口。
- 支持的设备可报告 CPU、主板、显卡、内存、存储温度，以及风扇、水泵和冷却液流量。已有的 Libre Hardware Monitor WMI 数据可补充缺失的 CPU 读数。显卡型号唯一匹配且 NVML 未报告显存结温时，可用额外传感器补充。
- NVML 从系统目录加载。新版显存接口单列系统预留量，旧驱动回退到原接口。Windows PDH 读取跨显卡的进程显存和引擎占用，共享资源可能重复计数。逻辑处理器频率可能只反映标称值，CPU 性能利用率可能超过 100%。

</details>

### 核对主板温度

在[硬件页](http://127.0.0.1:9610/#hardware)查看主板型号、BIOS 版本和监控芯片。以下组合有专用通道规则。

| 华硕主板 | 监控芯片 |
| --- | --- |
| PRIME Z890-P WIFI | Nuvoton NCT6701D |
| ROG STRIX Z790-A GAMING WIFI S | Nuvoton NCT6798D |

「原始传感器」保留通道原名、读数与判断依据。「已确认」表示来源明确，「推测」表示仍需核实。「未识别」和「疑似无效」归入「待核」，仅在原始视图显示。

`AUXTIN` 是辅助输入，未接探头时可能大幅跳变。请对照 BIOS 中有名称的测点和实际接线，避免仅按编号推断部件。同样，风扇编号不能单独判断接口连接的是风扇还是水泵。CPU 封装和核心温度独立显示。

## 数据与迁移

| 要保留的内容 | 默认位置 |
| --- | --- |
| 服务程序、主机应用规则 | `%ProgramFiles%\PulseMonitor` |
| 服务历史 | `%ProgramData%\PulseMonitor\history` |
| 便携预览历史 | `%LOCALAPPDATA%\PulseMonitor\history` |
| 页面保存的设备列表 | 历史目录内的 `.pulse-devices-v1.json` |
| 页面保存的网络访问设置 | 历史目录内的 `.pulse-network-v1.json`，随备份恢复 |
| 硬件健康档案 | 历史目录内的 `.pulse-health-v1.json` |
| 已开启保存的应用记录 | 历史目录内的 `pulse-apps-v1` |

如指定了 `-data`，以实际数据目录为准。迁移前先停用旧实例，备份完整数据目录，包括隐藏文件、程序旁的 `apps.json` 和旧版 `devices.json`。预览改为服务时，先确认服务目录没有待保留的数据，再迁入副本。不要合并覆盖两套已有历史，也不要让两个实例同时写入同一目录。

### 桌面仪表

看板运行后可另行启动 [PulseTray.exe](windows-tray.md)，使用本机数据。托盘无需管理员权限，服务安装脚本不会设置托盘自启。

### 升级、回退与卸载

1. 记录原来的端口、允许网段和启动方式，保留原安装包。按上表备份。若未开启应用记录持久化，重启后内存中的应用运行记录将重新积累。
2. **已安装服务**时，从新包运行 `Install.cmd`，无需重新指定网络参数。标准包也能原地更新已有增强服务。看板和已安装的采集服务会短暂重启，默认保留服务账户、地址、端口、网段、防火墙配置、历史和设备列表。无需重装 PawnIO。
3. **便携预览**先运行旧目录的 `Stop-Preview.cmd`，再从新目录启动。沿用原数据目录，把程序旁仍在使用的规则文件复制到新目录。
4. 查看[健康接口](http://127.0.0.1:9610/api/health)，应显示 `8.1.1-organic`。等待几次采样，检查访问范围、温度与功耗、设备、应用规则，并在「历史」回放升级前的时间点。

标准服务升级仅补上 `-network-ui` 时不会创建或重写防火墙规则。已有发现参数、回环监听或自定义命令的服务不会自动解锁页面管理。

如需手动回退，先备份最新数据并停止新版。在旧程序启动前恢复原服务命令，移除 `-network-ui` 并核对 `-listen` 和 `-allow`。旧版不会读取页面保存的访问范围。用原包恢复程序，沿用当前数据和配置。仅在确认文件异常时恢复对应备份，避免覆盖升级后新增的记录。

卸载服务时运行 `Uninstall.cmd`。它会移除看板和已安装的独立采集服务，保留历史目录和 PawnIO。

[返回首页](../README.md) · [查看应用规则](guide.md#主机应用规则) · [从源码构建](development.md)
