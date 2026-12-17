# Pulse 持续集成与本地联测

## 选择命令

| 目标 | 在仓库根目录执行 | 测试内容 |
| --- | --- | --- |
| 快速检查 | `pnpm test` | TypeScript、前端逻辑和归档测试、Go 静态检查与测试，Windows 额外检查传感器 |
| 验收当前机器的发布包 | `pnpm ci:platform` | 运行测试、打包、校验、解压并启动程序，保留 `dist/` 下的本机包 |
| 手动验收三台环境 | `pnpm ci:all` | 从 Windows 将同一份已提交源码分别交给本机、WSL 和指定 Mac 独立构建，输出汇总 |
| 验收准备提交的变更 | `pnpm ci:all --staged` | 测试 Git 暂存区快照，报告使用 Git 树对象 ID |
| 在已安装 Pulse 的机器上验证升级 | `pnpm verify:hosts local mac windows` | 在每台目标机器的临时目录中回读历史副本，验证发布包重启与新采样 |

开发机使用 Node.js 24、根目录 `packageManager` 声明的 pnpm 版本和 Go 1.26。首次在工作目录运行前执行 `pnpm install --frozen-lockfile`。Windows 需要 .NET SDK 8 及 Windows PowerShell，支持在 `output/dotnet` 放置便携 SDK。Mac 需要 Command Line Tools。Linux 需要 tar 和 gzip。

## 从 Windows 手动联测

先确认 WSL 的发行版名称，以及能用当前 Windows 用户通过 OpenSSH 非交互登录目标 Mac。请预先核对并信任 SSH 主机密钥。使用自定义端口或密钥时可配置本地 SSH 别名。不要将密码、密钥或私有主机地址提交到仓库。

```powershell
$env:PULSE_CI_MAC_HOST = 'mac-builder'
$env:PULSE_CI_WSL_DISTRO = 'Ubuntu'
pnpm ci:all
```

将 `mac-builder` 替换为自己的 SSH 别名或 `用户名@主机`。WSL 默认使用 Ubuntu。两端都需要 Node.js、npm、Go 和依赖下载渠道。Mac 支持 Homebrew 的默认工具路径。联测会临时安装项目指定的 pnpm，构建依赖按锁文件还原。包管理器和编译器可复用各自的用户缓存。

