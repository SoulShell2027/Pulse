import { type CSSProperties, type ReactNode } from 'react'
import './app-icons.css'

function tile(label: string, top: string, base: string, art: ReactNode) {
  return { label, top, base, art }
}

// All artwork lives in the bundle. The small glyphs are decorative, never a claim of publisher identity.
export const appIcons = {
  server: tile(
    '服务',
    '#6698b6',
    '#223f60',
    <>
      {[8, 26].map((y) => (
        <g key={y} transform={'translate(6 ' + y + ')'}>
          <rect y="2" width="36" height="14" rx="5" opacity=".45" />
          <rect width="36" height="13" rx="5" />
          <circle cx="7" cy="6.5" r="2.7" fill="#07886e" />
          <path d="M20 5h10m-10 3h10" stroke="#5c8199" strokeWidth="1.6" />
        </g>
      ))}
    </>,
  ),
  web: tile(
    '网页',
    '#30cfff',
    '#1756d0',
    <>
      <circle cx="24" cy="24" r="17" fill="#ffffff25" stroke="currentColor" strokeWidth="2.4" />
      <g fill="none" stroke="currentColor" strokeWidth="2">
        <ellipse cx="24" cy="24" rx="8.2" ry="17" />
        <path d="M7 24H41M11 13Q24 19 37 13M11 35Q24 29 37 35" />
      </g>
    </>,
  ),
  code: tile(
    '开发',
    '#28b4fb',
    '#2644c9',
    <g fill="none" stroke="currentColor" strokeWidth="4">
      <path d="M15 15 6 24 15 33M33 15 42 24 33 33" />
      <path d="M28 9 20 39" stroke="#89fff2" />
    </g>,
  ),
  python: tile(
    'Python',
    '#418eca',
    '#114690',
    <>
      <path d="M15 15V11Q15 6 24 6T33 11V18Q33 22 28 22H20Q13 22 13 29V33H11Q6 33 6 24T11 15H24V13H15Z" />
      <circle cx="20" cy="10.6" r="1.7" fill="#2661aa" />
      <g transform="rotate(180 24 24)">
        <path
          fill="#ffdc66"
          d="M15 15V11Q15 6 24 6T33 11V18Q33 22 28 22H20Q13 22 13 29V33H11Q6 33 6 24T11 15H24V13H15Z"
        />
        <circle cx="20" cy="10.6" r="1.7" fill="#8f6410" />
      </g>
    </>,
  ),
  node: tile(
    'Node.js',
    '#8cda58',
    '#07824e',
    <>
      <path d="M24 6 40 15V33L24 42 8 33V15Z" fill="none" stroke="currentColor" strokeWidth="3" />
      <path d="M17 31V17L31 31V17" fill="none" stroke="currentColor" strokeWidth="3.5" />
      <circle cx="17" cy="17" r="3" fill="#d7ffc1" />
      <circle cx="31" cy="31" r="3" fill="#d7ffc1" />
    </>,
  ),
  terminal: tile(
    '终端',
    '#3c5161',
    '#0d1521',
    <>
      <path d="M8 12H40" stroke="#d5e3ec" strokeWidth="2" opacity=".45" />
      <path d="M11 19 20 27 11 35" fill="none" stroke="#80ffcd" strokeWidth="3.8" />
      <rect x="24" y="33" width="13" height="3.4" rx="1.7" />
    </>,
  ),
  database: tile(
    '数据库',
    '#a48eff',
    '#5839bb',
    <>
      <ellipse cx="24" cy="12" rx="15" ry="6" />
      {[15, 24, 33].map((y, i) => (
        <path
          key={y}
          transform={'translate(0 ' + y + ')'}
          opacity={1 - i * 0.17}
          d="M9 1Q24 11 39 1V4C39 12 9 12 9 4Z"
        />
      ))}
    </>,
  ),
  cloud: tile(
    '云服务',
    '#5be8ff',
    '#0072da',
    <>
      <path d="M15 36C3 36 2 20 13 19 16 6 34 9 35 21 46 22 46 36 35 36Z" />
      <path d="M14 36Q20 20 35 21C47 22 45 36 35 36Z" fill="#c3e9ff" />
    </>,
  ),
  network: tile(
    '网络',
    '#22d5c2',
    '#00618a',
    <>
      <path d="M24 11V23M11 33V23H37V33" fill="none" stroke="currentColor" strokeWidth="3.2" />
      <rect x="17" y="6" width="14" height="11" rx="3.5" />
      <rect x="5" y="29" width="13" height="11" rx="3.5" />
      <rect x="30" y="29" width="13" height="11" rx="3.5" />
    </>,
  ),
  monitor: tile(
    '监控',
    '#699dff',
    '#3730a5',
    <>
      <rect
        x="6"
        y="9"
        width="36"
        height="25"
        rx="5"
        fill="#071f53"
        stroke="currentColor"
        strokeWidth="2.7"
      />
      <path d="M11 23H16L20 15 26 28 30 20 33 23H37" stroke="#8dffea" strokeWidth="2.6" fill="none" />
      <path d="M21 35H27L28 39H33V41H15V39H20Z" />
    </>,
  ),
  media: tile(
    '影音',
    '#ff8468',
    '#d81d62',
    <>
      <circle cx="24" cy="24" r="17" opacity=".2" />
      <circle cx="24" cy="24" r="17" fill="none" stroke="currentColor" strokeWidth="2.2" opacity=".75" />
      <path d="M19 16Q19 14 21 15L34 23Q36 24 34 25L21 33Q19 34 19 32Z" />
    </>,
  ),
  box: tile(
    '应用包',
    '#ffc357',
    '#e46118',
    <>
      <path d="M7 14 24 6 41 14 24 22Z" />
      <path d="M7 17 22.5 25V42L7 34Z" opacity=".87" />
      <path d="M41 17 25.5 25V42L41 34Z" opacity=".58" />
      <path d="M14 10.5 31 18.5V27L35 25V16.5L18 8.5Z" fill="#d78529" opacity=".8" />
    </>,
  ),
  chat: tile(
    '消息',
    '#77ea79',
    '#009b70',
    <>
      <path d="M31 19C44 19 48 32 39 37L40 42 33 39C19 41 13 24 31 19Z" opacity=".53" />
      <path d="M20 7C2 7 0 25 11 31L9 37 17 33C38 36 43 7 20 7Z" />
      <path d="M13 19H27" stroke="#10af7d" strokeWidth="3.7" strokeDasharray=".1 6.9" />
    </>,
  ),
  game: tile(
    '游戏',
    '#c383ff',
    '#722ed1',
    <>
      <path d="M26 14C32 9 39 12 41 20L44 32Q43 44 31 33L29 30H19L17 33Q5 44 4 32L7 20C9 12 16 9 22 14Z" />
      <path d="M11 22H20M15.5 17.5V26.5" stroke="#794ed4" strokeWidth="3" />
      <circle cx="30" cy="23" r="2.3" fill="#8c5be0" />
      <circle cx="35" cy="19" r="2.3" fill="#e866a7" />
    </>,
  ),
  drive: tile(
    '存储',
    '#a4bbc6',
    '#3a5169',
    <>
      <path d="M7 27 12 11Q13 9 17 9H31Q35 9 36 11L41 27Q40 25 36 25H12Q8 25 7 27Z" opacity=".88" />
      <rect x="6" y="27" width="36" height="12" rx="5" />
      <path d="M12 33H23" stroke="#506676" strokeWidth="2.8" />
      <circle cx="34" cy="33" r="2.6" fill="#08b387" />
    </>,
  ),
  pulse: tile(
    'Pulse',
    '#33dabb',
    '#04545c',
    <>
      <circle
        cx="24"
        cy="24"
        r="17.5"
        fill="#003e4155"
        stroke="#aeffed"
        strokeOpacity=".84"
        strokeWidth="1.8"
        strokeDasharray="36 19"
        transform="rotate(-34 24 24)"
      />
      <path d="M6 25H13L18 12 24 37 31 19 35 25H42" fill="none" stroke="currentColor" strokeWidth="3.2" />
    </>,
  ),
  windows: tile(
    '系统',
    '#51c5ff',
    '#175bd9',
    <>
      <rect x="8" y="8" width="14.5" height="14.5" rx="2" />
      <rect x="25.5" y="8" width="14.5" height="14.5" rx="2" opacity=".86" />
      <rect x="8" y="25.5" width="14.5" height="14.5" rx="2" opacity=".9" />
      <rect x="25.5" y="25.5" width="14.5" height="14.5" rx="2" opacity=".74" />
    </>,
  ),
  remote: tile(
    '远程桌面',
    '#ff975e',
    '#ca3128',
    <g fill="none" stroke="currentColor" strokeWidth="3.2">
      <rect x="6" y="8" width="36" height="27" rx="5" />
      <path d="M17 40H31M13 21H35M19 15 13 21 19 27M29 15 35 21 29 27" />
    </g>,
  ),
  containers: tile(
    '容器',
    '#34c0fb',
    '#104fbe',
    <>
      {[
        [24, 5],
        [15, 21],
        [33, 21],
      ].map(([x, y]) => (
        <g key={x} transform={'translate(' + x + ' ' + y + ')'}>
          <path d="M-8 5 0 0 8 5 0 9Z" />
          <path d="M-8 7 -1 11V20L-8 16Z" opacity=".85" />
          <path d="M8 7 1 11V20L8 16Z" opacity=".6" />
        </g>
      ))}
    </>,
  ),
  ai: tile(
    '模型',
    '#a687ff',
    '#4241be',
    <>
      <g stroke="currentColor" strokeWidth="2.1" fill="none">
        {[0, 60, 120].map((a) => (
          <ellipse key={a} cx="24" cy="24" rx="8" ry="18" transform={'rotate(' + a + ' 24 24)'} />
        ))}
      </g>
      <circle cx="24" cy="24" r="3.4" fill="#a7f7ff" />
    </>,
  ),
}

