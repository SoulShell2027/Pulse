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
// one sample and EOF closes the reader. The optional hardware publisher runs under SCM.
internal static class Program
{
    // Keep the existing wire names for the Go consumer and the hardware publisher.
    internal sealed class Reading
    {
        public string id = "", name = "", device = "", kind = "";
        public float value;
    }

    internal sealed class Frame
    {
        internal readonly List<Reading> Sensors = new();
        internal bool Denied, Partial, CpuTemperature, CpuPower;
        internal Reading? Chipset;
        private readonly Dictionary<string, int> deviceIndices = new();

        internal static bool IsCpu(string id) =>
            id.StartsWith("/intelcpu/", StringComparison.OrdinalIgnoreCase) ||
            id.StartsWith("/amdcpu/", StringComparison.OrdinalIgnoreCase) ||
            id.StartsWith("/cpu/", StringComparison.OrdinalIgnoreCase);

        internal void Add(Reading reading)
        {
            if (IsCpu(reading.id))
            {
                CpuTemperature |= reading.kind == "Temperature";
                CpuPower |= reading.kind == "Power" && reading.value > 0;
            }
            Sensors.Add(reading);
        }

        // Some adapters put a full escaped Windows device instance path in
        // their id. Only publish an in-frame index for these local identifiers.
        private string SensorID(ISensor sensor)
        {
            string id = sensor.Identifier.ToString();
            if (id.Length <= 96 && id.IndexOfAny(new[] { '%', '\\', '#', ':' }) < 0) return id;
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
                // IntelCpu in LHM 0.9.6 substitutes the TSC frequency if
                // IA32_PERF_STATUS can't be read. It exposes Bus Speed only
                // after at least one successful read. Don't present an entire
                // synthetic bank of reference clocks on a restricted host.
                bool hasClock = cpu && (!hardware.Identifier.ToString().StartsWith("/intelcpu/", StringComparison.OrdinalIgnoreCase)
                    || Array.Exists(sensors, s => s.SensorType == SensorType.Clock && s.Index == 0 && s.Value > 0));
                foreach (var sensor in sensors)
                {
                    if (!(hasClock && sensor.SensorType == SensorType.Clock) &&
                        sensor.SensorType is not (SensorType.Temperature or SensorType.Fan or
                        SensorType.Flow or SensorType.Power or SensorType.Voltage)) continue;
                    if (sensor.Value is not float value || float.IsNaN(value) || float.IsInfinity(value)) continue;
                    if (cpu && sensor.SensorType == SensorType.Power &&
                        (!hasPower || (value <= 0 && sensor.Name.StartsWith("CPU Package", StringComparison.Ordinal)))) continue;
                    var reading = new Reading {
                        id = SensorID(sensor), name = sensor.Name,
                        device = hardware.Name.TrimEnd('\0', ' '),
                        kind = sensor.SensorType.ToString(), value = value
                    };
                    if (!HardwareSnapshots.Valid(reading)) continue;
                    if (Sensors.Count == 512) { Partial = true; break; }
                    Add(reading);
                }
                if (hardware.HardwareType == HardwareType.SuperIO)
                    Chipset ??= AsusChipset.Read(hardware);
            }
            catch (Exception ex) { Failed(ex); }
            try { foreach (var child in hardware.SubHardware) Visit(child); }
            catch (Exception ex) { Failed(ex); }
        }

        internal void Failed(Exception ex)
        {
            Partial = true;
            Denied |= ex is UnauthorizedAccessException or SecurityException;
        }
    }

    private static readonly JavaScriptSerializer Json = new();

    // Enable groups independently: an unsupported controller must not hide CPU
    // readings. Leave network counters, utilization and disk I/O to the host.
    internal static Frame OpenDevices(Computer computer, bool extended)
    {
        var init = new Frame();
        computer.Open();
        try { computer.IsCpuEnabled = true; } catch (Exception ex) { init.Failed(ex); }
        try { computer.IsMotherboardEnabled = true; } catch (Exception ex) { init.Failed(ex); }
        try { computer.IsControllerEnabled = true; } catch (Exception ex) { init.Failed(ex); }
        try { computer.IsGpuEnabled = true; } catch (Exception ex) { init.Failed(ex); }
        if (extended)
        {
            try { computer.IsMemoryEnabled = true; } catch (Exception ex) { init.Failed(ex); }
            try { computer.IsStorageEnabled = true; } catch (Exception ex) { init.Failed(ex); }
            try { computer.IsPsuEnabled = true; } catch (Exception ex) { init.Failed(ex); }
            try { computer.IsPowerMonitorEnabled = true; } catch (Exception ex) { init.Failed(ex); }
            try { computer.IsBatteryEnabled = true; } catch (Exception ex) { init.Failed(ex); }
        }
        return init;
    }

    internal static Frame Capture(Computer computer, Frame init)
    {
        var frame = new Frame { Partial = init.Partial, Denied = init.Denied };
        foreach (var hardware in computer.Hardware) frame.Visit(hardware);
        if (frame.Chipset is Reading chip && frame.Sensors.Count < 512 &&
            !frame.Sensors.Exists(s => AsusChipset.AlreadyPresent(s, chip.id))) frame.Add(chip);
        return frame;
    }

    internal static void Serve(StreamWriter output, Func<bool> next)
    {
        using var identity = WindowsIdentity.GetCurrent();
        bool elevated = new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
        bool localService = identity.User?.IsWellKnown(WellKnownSidType.LocalServiceSid) == true;
        Computer? computer = null;
        Frame? init = null;
        try
        {
            do
            {
                // One hardware reader at a time. Fall back to ordinary monitoring
                // if the optional service is absent, stale or restarting.
                var frame = localService ? HardwareSnapshots.Read() : null;
                if (frame == null)
                {
                    computer ??= new Computer();
                    init ??= OpenDevices(computer, extended: elevated);
                    frame = Capture(computer, init);
                }
                else if (computer != null)
                {
                    computer.Close();
                    computer = null;
                    init = null;
                }
                bool partial = frame.Partial || !frame.CpuTemperature || !frame.CpuPower;
                var status = frame.Sensors.Count > 0 ? (partial ? "limited" : "ok")
                    : (frame.Denied || !elevated) ? "limited"
                    : frame.Partial ? "error" : "unavailable";
                output.WriteLine(Json.Serialize(new { status, sensors = frame.Sensors }));
            } while (next());
        }
        finally
        {
            computer?.Close();
        }
    }

    public static int Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--cpu-service") return HardwareSensorService.RunService();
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
