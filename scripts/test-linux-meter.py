"""Offline tests. The desktop, browsers and loopback sockets are never opened."""

import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import unittest
from email.message import Message
from unittest.mock import Mock, patch

source = Path(__file__).resolve().parents[1] / "deploy" / "unix" / "pulse-meter.py"
spec = importlib.util.spec_from_file_location("pulse_meter", source)
meter = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = meter
spec.loader.exec_module(meter)
NOW = 1_800_000_000_000
HEALTH = {"app": "pulse", "version": "8.0.0"}


def report(stamp=NOW, cpu=0, temperature=0, cards=()):
    return {"live": {
        "time": stamp,
        "system": {
            "total": 64, "name": "private", "ip": "private",
            "values": {"cpu": cpu, "cpuTemp": temperature, "cpuPower": 0.005, "ram": 16}},
        "gpus": list(cards),
        "processes": [{"name": "private"}],
    }, "history": {"points": []}}


def card(idx, gpu=None, temperature=None, power=None):
    return {"index": idx, "name": "private",
            "values": {"gpu": gpu, "temp": temperature, "power": power}}


class Response(io.BytesIO):
    def __init__(self, data, status=200, media="application/json"):
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
        super().__init__(body)
        self.headers = Message()
        self.headers["Content-Type"] = media
        self.status = status