- 只对可信源码和受信任的 Mac 执行。联测会向 Mac 和 WSL 发送并运行指定快照中的 `apps/`、`packages/`、`scripts/`、`deploy/`、两份平台说明及根目录下的项目与依赖清单。不会同步工作区的 `.git/`、`dist/`、`output/` 或未跟踪文件。暂存区模式包含已暂存的新文件。
- `PULSE_CI_MAC_HOST` 用于源码联测。`PULSE_DMG_HOST` 仅用于[制作 DMG](platforms.md#指定-mac-构建镜像)，两者独立设置。
- 任一环境失败后仍尝试其他环境，最后返回失败退出码。最近一次三端结果写到 `output/ci/latest.json`，包含快照 ID、各端耗时和通过状态。联测产生的临时源码、安装包和测试历史在正常结束时清理。
- 本地不安装 Git 钩子，提交不会自动触发联测。需要交付安装包时另行运行 `pnpm package:all`。

## 验证实机上的历史兼容性

在 Windows x64 构建机上执行 `pnpm package:all`。验证程序读取当前版本的标准 Windows ZIP 和 macOS Apple 芯片版 tar.gz。机器需已有 Pulse 在默认历史目录写入、监听本机 9610，远程验证需已授权的 SSH 登录和读取本机历史的权限。

```powershell
$env:PULSE_VERIFY_WINDOWS = 'windows-test'
$env:PULSE_VERIFY_MAC = 'mac-test'
pnpm verify:hosts local mac windows
```

只传需要的目标名，省略时仅测本机。把示例别名换成自己的 SSH 配置。每台机器只接收已校验安装包中的独立程序和验证工具。验证工具将硬件历史片段复制到同机临时目录，使用随机回环端口启动两次，对比旧程序及上一次进程的 CPU、GPU、内存回放，检查日报、应用、设备列表、新采样和原看板连续性。程序不会复制设备配置、应用规则或应用日志，也不会启动额外的硬件驱动。机器离线时单独记录缺口，其他目标继续检查。

可按需为每个验证目标设置 `PULSE_PEER_LOCAL`、`PULSE_PEER_WINDOWS` 或 `PULSE_PEER_MAC`。值为另一台已授权 Pulse 主机的单个私有 IPv4 地址，使用 9610 端口。测试只在临时目录添加该设备，检查两次启动时的摘要和事件连续性，不开启跨机应用与历史授权，也不启用组播。省略时仅检查全新的空列表。

7.4 起，验证进程在临时目录放入专用测试规则，并提供仅回环可达的模拟计数接口。通过本机接口读取剩余数 0，验证进程归属与有效零值。8.0 验证脚本最多检查三轮。进程表不完整时，只接受确实能定位到测试进程、标记为未验证且未暴露计数的结果，单列为降级验证。数据过期、缺少进程或错误归属会使验证失败。测试结束删除临时规则，不接触正式应用。

8.0 在两次启动之间使用备份和恢复命令迁移历史副本。启动恢复实例前，独立核对历史片段和临时设备文件的 SHA-256。启动后同时回放原服务的旧采样和第一次临时启动的新采样，对比 GPU 数量、统一内存状态和过去 13 个完整日期中仍在统计范围内的 CPU、GPU 采样数。只记录有样本的历史天数。不比较当天仍在变化的总数。验证还要求进程正常退出且返回与版本和平台一致的完成记录。

Windows 和 macOS 原生仪表自动化测试只检查数据逻辑，Linux 验证终端仪表从临时看板读数。

## 无网络时验证 Windows 升级

在 Windows x64 构建机上，将 7.3.0、7.4.0、8.0.0 的 Windows 标准 ZIP 和各自的同名 `.sha256` 放在对应的 `dist/v版本号/` 目录，运行 `pnpm package:offline-check`。构建程序核对三份原始归档以及包内清单，把三个主程序和验证工具放进单独的 `dist/verification/`。验收包不属于 8.0 的八个发行物。

把验收 ZIP 复制到目标机并完整解压。按[随包说明](../scripts/offlinecheck/README.txt)确认本机看板在 9610 端口持续写入历史，双击 `PulseVerify.exe`。无需 SSH 或开发工具。使用 `PulseVerify.exe --batch` 可在运行完毕后直接退出。退出码 0 表示本机检查通过，2 表示部分验证，1 表示至少一项失败。

工具会在运行前核对四个内置程序的哈希值，并在本机用户临时目录逐版运行。结果保存在同目录新建的 `Pulse-result-*.json` 中。检查报告版本、范围、三项结果及历史覆盖。缺少历史整日样本或任务只返回「未验证」时单列部分验证。报告不含主机身份，需由操作人员确认来自哪台机器。跨机互读仍需恢复局域网后另测。未签名校验文件不能证明来源。

## GitHub Actions

推送、拉取请求和手动运行均可触发 [Pulse CI](../.github/workflows/ci.yml)。工作流使用 GitHub 托管环境，无需访问局域网机器或配置 SSH 凭据。

| 原生目标 | 验收的发布文件 |
| --- | --- |
| Windows x64 | 标准 ZIP、增强 ZIP |
| macOS ARM64 | Apple 芯片版 tar.gz、DMG |
| macOS x64 | Intel 版 tar.gz、DMG |
| Linux x64 | `linux-amd64.tar.gz` |
| Linux ARM64 | `linux-arm64.tar.gz` |

各任务独立执行并核对实际架构。任一任务失败不会取消其余平台的验证。拉取请求只做验证。推送和手动运行时，每个成功的任务将对应的包与 SHA-256 保存为 Actions 产物，保留 7 天。可用环境和额度以 [GitHub 托管运行器说明](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) 为准。

### 用版本标签自动发布

1. 将根目录 `package.json`、`apps/web/package.json` 和 `packages/ui/package.json` 的 `version` 同步为 `X.Y.Z` 或 `X.Y.Z-rc.N`，其中 `N` 从 1 开始。
2. 推送到 `main` 演练发布。五个平台全部通过后，`Verify release bundle` 会汇总 8 个包并重新计算摘要。主分支推送和手动运行都不会创建 Release。
3. 确认本地 `HEAD` 是演练通过的提交。标签必须指向包含发布工作流的提交。将命令中的 `X.Y.Z` 换成完整版本号，先执行 `git tag vX.Y.Z HEAD`，成功后执行 `git push origin tag vX.Y.Z`。

推送版本标签会重新构建并验证全部平台。标签中的版本与项目版本不一致时会中止发布。`vX.Y.Z-rc.N` 会发布为预发布版，不标为 Latest。

发布任务先创建草稿，上传 8 个包、对应的 8 个 `.sha256`、`SHA256SUMS.txt` 和 `pulse-release.json`，核对文件大小、摘要和远端标签指向后再公开。Release 附件不受 Actions 产物 7 天保留期限制。发行清单未签名，不能用于自动更新。

上传中断时，可在原标签推送的 Actions 运行中重跑失败任务。已发布的同名 Release 保持不变。工作流只会续传自己为同一提交创建的唯一草稿，遇到标签移动、草稿冲突或同名附件内容不符时会停止。先核对提交和草稿来源。确认冲突草稿是本次发布遗留且可丢弃后，可手动删除该草稿再重跑。若需更改代码或替换已发布内容，请递增版本并推送新标签。

## 验收范围

1. 核对工作区版本，运行类型检查、前端逻辑测试、Go 静态检查和测试。Windows 另测传感器协议和主板样本。
2. 构建当前平台的发布包，核对外层 SHA-256、内部文件清单和内容摘要，检查可执行权限及标准版和增强版差异。Mac 还会只读挂载 DMG，检查程序架构、临时签名、版本和安装入口。
3. 从通过校验的 ZIP 或 tar.gz 中取出程序，在独立临时目录和随机回环端口启动，检查网页、静态资源、版本、实时快照、历史回放、应用和设备接口。重启后核对旧采样时间、CPU、GPU 和内存读数，确认时间继续推进。结束后只关闭本次启动的程序。

验证关闭额外传感器，不安装驱动、服务或菜单栏应用。通过验证不代表真实硬件上的温度、功耗和风扇读数已经验收。

## 2026-12-16 首次联测记录

用同一份 Git 暂存区快照执行了 `pnpm ci:all --staged`。三个环境的 Go 静态检查、Go 测试、发布包校验和看板启动检查均通过。

| 环境 | Node.js 测试 | 已验证的包 | 用时 |
| --- | --- | --- | --- |
| Windows x64 | 63 项通过，跳过 Unix 执行权限用例 | 标准和增强 ZIP | 40 秒 |
| Ubuntu x64，WSL 2 | 64 项通过 | Linux tar.gz | 103 秒 |
| Mac mini（M4），ARM64 | 64 项通过 | macOS tar.gz 和 DMG | 25 秒 |

本轮还验证了 Windows 中文文件名解压、缺少内置 TypeScript 支持的 Linux Node.js 环境，以及 Go 许可证未放在 GOROOT 中的打包环境。工作流通过 actionlint 静态检查。
