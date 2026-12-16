using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text.RegularExpressions;

namespace Pulse.Tray
{
    internal sealed class Options
    {
        internal const int DefaultPort = 9610;
        internal int Port;
        internal bool Hidden;
        internal string Address { get { return "http://127.0.0.1:" + Port.ToString(CultureInfo.InvariantCulture) + "/"; } }

        static int PortNumber(string s)
        {
            int port;
            return s != null && s.Length <= 5 && Int32.TryParse(s, NumberStyles.None, CultureInfo.InvariantCulture, out port)
                && port > 0 && port <= 65535 ? port : 0;
        }

        static int InstalledPort(string image)
        {
            // This is a read-only hint, never a command to execute or a host to contact.
            if (String.IsNullOrEmpty(image) || image.Length > 8192 ||
                !Regex.IsMatch(image, @"(?<!\S)-service(?=\s|$)")) return 0;
            var listen = Regex.Matches(image, @"(?<!\S)-listen(?:\s+|=)(?:0\.0\.0\.0|127\.0\.0\.1):([0-9]{1,5})(?=\s|$)");
            return listen.Count == 1 ? PortNumber(listen[0].Groups[1].Value) : 0;
        }

        internal static Options Parse(string[] args, string image)
        {
            int port = 0;
            bool hidden = false;
            for (int i = 0; i < args.Length; i++)
            {
                string arg = args[i];
                if (arg == "-tray" || arg == "--tray") { hidden = true; continue; }
                if (port != 0) return null;
                if ((arg == "-port" || arg == "--port") && i + 1 < args.Length) port = PortNumber(args[++i]);
                else if (arg.StartsWith("-port=", StringComparison.Ordinal) || arg.StartsWith("--port=", StringComparison.Ordinal))
                    port = PortNumber(arg.Substring(arg.IndexOf('=') + 1));
                if (port == 0) return null;
            }
            if (port == 0) port = InstalledPort(image);
            return new Options { Port = port == 0 ? DefaultPort : port, Hidden = hidden };
        }
    }

    // Only the fields used on the desktop are deserialized. Nothing is persisted.
    [DataContract] internal sealed class Health
    {
        [DataMember(Name = "app")] public string App { get; set; }
        [DataMember(Name = "version")] public string Version { get; set; }
    }
    [DataContract] internal sealed class Report
    {
        [DataMember(Name = "live")] public Frame Live { get; set; }
    }
    [DataContract] internal sealed class Frame
    {
        [DataMember(Name = "time")] public long Time { get; set; }
        [DataMember(Name = "system")] public Machine System { get; set; }
        [DataMember(Name = "gpus")] public Card[] Cards { get; set; }
    }
    [DataContract] internal sealed class Machine
    {
        [DataMember(Name = "total")] public double? Total { get; set; }
        [DataMember(Name = "values")] public Metrics Values { get; set; }
    }
    [DataContract] internal sealed class Card
    {
        [DataMember(Name = "index")] public int? Index { get; set; }
        [DataMember(Name = "values")] public Metrics Values { get; set; }
    }
    [DataContract] internal sealed class Metrics
    {
        [DataMember(Name = "cpu")] public double? Cpu { get; set; }
        [DataMember(Name = "cpuTemp")] public double? CpuTemp { get; set; }
        [DataMember(Name = "cpuPower")] public double? CpuPower { get; set; }
        [DataMember(Name = "ram")] public double? Ram { get; set; }
        [DataMember(Name = "gpu")] public double? Gpu { get; set; }
        [DataMember(Name = "temp")] public double? Temp { get; set; }
        [DataMember(Name = "power")] public double? Power { get; set; }
    }

    internal enum Status { Starting, Online, Stale, Offline, Unrecognized }

    internal sealed class Reading
    {
        internal readonly Status State;
        internal readonly long Time;
        internal readonly double? Cpu, CpuTemp, CpuPower, Gpu, GpuTemp, GpuPower, Ram, Total, RamPercent;
        internal readonly int? CardIndex;
        internal readonly Dictionary<int, double> Temperatures = new Dictionary<int, double>();

