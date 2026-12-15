Pulse 3.0.0 融合版 · Windows 10/11 x64 算力看板

将整个 ZIP 解压到本地目录。目标机不用额外安装 Go、Node.js、pnpm 或 CUDA Toolkit。
要查看 NVIDIA 指标，目标机需有可用的 NVIDIA 显卡和驱动。进程统计依赖 Windows GPU 性能计数器。

动态概览
光带沿着三维显卡前后流动，背面的光线会被机身遮住。负载改变光带节奏，温度改变光色。显卡为原创示意模型，型号和读数来自采样。扇叶根据驱动报告的风扇百分比按比例转动，未报告或为零时静止，画面转速不代表实际 RPM。
在概览里拖动或使用方向键旋转，双击、按 Home 键或点复位按钮恢复视角。点击沉浸模式可放大主体，静置约三秒隐藏工具栏。移动指针、轻触或按 Tab 唤回，按 Esc 或点击退出沉浸返回。
场景在浏览器中用 WebGL 2 绘制，没有三维加速时显示静态插图。打开系统的减少动态效果后可手动旋转。暂停、连接中断、页面进入后台或场景离开视口时停止自动渲染。

本机预览
双击 Pulse.exe，通过 http://127.0.0.1:9610/ 查看本机。关网页后仍在采集。
双击同目录 Stop-Preview.cmd 可关闭当前目录的预览程序。安装服务前请先停止预览。

局域网长期使用
双击 Install.cmd，确认 Windows 管理员提示。安装后可以关闭终端，PulseMonitor 服务随系统启动，不要求用户登录。
使用当前电脑的局域网 IPv4 地址和端口 9610 访问。默认选择活动物理网卡的私有网段，范围最多为当前 /24 子网。
同网段设备可以查看负载、主机信息、进程名和 PID，无密码，无控制接口。使用明文 HTTP，仅适合可信内网。不要映射到公网。
防火墙启用时，安装程序仅为专用与域网络添加针对本程序、指定端口及来源网段的入站规则，不关闭防火墙。
若有多张网卡，可在管理员 PowerShell 中从解压目录指定网段
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\Pulse-Service.ps1 -Action Install -LanCIDR 192.168.0.0/24 -Port 9610
仅在当前进程使用 RemoteSigned。安装包没有代码签名，请从可信来源取得并校验 SHA-256。

升级与移除
重新解压新包并运行 Install.cmd 即可更新。双击 Uninstall.cmd 移除服务、程序及配套防火墙规则。历史文件保留。
程序位置为 %ProgramFiles%\PulseMonitor\Pulse.exe
服务数据为 %ProgramData%\PulseMonitor\history
预览数据为 %LOCALAPPDATA%\PulseMonitor\history
每 2 秒采样。界面使用最近 24 小时的数据，按小时切分并清理旧文件。历史仅保存设备指标，进程清单只在内存中。
如有故障请检查本机端口 9610、Windows 服务 PulseMonitor 以及数据目录的 last-error.log。
