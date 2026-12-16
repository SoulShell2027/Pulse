# Pulse 7 · Linux 使用说明

x86-64 主机使用 linux-amd64，ARM64 主机使用 linux-arm64。核对压缩包的 SHA-256 后解压，进入包含 `pulse` 的目录。

```sh
sha256sum -c SHA256SUMS.txt
./pulse -no-open
```

在本机打开 [Pulse](http://127.0.0.1:9610/)，Ctrl+C 正常退出。桌面用户可以去掉 `-no-open`。服务器可通过已有 SSH 连接转发本机端口，或明确指定私有网段共享。

```sh
./pulse -no-open -listen 0.0.0.0:9610 -allow 192.168.0.0/24
```

请替换为实际允许的网段。数据默认写入 `$XDG_STATE_HOME/pulse/history`，未设置时使用 `~/.local/state/pulse/history`。可用 `-data` 指定独立可写目录。升级前停止服务并备份数据和规则，替换程序时沿用原目录。两个实例不能同时写同一目录。

## 数据来源和边界

- CPU、内存、PSI、块设备和网卡读取本机 procfs 与 sysfs。速率需要两次有效采样。Linux PSI 表示过去 10 秒内至少一个任务因内存压力等待的时间比例。
- hwmon 和 RAPL 通道取决于硬件、内核和权限。系统可用的 NVIDIA 驱动工具 nvidia-smi 提供显卡读数。没有读数时保持为空。无需安装 Windows 驱动或以 root 身份启动看板。
- 进程显示 CPU 和常驻内存。监听应用按当前网络命名空间内的 TCP 监听表与进程文件描述符关联。权限不足时，可能只有地址和端口。
- 容器只读取当前能看到的系统和进程。CPU、内存和磁盘可能反映宿主机，进程和接口可能仅代表容器。没有 Docker 控制接口。持久化历史时挂载专用可写目录并用 `-data` 指向它。不需要特权容器、Docker 套接字或宿主机根目录。