        internal Reading(Status state) { State = state; }

        static double? Range(double? number, double low, double high)
        {
            return number >= low && number <= high ? number : null;
        }

        internal static bool Fresh(long stamp, long now)
        {
            return stamp > 0 && stamp >= now - 15000 && stamp <= now + 5000;
        }

        internal Reading(Frame sample, long now)
        {
            if (sample == null || sample.Time <= 0 || sample.System == null || sample.System.Values == null)
            {
                State = Status.Unrecognized;
                return;
            }
            if (!Fresh(sample.Time, now)) { State = Status.Stale; return; }
            State = Status.Online;
            Time = sample.Time;
            var v = sample.System.Values;
            Cpu = Range(v.Cpu, 0, 100);
            CpuTemp = Range(v.CpuTemp, -40, 160);
            CpuPower = Range(v.CpuPower, 0, 100000);
            if (CpuTemp.HasValue) Temperatures[-1] = CpuTemp.Value;
            Total = Range(sample.System.Total, 0.01, 10000000);
            if (Total.HasValue)
            {
                Ram = Range(v.Ram, 0, Total.Value);
                RamPercent = Ram * 100 / Total;
            }

            // Select one actual GPU, keeping its load, temperature and watts together.
            var seen = new HashSet<int>();
            foreach (var card in sample.Cards ?? new Card[0])
            {
                if (card == null || !card.Index.HasValue || card.Index < 0 || card.Index > 31 ||
                    card.Values == null || !seen.Add(card.Index.Value)) continue;
                var load = Range(card.Values.Gpu, 0, 100);
                var temp = Range(card.Values.Temp, -40, 160);
                if (temp.HasValue) Temperatures[card.Index.Value] = temp.Value;
                if (!CardIndex.HasValue || (load ?? -1) > (Gpu ?? -1) ||
                    (load == Gpu && card.Index < CardIndex))
                {
                    CardIndex = card.Index;
                    Gpu = load;
                    GpuTemp = temp;
                    GpuPower = Range(card.Values.Power, 0, 100000);
                }
            }
        }

        internal string Label
        {
            get
            {
                switch (State)
                {
                    case Status.Online: return "实时";
                    case Status.Starting: return "正在连接";
                    case Status.Stale: return "采样已过期";
                    case Status.Unrecognized: return "未识别到 Pulse";
                    default: return "看板离线";
                }
            }
        }

        internal static string Format(double? v, string unit)
        {
            if (!v.HasValue) return "—";
            if (v > 0 && v < 0.1) return "<0.1" + unit;
            return v.Value.ToString("0.#", CultureInfo.InvariantCulture) + unit;
        }

        internal string Tooltip
        {
            get
            {
                return State == Status.Online
                    ? "Pulse · CPU " + Format(Cpu, "%") + " · GPU " + Format(Gpu, "%") + " · 内存 " + Format(RamPercent, "%")
                    : "Pulse · " + Label;
            }
        }
    }

    internal static class LocalApi
    {
        const int MaxBytes = 4 * 1024 * 1024;

        internal static byte[] Bounded(Stream stream, int limit)
        {
            using (var data = new MemoryStream())
            {
                byte[] buffer = new byte[8192];
                int n;
                while ((n = stream.Read(buffer, 0, buffer.Length)) > 0)
                {
                    if (data.Length + n > limit) throw new InvalidDataException();
                    data.Write(buffer, 0, n);
                }
                return data.ToArray();
            }
        }

        internal static HttpWebRequest Request(string url)
        {
            var uri = new Uri(url, UriKind.Absolute);
            if (uri.Scheme != "http" || uri.Host != "127.0.0.1" || uri.UserInfo.Length != 0 ||
                uri.Fragment.Length != 0 || (uri.PathAndQuery != "/api/health" && uri.PathAndQuery != "/api/snapshot?range=5m&gpu=0"))
                throw new InvalidDataException();
            var request = (HttpWebRequest)WebRequest.Create(uri);
            request.Method = "GET";
            request.Proxy = null;
            request.AllowAutoRedirect = false;
            request.UseDefaultCredentials = false;
            request.Timeout = 2000;
            request.ReadWriteTimeout = 2000;
            return request;
        }

