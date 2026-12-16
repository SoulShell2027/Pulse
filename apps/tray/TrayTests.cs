using System;
using System.Globalization;
using System.IO;
using System.Net;
using System.Text;

namespace Pulse.Tray
{
    // This executable links only the data code. No WinForms, browser, service,
    // registry, network, hardware or notification is touched by these tests.
    internal static class TrayTests
    {
        const long Now = 1800000000000;
        static int checks;
        static void Check(bool ok, string message)
        {
            checks++;
            if (!ok) throw new Exception(message);
        }

        static void OptionsTest()
        {
            const string service = "\"C:\\Program Files\\Pulse\\Pulse.exe\" -service -listen 0.0.0.0:9876 -allow 192.0.2.0/24";
            Check(Options.Parse(new string[0], null).Port == 9610, "default");
            Check(Options.Parse(new string[0], service).Port == 9876, "installed service");
            Check(Options.Parse(new string[0], "-service -listen=127.0.0.1:6020").Port == 6020, "loopback");
            Check(Options.Parse(new string[0], "-service -listen 192.0.2.1:9876").Port == 9610, "external hint");
            Check(Options.Parse(new string[0], service + " -listen 0.0.0.0:1234").Port == 9610, "ambiguous hint");
            var selected = Options.Parse(new[] {"-tray", "-port", "65000"}, service);
            Check(selected.Hidden && selected.Address == "http://127.0.0.1:65000/", "explicit preview");
            Check(Options.Parse(new[] {"--port=17"}, null).Port == 17, "equals form");
            foreach (string invalid in new[] {"0", "-1","65536", "65535/", "127.0.0.1:80", "http://example.invalid", " 8000", "8080?next=x"})
                Check(Options.Parse(new[] {"-port", invalid}, service) == null, "rejected port");
            Check(Options.Parse(new[] {"-port", "6000", "-port=6001"}, null) == null, "repeated port");
            var request = LocalApi.Request(selected.Address + "api/health");
            Check(request.Method == "GET" && !request.AllowAutoRedirect && !request.UseDefaultCredentials &&
                request.Proxy == null && request.Timeout < 4000 && request.ReadWriteTimeout < 4000, "request policy");
            foreach (string invalid in new[] {"http://example.invalid/api/health", selected.Address + "api/apps", "http://alice@127.0.0.1/api/health"})
            {
                try { LocalApi.Request(invalid); Check(false, "forbidden endpoint"); }
                catch (InvalidDataException) { Check(true, "blocked"); }
            }
            try { LocalApi.Bounded(new MemoryStream(new byte[21]), 20); Check(false, "unbounded stream"); }
            catch (InvalidDataException) { Check(true, "bounded"); }
        }

        static Reading Poll(string json)
        {
            return LocalApi.Poll(Options.Parse(new string[0], null), delegate(string url, int limit) {
                if (url == "http://127.0.0.1:9610/api/health") return Encoding.UTF8.GetBytes("{\"app\":\"pulse\",\"version\":\"8\"}");
                Check(url == "http://127.0.0.1:9610/api/snapshot?range=5m&gpu=0" && limit <= 4194304, "snapshot URL and limit");
                return Encoding.UTF8.GetBytes(json);
            }, delegate { return Now; });
        }