export type AppIconKey = keyof typeof appIcons

export function AppIcon({ name, size = 52 }: { name: AppIconKey; size?: number }) {
  const icon = Object.hasOwn(appIcons, name) ? appIcons[name] : appIcons.server
  const style = { fontSize: size, '--app-top': icon.top, '--app-base': icon.base } as CSSProperties
  return (
    <span className="pulse-app-icon" style={style} aria-hidden="true">
      <svg viewBox="0 0 48 48" fill="currentColor" strokeLinejoin="round" strokeLinecap="round">
        {icon.art}
      </svg>
    </span>
  )
}

type AppIdentity = { name: string; icon: AppIconKey }
const byProcess = new Map<string, AppIdentity>()
const byProduct = new Map<string, AppIdentity>()

// Exact aliases only. A shared runtime (Python, Node, Java) does not identify the application it hosts.
function register(icon: AppIconKey, name: string, executables: string, products: string[] = []) {
  const app = { name, icon }
  for (const executable of executables.split('|')) byProcess.set(executable.toLowerCase(), app)
  for (const product of [name, ...products]) byProduct.set(product.toLowerCase(), app)
}

register('pulse', 'Pulse', 'pulse|pulsemonitor')
register('pulse', 'Pulse 传感器', 'pulse.sensors')
register('node', 'Node.js', 'node|nodejs', [
  'Node.js JavaScript Runtime',
  'Node.js: Server-side JavaScript',
])
register('node', 'Deno', 'deno')
register('node', 'Bun', 'bun')
register('python', 'Python', 'python|pythonw|python3|pythonw3|py|pyw', [
  'Python Launcher',
  'Python Software Foundation',
])
register('python', 'Jupyter', 'jupyter|jupyter-lab|jupyter-notebook', ['JupyterLab'])
register('code', 'Visual Studio Code', 'code', ['Microsoft Visual Studio Code'])
register('code', 'VS Code Insiders', 'code - insiders', ['Visual Studio Code - Insiders'])
register('code', 'Visual Studio', 'devenv', ['Microsoft Visual Studio'])
register('code', 'Cursor', 'cursor')
register('code', 'PyCharm', 'pycharm|pycharm64')
register('code', 'IntelliJ IDEA', 'idea|idea64')
register('code', 'Codex', 'codex')
register('code', 'Java', 'java|javaw', ['Java Platform SE binary', 'OpenJDK Platform binary'])
register('code', '.NET', 'dotnet', ['Microsoft .NET Host'])
register('terminal', 'PowerShell', 'powershell|powershell_ise|pwsh', ['Windows PowerShell'])
register('terminal', 'Windows Terminal', 'windowsterminal|wt')
register('terminal', '命令提示符', 'cmd')
register('terminal', 'Windows 控制台主机', 'conhost|openconsole')
register('terminal', 'WSL', 'wsl|wslhost|wslservice', ['Windows Subsystem for Linux'])
register('terminal', 'Bash', 'bash')
register('terminal', 'PuTTY', 'putty')
register('windows', 'Windows 服务主机', 'svchost')
register('windows', 'Windows 服务控制管理器', 'services')
register('windows', 'Windows 系统', 'system|ntoskrnl')
register('windows', 'Windows 资源管理器', 'explorer')
register('windows', 'Windows 桌面窗口管理器', 'dwm')
register('windows', 'Windows 打印后台处理程序', 'spoolsv')
register('windows', 'Windows 身份验证', 'lsass')
register('windows', 'Microsoft Defender', 'msmpeng|nissrv', ['Microsoft Defender Antivirus'])
register('server', 'NGINX', 'nginx')
register('server', 'Apache HTTP Server', 'httpd|apache|apache2', ['Apache HTTP Server Project'])
register('server', 'Caddy', 'caddy')
register('server', 'IIS', 'w3wp|iisexpress', ['Internet Information Services'])
register('server', 'Apache Tomcat', 'tomcat|tomcat9|tomcat10|tomcat11')
register('web', 'Google Chrome', 'chrome')
register('web', 'Microsoft Edge', 'msedge')
register('web', 'Microsoft Edge WebView2', 'msedgewebview2')
register('web', 'Firefox', 'firefox', ['Mozilla Firefox'])
register('web', 'Brave', 'brave', ['Brave Browser'])
register('database', 'PostgreSQL', 'postgres|pg_ctl')
register('database', 'MySQL', 'mysqld', ['MySQL Server'])
register('database', 'MariaDB', 'mariadbd', ['MariaDB Server'])
register('database', 'Microsoft SQL Server', 'sqlservr|sqlbrowser')
register('database', 'MongoDB', 'mongod|mongos')
register('database', 'Redis', 'redis-server|redis-sentinel', ['Redis Server'])
register('database', 'Memcached', 'memcached')
register('database', 'Elasticsearch', 'elasticsearch')
register(
  'containers',
  'Docker',
  'docker|dockerd|docker desktop|com.docker.backend|com.docker.service|docker-proxy',
  ['Docker Desktop', 'Docker Engine'],
)
register('containers', 'containerd', 'containerd')
register('containers', 'Podman', 'podman|podman-desktop')
register('remote', '远程桌面连接', 'mstsc|msrdc|rdpclip', [
  'Remote Desktop Connection',
  'Microsoft Remote Desktop',
])
register('remote', 'AnyDesk', 'anydesk')
register('remote', 'RustDesk', 'rustdesk')
register('remote', 'TeamViewer', 'teamviewer|teamviewer_service')
register('remote', 'ToDesk', 'todesk|todesk_service')
register('remote', '向日葵远程控制', 'sunloginclient|sunloginservice')
register('network', 'OpenSSH', 'sshd|ssh|ssh-agent', ['OpenSSH for Windows'])
register('network', 'Tailscale', 'tailscale|tailscaled|tailscale-ipn')
register('network', 'ZeroTier', 'zerotier-one_x64|zerotier-one')
register('network', 'OpenVPN', 'openvpn|openvpnserv')
register('network', 'Cloudflare Tunnel', 'cloudflared')
register('network', 'frp', 'frpc|frps')
register('monitor', 'Grafana', 'grafana|grafana-server')
register('monitor', 'Prometheus', 'prometheus|windows_exporter')
register('monitor', 'Libre Hardware Monitor', 'librehardwaremonitor', ['LibreHardwareMonitor'])
register('media', 'VLC', 'vlc', ['VLC media player'])
register('media', 'OBS Studio', 'obs64|obs32')
register('media', 'FFmpeg', 'ffmpeg')
register('media', 'Jellyfin', 'jellyfin|jellyfin.server')
register('media', 'Plex', 'plex media server')
register('cloud', 'Microsoft OneDrive', 'onedrive')
register('cloud', 'Dropbox', 'dropbox')
register('cloud', 'Google Drive', 'googledrivefs')
register('cloud', '百度网盘', 'baidunetdisk')
register('drive', 'Syncthing', 'syncthing')
register('drive', 'rclone', 'rclone')
register('drive', 'MinIO', 'minio')
register('chat', '微信', 'wechat|weixin|wechatappex', ['WeChat', 'Weixin'])
register('chat', 'QQ', 'qq', ['腾讯QQ'])
register('chat', '飞书', 'feishu', ['Lark'])
register('chat', '钉钉', 'dingtalk', ['DingTalk'])
register('chat', 'Discord', 'discord')
register('chat', 'Telegram', 'telegram', ['Telegram Desktop'])
register('chat', 'Microsoft Teams', 'teams|ms-teams')
register('game', 'Steam', 'steam|steamservice|steamwebhelper')
register('game', 'Epic Games', 'epicgameslauncher')
register('ai', 'Ollama', 'ollama|ollama app|ollama_llama_server')
register('ai', 'ComfyUI', 'comfyui')
register('ai', 'LM Studio', 'lm studio|lmstudio')
register('ai', 'llama.cpp', 'llama-server')
register('ai', 'KoboldCpp', 'koboldcpp')
register('ai', 'Open WebUI', 'open-webui')
register('ai', 'LocalAI', 'local-ai|localai')
register('ai', 'InvokeAI', 'invokeai-web|invokeai')
register('ai', 'vLLM', 'vllm')
register('ai', 'Jan', 'jan')
register('ai', 'AnythingLLM', 'anythingllm|anythingllm desktop')
register('python', 'TensorBoard', 'tensorboard')
register('python', 'Streamlit', 'streamlit')
register('python', 'Uvicorn', 'uvicorn')
register('python', 'Gradio', 'gradio')
register('database', 'Qdrant', 'qdrant')
register('database', 'Chroma', 'chroma')
register('server', 'Traefik', 'traefik')
register('server', 'PHP', 'php|php-cgi')
register('server', 'Ruby', 'ruby')
register('monitor', 'NVIDIA DCGM Exporter', 'dcgm-exporter')
register('monitor', 'Netdata', 'netdata')