        internal static byte[] Download(string url, int limit)
        {
            var request = Request(url);
            using (var deadline = new System.Threading.Timer(delegate { request.Abort(); }, null, 3500, System.Threading.Timeout.Infinite))
            using (var response = (HttpWebResponse)request.GetResponse())
            {
                if (response.StatusCode != HttpStatusCode.OK || response.ContentLength > limit ||
                    String.IsNullOrEmpty(response.ContentType) || !response.ContentType.StartsWith("application/json", StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException();
                using (var body = response.GetResponseStream()) return Bounded(body, limit);
            }
        }

        static T Decode<T>(byte[] bytes)
        {
            using (var input = new MemoryStream(bytes))
                return (T)new DataContractJsonSerializer(typeof(T)).ReadObject(input);
        }

        internal static Reading Poll(Options options, Func<string,int,byte[]> get, Func<long> now)
        {
            try
            {
                var health = Decode<Health>(get(options.Address + "api/health", 2048));
                if (health == null || health.App != "pulse" || String.IsNullOrWhiteSpace(health.Version))
                    return new Reading(Status.Unrecognized);
                var report = Decode<Report>(get(options.Address + "api/snapshot?range=5m&gpu=0", MaxBytes));
                return new Reading(report == null ? null : report.Live, now());
            }
            catch (WebException ex)
            {
                if (ex.Response != null) ex.Response.Close();
                return new Reading(Status.Offline);
            }
            catch (IOException) { return new Reading(Status.Offline); }
            catch (InvalidDataException) { return new Reading(Status.Unrecognized); }
            catch (SerializationException) { return new Reading(Status.Unrecognized); }
            catch (System.Xml.XmlException) { return new Reading(Status.Unrecognized); }
            catch (FormatException) { return new Reading(Status.Unrecognized); }
            catch (OverflowException) { return new Reading(Status.Unrecognized); }
        }
    }

    internal sealed class HeatAlerts
    {
        sealed class Channel
        {
            public int Count;
            public long Last;
            public long Warned;
            public bool Active;
        }
        readonly Dictionary<int, Channel> channels = new Dictionary<int, Channel>();
        internal bool Enabled { get; private set; }

        internal void Enable(bool enabled)
        {
            channels.Clear();
            Enabled = enabled;
        }

        // Three distinct readings on the same sensor. Require recovery and a
        // ten-minute cooldown before warning again. A missing sample breaks a run.
        internal string Observe(Reading reading)
        {
            if (!Enabled) return null;
            var alerts = new List<string>();
            foreach (var entry in channels)
                if (!reading.Temperatures.ContainsKey(entry.Key)) entry.Value.Count = 0;
            foreach (var item in reading.Temperatures)
            {
                Channel c;
                if (!channels.TryGetValue(item.Key, out c)) channels[item.Key] = c = new Channel();
                if (reading.Time <= c.Last) continue;
                if (reading.Time - c.Last > 12000) c.Count = 0;
                c.Last = reading.Time;
                if (item.Value <= 80) c.Active = false;
                c.Count = item.Value >= 85 ? Math.Min(c.Count + 1, 3) : 0;
                if (c.Count < 3 || c.Active || (c.Warned != 0 && reading.Time - c.Warned < 600000)) continue;
                c.Active = true;
                c.Warned = reading.Time;
                string label = item.Key < 0 ? "CPU" : "GPU " + item.Key;
                alerts.Add(label + " " + Reading.Format(item.Value, " °C"));
            }
            if (alerts.Count == 0) return null;
            return String.Join("、", alerts.GetRange(0, Math.Min(alerts.Count, 3)).ToArray())
                + (alerts.Count > 3 ? " 等" : "") + "，连续 3 次读数达到 85 °C。";
        }
    }
}