        static void ProjectionTest()
        {
            const string sample = @"{""live"":{""time"":1800000000000,
                ""system"":{""name"":""private"",""total"":64,""values"":{""cpu"":0.5,""cpuTemp"":0,""cpuPower"":0.02,""ram"":16}},
                ""gpus"":[{""index"":1,""values"":{""gpu"":60,""temp"":88,""power"":301}},
                          {""index"":2,""values"":{""gpu"":95,""temp"":62}}],
                ""processes"":[{""name"":""private""}]},""history"":{""points"":[]}}";
            var value = Poll(sample);
            Check(value.State == Status.Online && value.Time == Now, "valid response");
            Check(value.Cpu == 0.5 && value.CpuTemp == 0 && value.RamPercent == 25, "real zero and GiB");
            Check(value.Gpu == 95 && value.GpuTemp == 62 && value.GpuPower == null && value.CardIndex == 2, "one GPU");
            Check(value.Temperatures[1] == 88 && value.Temperatures[2] == 62, "observe both GPU sensors");
            Check(value.Tooltip.Length <= 63 && !value.Tooltip.Contains("private"), "bounded tooltip");
            Check(Reading.Format(value.CpuPower, " W") == "<0.1 W" && Reading.Format(null," W") == "—", "power precision");
            var missing = Poll(@"{""live"":{""time"":1800000000000,""system"":{""values"":{""cpu"":120,""ram"":0}},""gpus"":null}}");
            Check(missing.State == Status.Online && missing.Cpu == null && missing.Gpu == null && missing.RamPercent == null, "missing");
            var expired = Poll(sample.Replace("1800000000000","1799999980000"));
            Check(expired.State == Status.Stale && expired.Cpu == null && expired.Temperatures.Count == 0, "stale");
            Check(!Reading.Fresh(Now + 6000, Now), "future");
            foreach (string malformed in new[] {"{}", "null", "not JSON", "{\"live\":{\"time\":\"invalid\"}}"})
                Check(Poll(malformed).State == Status.Unrecognized, "bad data");
            int calls = 0;
            var opts = Options.Parse(new string[0], null);
            var other = LocalApi.Poll(opts, delegate { calls++; return Encoding.UTF8.GetBytes("{\"app\":\"other\"}"); }, delegate {return Now;});
            Check(other.State == Status.Unrecognized && calls == 1, "wrong application");
            var offline = LocalApi.Poll(opts, delegate {throw new WebException();}, delegate {return Now;});
            Check(offline.State == Status.Offline && offline.Time == 0 && offline.Gpu == null, "offline");
        }

        static Reading Heat(int seconds, double? cpu, double? gpu)
        {
            var time = Now + seconds*1000L;
            return new Reading(new Frame { Time = time, System = new Machine { Values = new Metrics { CpuTemp = cpu } },
                Cards = new[] { new Card { Index = 2, Values = new Metrics { Temp = gpu } } } }, time);
        }

        static void HeatTest()
        {
            var h = new HeatAlerts();
            Check(!h.Enabled && h.Observe(Heat(0,99,99)) == null, "off by default");
            h.Enable(true);
            Check(h.Observe(Heat(0,86,60)) == null && h.Observe(Heat(4,84,90)) == null &&
                h.Observe(Heat(8,90,81)) == null, "distinct channels");
            Check(h.Observe(Heat(12,90,85)) == null && h.Observe(Heat(12,90,85)) == null, "ignore duplicate");
            Check(h.Observe(new Reading(Status.Offline)) == null && h.Observe(Heat(16,90,85)) == null, "disconnect resets");
            Check(h.Observe(Heat(20,null,85)) == null, "missing reading");
            var warning = h.Observe(Heat(24,90,85));
            Check(warning != null && warning.Contains("GPU 2") && !warning.Contains("CPU"), "three genuine samples");
            Check(h.Observe(Heat(28,null,89)) == null, "latched");
            foreach (int sec in new[] {32,36,40,44}) Check(h.Observe(Heat(sec,null,sec==32?80:95)) == null,"cooldown");
            foreach (int sec in new[] {626,630,634}) Check((h.Observe(Heat(sec,null,90)) != null) == (sec==634), "re-arm after recovery");
            h.Enable(false);
            Check(h.Observe(Heat(638,90,95)) == null, "off");
        }

        static void Main()
        {
            CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo("fr-FR");
            OptionsTest();
            ProjectionTest();
            HeatTest();
            Console.WriteLine("PulseTray: {0} offline assertions passed.", checks);
        }
    }
}
