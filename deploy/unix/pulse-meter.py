#!/usr/bin/env python3
"""Pulse desktop/terminal meter. Local, read-only, no service or stored state."""

import argparse
import http.client
import json
import math
import os
import queue
import sys
import threading
import time
from dataclasses import dataclass, field
from typing import Optional

INTERVAL = 4
HOST = "127.0.0.1"
STATUS = {
    "online": "实时",
    "starting": "正在连接",
    "stale": "采样已过期",
    "offline": "看板离线",
    "invalid": "未识别到 Pulse",
}


def now_ms():
    return time.time_ns() // 1_000_000


def valid_time(stamp, now):
    return type(stamp) is int and stamp > 0 and now - 15_000 <= stamp <= now + 5_000


def number(value, low=0, high=100):
    if type(value) in (int, float) and low <= value <= high and math.isfinite(value):
        return value
    return None


@dataclass
class Reading:
    state: str
    timestamp: Optional[int] = None
    cpu: Optional[float] = None
    cpu_temp: Optional[float] = None
    cpu_power: Optional[float] = None
    gpu_index: Optional[int] = None
    gpu: Optional[float] = None
    gpu_temp: Optional[float] = None
    gpu_power: Optional[float] = None
    ram: Optional[float] = None
    total: Optional[float] = None
    temperatures: dict = field(default_factory=dict)

    @property
    def ram_percent(self):
        return self.ram * 100 / self.total if self.total and self.ram is not None else None

    def public(self):
        # Do not echo the API response, process list, host or hardware labels.
        return {
            "state": self.state, "time": self.timestamp,
            "cpu": self.cpu, "cpuTemp": self.cpu_temp, "cpuPower": self.cpu_power,
            "gpuIndex": self.gpu_index, "gpu": self.gpu, "gpuTemp": self.gpu_temp,
            "gpuPower": self.gpu_power, "ramGiB": self.ram, "totalGiB": self.total,
        }


def project(payload, now):
    live = payload.get("live") if isinstance(payload, dict) else None
    if not isinstance(live, dict) or not isinstance(live.get("system"), dict):
        return Reading("invalid")
    system = live["system"]
    values = system.get("values")
    stamp = live.get("time")
    if not isinstance(values, dict) or type(stamp) is not int or stamp <= 0:
        return Reading("invalid")
    if not valid_time(stamp, now):
        return Reading("stale")
    result = Reading("online", stamp)
    result.cpu = number(values.get("cpu"))
    result.cpu_temp = number(values.get("cpuTemp"), -40, 160)
    result.cpu_power = number(values.get("cpuPower"), 0, 100_000)
    result.total = number(system.get("total"), 0.01, 10_000_000)
    if result.total:
        result.ram = number(values.get("ram"), 0, result.total)
    if result.cpu_temp is not None:
        result.temperatures[-1] = result.cpu_temp
    seen = set()
    best = None
    cards = live.get("gpus")
    for card in cards if isinstance(cards, list) else ():
        if not isinstance(card, dict) or not isinstance(card.get("values"), dict):
            continue
        index = card.get("index")
        if type(index) is not int or not 0 <= index <= 31 or index in seen:
            continue
        seen.add(index)
        metrics = card["values"]
        load = number(metrics.get("gpu"))
        temp = number(metrics.get("temp"), -40, 160)
        if temp is not None:
            result.temperatures[index] = temp
        rank = (load if load is not None else -1, -index)
        if best is None or rank > best:
            best = rank
            result.gpu_index, result.gpu, result.gpu_temp = index, load, temp
            result.gpu_power = number(metrics.get("power"), 0, 100_000)
    return result


def fetch(port, path, limit):
    # HTTPConnection does not follow redirects or consult environment proxies.
    connection = http.client.HTTPConnection(HOST, port, timeout=2)
    try:
        connection.request("GET", path, headers={"Accept": "application/json"})
        with connection.getresponse() as response:
            if response.status == 503:
                raise ConnectionError()
            if response.status != 200 or response.headers.get_content_type() != "application/json":
                raise ValueError()
            body = response.read(limit + 1)
            if len(body) > limit:
                raise ValueError()
            return json.loads(body)
    finally:
        connection.close()


def poll(port):
    try:
        health = fetch(port, "/api/health", 2048)
        if (not isinstance(health, dict) or health.get("app") != "pulse"
                or not isinstance(health.get("version"), str) or not health["version"].strip()):
            return Reading("invalid")
        report = fetch(port, "/api/snapshot?range=5m&gpu=0", 4 * 1024 * 1024)
        return project(report, now_ms())
    except (OSError, http.client.HTTPException):
        return Reading("offline")
    except (ValueError, OverflowError, RecursionError):
        return Reading("invalid")


def fmt(value, unit):
    if value is None:
        return "—"
    if 0 < value < 0.1:
        return "<0.1" + unit
    return ("%.1f" % value).rstrip("0").rstrip(".") + unit


