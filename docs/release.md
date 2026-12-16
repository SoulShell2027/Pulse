# 离线核验发行包

**默认不签名。** 没有预先固定的发行公钥时，只能检查文件是否与清单一致，不能确认来源。未签名清单不得触发自动更新。

## 在构建机生成清单

把当前 `package.json` 版本的 8 个最终包放入 `dist/v<版本号>/`。目录只接受 Windows x64 标准版与增强版 ZIP、Linux 和 macOS 各两种架构的 tar.gz、两种 Mac DMG，以及这些包的同名 `.sha256`、`SHA256SUMS.txt` 和 `pulse-release.json`。已有的校验文件必须与包一致。工具不会下载、解包、安装或上传文件。

```sh
node scripts/release-manifest.mjs create
node scripts/release-manifest.mjs check
```

可在子命令末尾加本地目录。未指定私钥时，`create` 写入明确标记为 `unsigned` 的 `pulse-release.json`。`check` 仅核对未签名清单的包名、字节数和完整 SHA-256。它拒绝签名清单。工具也拒绝用未签名清单覆盖已有的签名版。

## 持有发行密钥时

1. 发布人员通过独立可信渠道在验证端预先固定 Ed25519 公钥。将 `PULSE_RELEASE_PUBLIC_KEY_FILE` 设为发行目录之外的 SPKI PEM 公钥绝对路径。不要信任与待验清单一起下载的公钥。
2. 仅在隔离的签名环境中将 `PULSE_RELEASE_PRIVATE_KEY_FILE` 设为仓库和发行目录之外的 Ed25519 PKCS#8 PEM 私钥文件绝对路径。工具支持未加密的单个 PEM，Unix 文件权限应为 `0600` 或 `0400`，Windows 应限定账户读取权限。不要把密钥内容放进环境变量、命令行、日志或包内。签名完成后撤销该进程的访问权限。
3. 运行 `node scripts/release-manifest.mjs create`。如同时设置公钥，写入前还会校验签名。密钥配置无效时命令失败。
4. 验证端仅需固定公钥。运行 `node scripts/release-manifest.mjs verify`，要求有效签名且 8 个文件全部匹配。失败时停止发布。公钥轮换需要再次通过独立渠道确认。

## 与客户端互通

`pulse-release.json` 不超过 16 KiB。外层依次包含 `manifest` 对象、`algorithm` 和 `signature`，紧凑 UTF-8 JSON，文件末尾一个 LF。内层依次包含 `schema: 1`、`product: "Pulse"`、`version`、`edition: "organic"` 和 `artifacts`。每项依次为 `name`、不超过 2 GiB 的正整数字节数 `size`、64 位小写十六进制 `sha256`。固定顺序见 [packageNames](../scripts/release-manifest.mjs)。

签名使用 [Node.js Ed25519](https://nodejs.org/api/crypto.html#cryptosignalgorithm-data-key-callback)。签名消息为 ASCII 前缀 `pulse-release-v1` 加一个 LF，再接内层 `manifest` 的原始 UTF-8 字节，末尾不加换行。签名值为 64 字节的标准带填充 Base64，算法字段为 `Ed25519`。未签名时算法字段为 `unsigned`，签名串为空。

Go 客户端可用 `json.RawMessage` 保留内层字节，通过 [x509.ParsePKIXPublicKey](https://pkg.go.dev/crypto/x509#ParsePKIXPublicKey) 读取固定公钥，再用 [ed25519.Verify](https://pkg.go.dev/crypto/ed25519#Verify) 核验。还需拒绝重复字段、未知字段、版本回退、错误产品或平台、路径和 URL。安装前再次核对实际包的大小与完整哈希。

## 配置自动检查

默认不检查更新。仅在已获得可信的发行方公钥、且发行方有对应签名清单时启用。在原看板启动命令中加入以下参数，保留原数据目录、网络与传感器选项。

- `-update-feed` 指向已有的 `pulse-release.json` 绝对路径或 HTTPS 地址。支持本地离线源。HTTPS 源不接受 URL 凭据、参数或跳转。
- `-update-key` 指向独立取得的固定 Ed25519 公钥文件的绝对路径，使用 SPKI PEM。
- 可选的 `-update-dir` 为已存在、本机私有、支持硬链接的目录。省略时只检查，不下载。提供后，仅在有可信的更新版本时暂存与本机匹配的归档，核对大小和 SHA-256，不覆盖已有文件。
- 系统默认选择 Windows 标准包、macOS 对应芯片的 DMG 或 Linux 对应架构的 tar.gz。Windows 增强包用 `-update-variant enhanced`，macOS 命令行版用 `-update-variant cli`。

启动时检查一次，之后每 24 小时检查。仅正式版之间比较版本，拒绝未签名或低版本清单。检查状态见本机「显示设置 → 连接与诊断」。暂存后由管理员自行核对、备份和[升级](platforms.md)。Pulse 不自动解压、安装或重启服务。去掉以上选项并重启即可停用。

## 平台签名

发行清单独立于系统信任机制。本工具不会执行 Windows Authenticode 签名、Developer ID 签名或 Apple 公证。需要这些能力时，应先单独准备发行证书、遵循 [Microsoft SignTool](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool) 或 [Apple 公证流程](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)，再对最终交付字节重算校验文件和清单。