class TestMeter(unittest.TestCase):
    def setUp(self):
        # Fail closed even when test code is inadvertently changed.
        for target in ("socket.create_connection", "socket.socket.connect"):
            p = patch(target, side_effect=AssertionError("unexpected network access"))
            p.start()
            self.addCleanup(p.stop)
        self.connection = Mock()
        self.transport = patch.object(meter.http.client, "HTTPConnection", return_value=self.connection)
        self.client = self.transport.start()
        self.addCleanup(self.transport.stop)
        clock = patch.object(meter, "now_ms", return_value=NOW)
        clock.start()
        self.addCleanup(clock.stop)

    def test_read_once_only_fixed_loopback_and_exact_fields(self):
        self.connection.getresponse.side_effect = [
            Response(HEALTH), Response(report(cards=[card(0, 0, 0, 0)]))]
        output = io.StringIO()
        with patch.dict(os.environ, {"DISPLAY": ":9", "HTTP_PROXY": "http://invalid"}), \
                patch.object(meter, "desktop", side_effect=AssertionError("unexpected UI")), \
                contextlib.redirect_stdout(output):
            status = meter.main(["--once", "--json", "--port", "62001"])
        self.assertEqual(status, 0)
        self.assertEqual(len(output.getvalue().splitlines()), 1)
        self.assertNotIn("private", output.getvalue())
        self.assertEqual(json.loads(output.getvalue()), {
            "state": "online", "time": NOW, "cpu": 0, "cpuTemp": 0, "cpuPower": 0.005,
            "gpuIndex": 0, "gpu": 0, "gpuTemp": 0, "gpuPower": 0,
            "ramGiB": 16, "totalGiB": 64})
        self.assertEqual(len(self.client.call_args_list), 2)
        for call in self.client.call_args_list:
            self.assertEqual(call.args, ("127.0.0.1", 62001))
            self.assertEqual(call.kwargs["timeout"], 2)
        self.assertEqual([call.args for call in self.connection.request.call_args_list],
                         [("GET", "/api/health"), ("GET", "/api/snapshot?range=5m&gpu=0")])
        self.assertEqual(self.connection.close.call_count, 2)

    def test_invalid_ports_are_not_network_targets(self):
        for value in ["-1", "0", "65536", "localhost", "1/2", "http://invalid", "9\n", "８"]:
            with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
                meter.main(["--once", "--port", value])
        self.client.assert_not_called()

    def test_untrusted_responses_are_not_echoed_or_redirected(self):
        for response in [
            Response({"app": "private", "version": "8"}),
            Response(HEALTH, 302), Response(HEALTH, media="text/html"),
            Response(b"private"), Response(b" " * 2048 + b"{}"), Response(None),
        ]:
            self.connection.getresponse.side_effect = [response]
            result = meter.poll(9610)
            self.assertEqual(result.state, "invalid")
            self.assertNotIn("private", str(result.public()))

    def test_expired_and_future_timestamps_clear_old_data(self):
        for t in [NOW - 15001, NOW + 5001]:
            result = meter.project(report(stamp=t), NOW)
            self.assertEqual(result.state, "stale")
            self.assertIsNone(result.cpu)
            self.assertEqual(result.temperatures, {})
        for t in [None, False, 0, NOW + 0.5]:
            self.assertEqual(meter.project(report(stamp=t), NOW).state, "invalid")

    def test_nonfinite_missing_and_malformed_metrics(self):
        frame = report(cpu=True, temperature=float("nan"), cards=[card(0, False, 180, -1)])
        frame["live"]["system"]["values"]["ram"] = 65
        result = meter.project(frame, NOW)
        self.assertIsNone(result.cpu)
        self.assertIsNone(result.cpu_temp)
        self.assertIsNone(result.ram_percent)
        self.assertIsNone(result.gpu)
        self.assertIsNone(result.gpu_temp)
        self.assertIsNone(result.gpu_power)
        self.assertEqual(meter.fmt(None, " W"), "—")
        self.assertEqual(meter.fmt(0, " °C"), "0 °C")
        self.assertEqual(meter.fmt(0.05, " W"), "<0.1 W")
        self.assertEqual(meter.fmt(100, "%"), "100%")
        self.assertEqual(meter.project(report(), NOW).ram_percent, 25)

    def test_select_one_card_and_monitor_all_temperatures(self):
        frame = report(cards=[
            card(1, 60, 95, 200), card(0, 80, 47), card(2, 80, 50, 200),
            card(1, 95, 60), card(3, 102), card(-3, 100), None])
        sample = meter.project(frame, NOW)
        self.assertEqual((sample.gpu_index, sample.gpu, sample.gpu_temp, sample.gpu_power),
                         (0, 80, 47, None))
        self.assertEqual(sample.temperatures, {-1: 0, 0: 47, 1: 95, 2: 50})

    def test_thermal_requires_consecutive_distinct_readings_per_sensor(self):
        def heat(seconds, cpu=60, gpu=90):
            stamp = NOW + seconds * 1000
            return meter.project(report(stamp, temperature=cpu, cards=[card(1, 80, gpu)]), stamp)

        muted = meter.HeatAlerts()
        for sec in [0, 4, 8]:
            self.assertFalse(muted.observe(heat(sec)))
        h = meter.HeatAlerts(True)
        self.assertFalse(h.observe(heat(0)))
        self.assertFalse(h.observe(heat(4)))
        self.assertFalse(h.observe(heat(4)))
        self.assertFalse(h.observe(meter.Reading("offline")))
        self.assertFalse(h.observe(heat(8)))
        self.assertFalse(h.observe(heat(12, gpu=None)))
        self.assertFalse(h.observe(heat(16, cpu=90)))
        self.assertFalse(h.observe(heat(20)))
        alert = h.observe(heat(24))
        self.assertIn("GPU 1", alert)
        self.assertNotIn("CPU", alert)
        for sec in [28, 32, 36, 40, 44]:
            self.assertFalse(h.observe(heat(sec, gpu=80 if sec == 32 else 90)))
        for sec in (628, 632):
            self.assertFalse(h.observe(heat(sec)))
        self.assertTrue(h.observe(heat(636)))

    def test_terminal_fallback_and_offline_status(self):
        self.connection.getresponse.side_effect = OSError("private")
        output = io.StringIO()
        with patch.dict(os.environ, {"SSH_CONNECTION": "yes", "DISPLAY": ":9"}), \
                patch.object(meter, "desktop", side_effect=AssertionError("unexpected UI")), \
                contextlib.redirect_stdout(output):
            self.assertEqual(meter.main([]), 1)
        self.assertIn("看板离线", output.getvalue())
        self.assertNotIn("private", output.getvalue())
        self.assertNotIn("\033", output.getvalue())

    def test_optional_tk_can_be_missing(self):
        self.connection.getresponse.side_effect = [Response(HEALTH), Response(report())]
        output = io.StringIO()
        with patch.dict(os.environ, {"DISPLAY": ":9", "SSH_CONNECTION": ""}), \
                patch.dict(sys.modules, {"tkinter": None}), contextlib.redirect_stdout(output):
            self.assertEqual(meter.main([]), 0)
        lines = output.getvalue()
        self.assertIn("CPU", lines)
        self.assertIn("GPU", lines)
        self.assertIn("内存", lines)
        self.assertNotIn("private", lines)


if __name__ == "__main__":
    unittest.main()
