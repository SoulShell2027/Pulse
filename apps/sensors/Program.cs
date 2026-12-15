using System;
using System.Collections.Generic;
using System.IO;
using System.Security;
using System.Security.Principal;
using System.Text;
using System.Web.Script.Serialization;
using LibreHardwareMonitor.Hardware;

namespace Pulse.Sensors;

// The ordinary monitor child has no socket or controls. Each "read" requests
// one sample and EOF closes the reader. The optional CPU publisher runs under SCM.
internal static class Program
{
    // Keep the existing wire names for the Go consumer and the CPU publisher.
    internal sealed class Reading
    {
        public string id = "", name = "", device = "", kind = "";
        public float value;
    }

    internal sealed class Frame
    {
        internal readonly List<Reading> Sensors = new();
        internal bool Denied, Partial, CpuTemperature, CpuPower;
        private readonly Dictionary<string, int> deviceIndices = new();

        internal void MergeCpu(Reading[] readings)
        {
            if (readings.Length == 0) return;
            var ids = new HashSet<string>(StringComparer.Ordinal);
            foreach (var s in readings)
            {
                ids.Add(s.id);
                CpuTemperature |= s.kind == "Temperature";
                CpuPower |= s.kind == "Power" && s.value > 0;
            }
            // Prefer the fresh CPU samples. Keep other local sensors and any
            // local CPU channel missing from this particular service frame.
            Sensors.RemoveAll(s => ids.Contains(s.id));
            Sensors.InsertRange(0, readings);
            if (Sensors.Count > 512)
            {
                Sensors.RemoveRange(512, Sensors.Count - 512);
                Partial = true;
            }
        }

        // Some adapters put a full escaped Windows device instance path in
        // their id. Only publish an in-frame index for these local identifiers.
        private string SensorID(ISensor sensor)
        {
            string id = sensor.Identifier.ToString();
            if (id.Length <= 96 && id.IndexOfAny(new[] { '%', '\\', '#' }) < 0) return id;
            string key = sensor.Hardware.Identifier.ToString();
            if (!deviceIndices.TryGetValue(key, out int index)) deviceIndices[key] = index = deviceIndices.Count;
            return $"/device/{index}/{sensor.SensorType}/{sensor.Index}";
        }

        internal void Visit(IHardware hardware)
        {
            try
            {
                hardware.Update();
                var sensors = hardware.Sensors;
                // With no low-level access some CPUs return a block of all-zero
                // power counters. Keep real zeroes (e.g. a sleeping iGPU) when
                // other domains are live, but never report a running CPU at 0 W.
                bool cpu = hardware.HardwareType == HardwareType.Cpu;
                bool hasPower = !cpu || Array.Exists(sensors, s => s.SensorType == SensorType.Power && s.Value > 0);
                foreach (var sensor in sensors)
                {
                    if (sensor.SensorType is not (SensorType.Temperature or SensorType.Fan or
                        SensorType.Flow or SensorType.Power or SensorType.Voltage)) continue;
                    if (sensor.Value is not float value || float.IsNaN(value) || float.IsInfinity(value)) continue;
                    // A margin to the thermal limit is not a temperature reading.
                    if (sensor.Name.IndexOf("TjMax", StringComparison.OrdinalIgnoreCase) >= 0) continue;
                    if (Sensors.Count == 512) { Partial = true; break; }
                    if (cpu && sensor.SensorType == SensorType.Power &&
                        (!hasPower || (value <= 0 && sensor.Name.StartsWith("CPU Package", StringComparison.Ordinal)))) continue;
                    if (cpu)
                    {
                        CpuTemperature |= sensor.SensorType == SensorType.Temperature;
                        CpuPower |= sensor.SensorType == SensorType.Power;
                    }
                    Sensors.Add(new Reading {
                        id = SensorID(sensor), name = sensor.Name,
                        device = hardware.Name, kind = sensor.SensorType.ToString(), value = value
                    });
                }
            }
            catch (Exception ex) { Failed(ex); }
            foreach (var child in hardware.SubHardware) Visit(child);
        }

        internal void Failed(Exception ex)
        {
            Partial = true;
            Denied |= ex is UnauthorizedAccessException or SecurityException;
        }
    }

    private static readonly JavaScriptSerializer Json = new();

    internal static void Serve(StreamWriter output, Func<bool> next)
    {
        var computer = new Computer();
        var init = new Frame();
        bool opened = false;
        try
        {
            // Enable each family separately. A failing controller must not
            // suppress CPU readings. GPU probes can add memory/junction and
            // individual fan sensors. NVML remains the main GPU data source.
            computer.Open();
            opened = true;
            try { computer.IsCpuEnabled = true; } catch (Exception ex) { init.Failed(ex); }
            try { computer.IsMotherboardEnabled = true; } catch (Exception ex) { init.Failed(ex); }
            try { computer.IsControllerEnabled = true; } catch (Exception ex) { init.Failed(ex); }
            try { computer.IsGpuEnabled = true; } catch (Exception ex) { init.Failed(ex); }
            using var identity = WindowsIdentity.GetCurrent();
            bool elevated = new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
            bool localService = identity.User?.IsWellKnown(WellKnownSidType.LocalServiceSid) == true;
            do
            {
                var frame = new Frame();
                foreach (var hardware in computer.Hardware) frame.Visit(hardware);
                if (localService) frame.MergeCpu(CpuSnapshots.Read());
                bool partial = init.Partial || frame.Partial || !frame.CpuTemperature || !frame.CpuPower;
                var status = frame.Sensors.Count > 0 ? (partial ? "limited" : "ok")
                    : (init.Denied || frame.Denied || !elevated) ? "limited"
                    : (init.Partial || frame.Partial) ? "error" : "unavailable";
                output.WriteLine(Json.Serialize(new { status, sensors = frame.Sensors }));
            } while (next());
        }
        finally
        {
            if (opened) computer.Close();
        }
    }

    public static int Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--cpu-service") return CpuSensorService.RunService();
        if (args.Length == 2 && args[0] == "--publish") return LocalReader.Publish(args[1]);
        if (args.Length > 1 || (args.Length == 1 && args[0] != "--request-admin")) return 2;
        if (!Console.IsInputRedirected || !Console.IsOutputRedirected) return 2;
        using var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
        Console.SetOut(TextWriter.Null); // keep any library diagnostics off the pipe
        try
        {
            if (Console.ReadLine() != "read") return 0;
            if (args.Length == 1 && LocalReader.Request(output)) return 0;
            Serve(output, () => Console.ReadLine() == "read");
            return 0;
        }
        catch (IOException) { return 1; }
        catch (Exception)
        {
            try { output.WriteLine("{\"status\":\"error\",\"sensors\":[]}"); } catch (IOException) { }
            return 1;
        }
    }
}