class HeatAlerts:
    def __init__(self, enabled=False):
        self.enabled = enabled
        self.channels = {}

    def observe(self, sample):
        if not self.enabled:
            return ""
        for idx in self.channels.keys() - sample.temperatures.keys():
            self.channels[idx]["count"] = 0
        alerts = []
        for idx, temp in sample.temperatures.items():
            channel = self.channels.setdefault(idx, dict(last=0, warned=0, count=0, active=False))
            stamp = sample.timestamp
            if stamp <= channel["last"]:
                continue
            if stamp - channel["last"] > 12_000:
                channel["count"] = 0
            channel["last"] = stamp
            if temp <= 80:
                channel["active"] = False
            channel["count"] = min(3, channel["count"] + 1) if temp >= 85 else 0
            if channel["count"] < 3 or channel["active"]:
                continue
            if channel["warned"] and stamp - channel["warned"] < 600_000:
                continue
            channel.update(active=True, warned=stamp)
            label = "CPU" if idx == -1 else "GPU " + str(idx)
            alerts.append(label + " " + fmt(temp, " °C"))
        if not alerts:
            return ""
        return "高温提醒 · " + "、".join(alerts[:3]) + (" 等" if len(alerts) > 3 else "")


def rows(sample):
    card = "GPU" if sample.gpu_index is None else "GPU " + str(sample.gpu_index)
    return [
        ("CPU", sample.cpu, fmt(sample.cpu_temp, " °C"), fmt(sample.cpu_power, " W")),
        (card, sample.gpu, fmt(sample.gpu_temp, " °C"), fmt(sample.gpu_power, " W")),
        ("内存", sample.ram_percent, fmt(sample.ram, " GiB"),
         "共 " + fmt(sample.total, " GiB") if sample.total else "—"),
    ]


def status_line(sample, port):
    stamp = time.strftime(" · %H:%M:%S", time.localtime(sample.timestamp / 1000)) if sample.timestamp else ""
    return STATUS[sample.state] + stamp + "   本机 " + str(port)


def terminal(args):
    tty = sys.stdout.isatty()
    once = args.once or args.json or not tty
    redraw = not once and os.environ.get("TERM") != "dumb"
    alerts = HeatAlerts(args.alerts)
    try:
        if redraw:
            print("\033[?1049h", end="", flush=True)
        while True:
            sample = poll(args.port)
            if args.json:
                print(json.dumps(sample.public(), allow_nan=False, separators=(",", ":")))
            else:
                message = alerts.observe(sample)
                lines = ["Pulse   " + status_line(sample, args.port)]
                if sample.state == "online":
                    for label, percent, first, second in rows(sample):
                        used = round(percent / 5) if percent is not None else None
                        bar = " " * 20 if used is None else "=" * used + "-" * (20 - used)
                        padding = 5 if label == "内存" else 7
                        lines.append(f"{label:<{padding}} [{bar}] {fmt(percent, '%'):>7}   {first:>11}   {second}")
                else:
                    lines.append("请核对本机看板及端口。")
                if message:
                    lines.append("\a" + message)
                if not once:
                    lines.append("Ctrl+C 退出仪表")
                print(("\033[H\033[J" if redraw else "") + "\n".join(lines), flush=True)
            if once:
                return 0 if sample.state == "online" else 1
            time.sleep(INTERVAL)
    finally:
        if redraw:
            print("\033[?1049l", end="", flush=True)


