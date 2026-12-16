# 任务信息的来源

Pulse 将应用进程、接口响应和任务计数分开显示。看到应用进程，只能确认进程存在。CPU、GPU 占用升高也不能说明正在生成图片、推理或转码。

## 开启本机采样

把规则加入被监测主机可执行文件旁的 `apps.json` 数组，保留原有规则，保存为 UTF-8，重启看板。地址和进程名需与「应用」中看到的实际监听一致。macOS 可用命令行版，无需改动应用包。配置无效会跳过整个文件。

工作站只运行 Blender 和 FFmpeg，且没有监听端口时，可以仅授权识别这两类程序。

```json
[
  {"adapter":"blender","monitor":"process"},
  {"adapter":"ffmpeg","monitor":"process"}
]
```

`process` 仅按固定的可执行程序名匹配本机进程表。不请求网络，不创建 Web 入口，也不统计作业数。未配置时，已有监听记录中名称明确的程序仍会作为进程证据。七个可选值为 `comfyui`、`ollama`、`lmstudio`、`vllm`、`docker`、`blender`、`ffmpeg`。单凭 Python 进程、端口或容器环境无法确定应用。进程表权限不足和短于采样间隔的任务都可能导致缺测。

下例授权从本机 ComfyUI 读取一个数值，并对本机 Ollama 检查接口响应。示例地址和端口需按实际情况替换。

```json
[
  {"process":"python.exe","address":"0.0.0.0","port":8188,"name":"ComfyUI","protocol":"http","monitor":"comfyui"},
  {"process":"ollama.exe","address":"127.0.0.1","port":11434,"name":"Ollama","protocol":"http","monitor":"ollama"}
]
```

新增的定时检查只连接回环地址。若应用监听全部网卡，Pulse 将使用同地址族的回环地址。只绑定特定网卡、进程归属不明、启动时间缺失、采样不完整时不发请求。约每 30 秒检查一次，超时 2.2 秒。不会尝试其他路径、转发凭据或跟随重定向。

| 选择 | 可用信息 | 解读 |
| --- | --- | --- |
| `monitor: comfyui` | [GET /prompt](https://github.com/Comfy-Org/ComfyUI/blob/master/server.py) 的 `exec_info.queue_remaining` | [正在运行与等待数量合计](https://github.com/Comfy-Org/ComfyUI/blob/master/execution.py)，显示为剩余数，不能拆成两项。 |
| `monitor: vllm` | [GET /load](https://github.com/vllm-project/vllm/blob/main/vllm/entrypoints/serve/instrumentator/basic.py) 的 `server_load` | 仅统计受支持路由的在途请求。[负载跟踪开关](https://github.com/vllm-project/vllm/blob/main/vllm/entrypoints/serve/utils/api_utils.py) 会影响计数，返回 0 也不能确认空闲。 |
| `monitor: ollama` | [HEAD /api/version](https://github.com/ollama/ollama/blob/main/server/routes.go) 的响应码 | 仅表明接口响应，无法据此判断推理活动或已加载模型。旧版本未支持该方法时保留进程信息。 |
| LM Studio、Docker、Blender、FFmpeg | 默认仅进程证据，可选数值插件 | 无法确认模型状态、容器任务、渲染帧或转码进度，不连接 Docker 套接字。 |

只有应用已经提供数值插件时，才在完整监听规则里配置 `"monitor":"metrics","adapter":"lmstudio"` 等组合。Pulse 只读同一监听上的 `GET /pulse-metrics`，最多 8 KiB。插件应只返回 `running`、`queued`、`completed`、`progress`、`lastSeconds` 等数值。独立的纯流量统计不作为任务信息。保留不带 `adapter` 的旧版 `metrics` 规则时，其原有访问和归档范围不变。

原生接口最多读取 1 KiB 数值响应。不请求队列详情、历史内容或模型列表，不采集命令行、提示词、输入文件、模型名。新增接口采样只保留最近一次结果，不写入旧版应用归档或公开应用接口。应用重启、采样过时或检查失败后，旧读数不再作为当前任务显示。

## 在两台主机间比较

在本机「应用 → 任务与成本 → 时段对比」选一条已结束的记录，点「导出摘要」。另一台设备选相同应用和证据类型的记录，再点「导入对比」。文件包含应用类别、时长、资源峰值和工作时段显卡用电统计，不含主机名、进程号、任务名或时间戳。导入文件只在浏览器内处理。使用相同的工作负载与单价，结果才可比较。只有两边的计量覆盖完整且显卡数量相同才显示用电差值。

## 时段和电费参考

本机直接打开看板可以读取 `GET /api/tasks`。请求只查看内存中已有的采样，不能传入主机、端口或查询参数。每个 PID 最多一行。没有可靠启动时间的进程只展示当前证据。

- **工作时段** 从插件首次明确报告 `running > 0` 开始。只有相邻的两次独立检查都报告运行中，才估算两次检查之间的时长。间隔超过 45 秒、进程更替或监测中断都会打断累计。一次检查无法确定持续时间。多个作业也可能处在同一时段。
- **进程活动** 仅在没有明确的运行计数时参考单进程 CPU 至少 5% 或 GPU 至少 10% 的观测。进程在线、ComfyUI 剩余数或 vLLM 在途请求都不能单独证明作业执行。若明确报告运行数为 0，后台忙碌也不会计作工作。
- 每个时段列出 CPU、内存、可获得的 GPU 与专用显存峰值。CPU 和 GPU 使用百分比，内存和显存使用 MiB。缺测留空，实测为零时显示 0。
- 每张卡按功耗样本估算同期整卡 Wh，另列有效覆盖秒数。相邻读数间隔超过 4.6 秒、缺少功耗或卡身份变化时不跨段补值。只对有时长且有有效供电覆盖的工作时段按单价估算整卡用电费用。其他进程也可能同时使用这张卡，重叠时段不能重复加总。
- 当前最多展示 256 个匹配进程，超出时标记为部分数据。最近列表保留 24 小时内结束的至多 128 个有效时段，服务重启后清空。移除本机授权规则并重启后不再采样相关授权项。