function clean(text: string) {
  return text
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/[®™]|\((?:r|tm)\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}
export function identifyApp(process: string, product = '', configuredName?: string): AppIdentity {
  if (configuredName) {
    const alias = clean(configuredName).toLowerCase()
    const icon = byProduct.get(alias)?.icon ?? byProcess.get(alias)?.icon ?? 'web'
    return { name: configuredName, icon }
  }
  const file = clean(process)
    .replace(/^"|"$/g, '')
    .split(/[\\/]/)
    .pop()!
    .replace(/\.exe$/i, '')
    .trim()
  const key = file.toLowerCase()
  const brand = clean(product ?? '')
  const generic =
    /^(?:Microsoft )?Windows(?: Operating System| 操作系统| 操作系統)?$|^(?:Electron|Unknown|未知)$/i.test(
      brand,
    )
  const match =
    byProcess.get(key) ??
    (/^pythonw?[23](?:\.?\d{1,2})?(?:w|t)?$/.test(key) ? byProcess.get('python') : undefined) ??
    (!generic ? byProduct.get(brand.toLowerCase()) : undefined)
  if (match) return { ...match }
  const title = generic || /[\\/]/.test(brand) ? '' : brand
  return { name: title || file.replace(/_+/g, ' ').trim() || '未知应用', icon: 'server' }
}