def desktop(args):
    try:
        import tkinter as tk
        from tkinter import ttk
    except ImportError:
        return False
    try:
        root = tk.Tk()
    except tk.TclError:
        return False
    root.title("Pulse · 桌面仪表")
    root.resizable(False, False)
    scale = max(1.0, root.winfo_fpixels("1i") / 96)
    px = lambda n: round(n * scale)
    canvas = tk.Canvas(root, width=px(408), height=px(265), highlightthickness=0)
    canvas.pack()
    controls = tk.Frame(root)
    controls.pack(fill="x")
    background = ttk.Style(root).lookup("TFrame", "background") or root.cget("bg")
    system_dark = sum(root.winfo_rgb(background)) < 3 * 32768
    dark = args.theme == "dark" or (args.theme == "auto" and system_dark)
    pin = tk.BooleanVar(value=False)
    enabled = tk.BooleanVar(value=args.alerts)
    alerts = HeatAlerts(args.alerts)
    sample = Reading("starting")
    queue_in = queue.Queue(maxsize=1)
    busy = False
    next_poll = 0
    message = ""

    def draw():
        if dark:
            bg, text, sub, track = "#102120", "#edf9f6", "#b3d1cc", "#253e3a"
            colors = ("#62eed2", "#83c7ff", "#ffb475")
        else:
            bg, text, sub, track = "#f8fcfb", "#182621", "#51625d", "#e2eeec"
            colors = ("#077964", "#0c72c4", "#ba521c")
        canvas.configure(bg=bg)
        canvas.delete("all")
        controls.configure(bg=bg)
        for control in controls.winfo_children():
            control.configure(bg=bg, fg=text, activebackground=track, activeforeground=text)
        for switch in (pin_button, alert_button):
            switch.configure(selectcolor=track)
        opening.configure(state="normal" if sample.state in ("online", "stale") else "disabled")

        def caption(x, y, value, size, color, bold=False):
            canvas.create_text(px(x), px(y), text=value, fill=color,
                               font=("sans-serif", -px(size), "bold" if bold else "normal"))

        caption(53, 29, "Pulse", 22, text, True)
        color = colors[0] if sample.state == "online" else colors[2]
        canvas.create_oval(px(104), px(25), px(112), px(33), fill=color, outline="")
        caption(251, 29, status_line(sample, args.port), 14, color)
        for i, (label, percent, first, second) in enumerate(rows(sample)):
            x = 74 + i * 130
            caption(x, 68, label, 14, sub, True)
            box = (px(x-43), px(88), px(x+43), px(174))
            canvas.create_oval(*box, width=px(6), outline=track)
            if percent is not None and percent > 0:
                if percent >= 100:
                    canvas.create_oval(*box, width=px(6), outline=colors[i])
                else:
                    canvas.create_arc(*box, start=90, extent=-3.6*percent, style=tk.ARC,
                                      width=px(6), outline=colors[i])
            value = fmt(percent, "%")
            caption(x, 131, value, 17 if len(value) > 4 else 20, text, True)
            caption(x, 198, first, 14, text, True)
            caption(x, 219, second, 13, sub)
        caption(204, 247, message or ("高温提醒已开启" if enabled.get() else "F5 刷新 · Esc 退出"),
                12, colors[2] if message else sub)

    def refresh():
        nonlocal busy, next_poll
        if not busy:
            busy = True
            next_poll = time.monotonic() + INTERVAL
            threading.Thread(target=lambda: queue_in.put(poll(args.port)), daemon=True).start()

    def update():
        nonlocal busy, sample, message
        try:
            current = queue_in.get_nowait()
        except queue.Empty:
            current = None
        if current is not None:
            busy = False
            sample = current
        if sample.state == "online" and not valid_time(sample.timestamp, now_ms()):
            current = sample = Reading("stale")
        if current is not None:
            message = alerts.observe(sample)
            if message:
                root.bell()
            draw()
        if time.monotonic() >= next_poll:
            refresh()
        root.after(250, update)

    def toggle_heat():
        nonlocal alerts, message
        alerts = HeatAlerts(enabled.get())
        message = ""
        draw()

    def switch_theme():
        nonlocal dark
        dark = not dark
        draw()

    def open_dashboard():
        if sample.state in ("online", "stale"):
            import webbrowser
            webbrowser.open("http://127.0.0.1:%d/" % args.port)

    opening = tk.Button(controls, text="打开看板", command=open_dashboard)
    pin_button = tk.Checkbutton(controls, text="置顶", variable=pin,
                               command=lambda: root.attributes("-topmost", pin.get()))
    alert_button = tk.Checkbutton(controls, text="高温提醒", variable=enabled, command=toggle_heat)
    theme_button = tk.Button(controls, text="切换外观", command=switch_theme)
    for widget in (opening, pin_button, alert_button, theme_button):
        widget.configure(relief="flat", borderwidth=0, font=("sans-serif", -px(13)))
        widget.pack(side="left", expand=True, padx=px(3), pady=(0, px(13)))
    root.bind("<Escape>", lambda _event: root.destroy())
    root.bind("<F5>", lambda _event: refresh())
    root.bind("<Control-o>", lambda _event: open_dashboard())
    draw()
    update()
    root.mainloop()
    return True


def port_value(raw):
    if not (raw.isascii() and raw.isdecimal() and len(raw) <= 5 and 1 <= int(raw) <= 65535):
        raise argparse.ArgumentTypeError("端口须为 1 至 65535 的整数")
    return int(raw)


def main(argv=None):
    parser = argparse.ArgumentParser(description="读取本机 Pulse 看板，无需管理员权限", allow_abbrev=False)
    parser.add_argument("--port", type=port_value, default=9610, help="本机看板端口")
    parser.add_argument("--terminal", action="store_true", help="只使用终端")
    parser.add_argument("--once", action="store_true", help="读取一次后退出")
    parser.add_argument("--json", action="store_true", help="输出一份匿名 JSON 快照后退出")
    parser.add_argument("--alerts", action="store_true", help="本次运行开启 85 °C 高温提醒")
    parser.add_argument("--theme", choices=("auto", "dark", "light"), default="auto", help="桌面外观")
    args = parser.parse_args(argv)
    graphical = (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))
    if graphical and not (args.terminal or args.once or args.json or os.environ.get("SSH_CONNECTION")):
        if desktop(args):
            return 0
    return terminal(args)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (KeyboardInterrupt, BrokenPipeError):
        sys.exit(0)
