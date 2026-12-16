using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace Pulse.Sensors;

// One pagefile-backed snapshot. The only writer is SYSTEM. The monitor opens
// a fresh read-only handle per sample, so a service restart recreates the map.
internal static class HardwareSnapshots
{
    private const string MapName = @"Global\PulseMonitor.Hardware.v1";
    internal const int Capacity = 256 * 1024;
    private const int Header = sizeof(long) + sizeof(int) * 2;
    private const MemoryMappedFileRights ReadOnly =
        MemoryMappedFileRights.Read | MemoryMappedFileRights.ReadPermissions;
    private static readonly SecurityIdentifier SystemSid = new(WellKnownSidType.LocalSystemSid, null);
    private static readonly UTF8Encoding Utf8 = new(false, true);
    private static readonly JavaScriptSerializer Json = new() { MaxJsonLength = Capacity, RecursionLimit = 5 };
    private static long lastRead;

    internal static MemoryMappedFile Create()
    {
        var monitor = new NTAccount(@"NT SERVICE\PulseMonitor").Translate(typeof(SecurityIdentifier));
        var acl = new MemoryMappedFileSecurity();
        acl.SetOwner(SystemSid);
        acl.SetAccessRuleProtection(true, false);
        acl.AddAccessRule(new AccessRule<MemoryMappedFileRights>(SystemSid, MemoryMappedFileRights.FullControl, AccessControlType.Allow));
        acl.AddAccessRule(new AccessRule<MemoryMappedFileRights>(monitor, ReadOnly, AccessControlType.Allow));
        // Never attach a privileged writer to an existing named object.
        return MemoryMappedFile.CreateNew(MapName, Capacity, MemoryMappedFileAccess.ReadWrite,
            MemoryMappedFileOptions.None, acl, HandleInheritability.None);
    }

    // LibreHardwareMonitor exposes DIMM and NVMe alarm limits and sensor
    // resolution as temperatures alongside the actual live measurements.
    private static bool TemperatureMetadata(string name) =>
        name.IndexOf("TjMax", StringComparison.OrdinalIgnoreCase) >= 0 ||
        name.EndsWith(" Limit", StringComparison.OrdinalIgnoreCase) ||
        name.EndsWith(" Resolution", StringComparison.OrdinalIgnoreCase) ||
        name.IndexOf("Threshold", StringComparison.OrdinalIgnoreCase) >= 0 ||
        name.Equals("Warning Temperature", StringComparison.OrdinalIgnoreCase) ||
        name.Equals("Critical Temperature", StringComparison.OrdinalIgnoreCase);

    internal static bool Valid(Program.Reading r)
    {
        if (r == null || string.IsNullOrEmpty(r.id) || r.id.Length > 96 ||
            string.IsNullOrWhiteSpace(r.name) || r.name.Length > 256 || r.name.IndexOf('\0') >= 0 ||
            string.IsNullOrWhiteSpace(r.device) || r.device.Length > 256 || r.device.IndexOf('\0') >= 0 ||
            float.IsNaN(r.value) || float.IsInfinity(r.value)) return false;
        if (r.id[0] != '/' || r.id.IndexOfAny(new[] { '%', '\\', '#', ':', '\n', '\r', '\0' }) >= 0)
            return false;
        return r.kind switch
        {
            "Temperature" => r.value >= -100 && r.value <= 200 && !TemperatureMetadata(r.name),
            "Power" => r.value >= 0 && (r.value > 0 || !Program.Frame.IsCpu(r.id) ||
                !r.name.StartsWith("CPU Package", StringComparison.Ordinal)),
            "Fan" or "Flow" => r.value >= 0,
            "Clock" => Program.Frame.IsCpu(r.id) && r.value > 0 && r.value <= 20000,
            "Voltage" => true,
            _ => false
        };
    }

    // Aligned 64-bit accesses on x64. The monotonic timestamp doubles as
    // the commit marker. Zero denotes a write in progress or a stopped publisher.
    internal static bool Write(MemoryMappedViewAccessor view, Program.Frame frame, long at)
    {
        var sensors = frame.Sensors;
        var seen = new HashSet<string>(StringComparer.Ordinal);
        if (sensors.RemoveAll(r => !Valid(r) || !seen.Add(r.id)) > 0) frame.Partial = true;
        if (sensors.Count == 0 || sensors.Count > 512) return false;
        byte[] data = Utf8.GetBytes(Json.Serialize(sensors));
        if (data.Length > Capacity - Header) return false;
        view.Write(0, 0L);
        Thread.MemoryBarrier();
        view.Write(sizeof(long), data.Length);
        view.Write(sizeof(long) + sizeof(int), frame.Partial ? 1 : 0);
        view.WriteArray(Header, data, 0, data.Length);
        Thread.MemoryBarrier();
        view.Write(0, at);
        return true;
    }

    internal static Program.Frame? Read()
    {
        try
        {
            using var map = MemoryMappedFile.OpenExisting(MapName, ReadOnly, HandleInheritability.None);
            if (!SystemSid.Equals(map.GetAccessControl().GetOwner(typeof(SecurityIdentifier))))
                return null;
            using var view = map.CreateViewAccessor(0, Capacity, MemoryMappedFileAccess.Read);
            return ReadFrame(view);
        }
        catch (Exception)
        {
            // The companion service is optional. Never suppress ordinary
            // hardware monitoring if it is absent, inaccessible or unhealthy.
            return null;
        }
    }

    private static Program.Frame? ReadFrame(MemoryMappedViewAccessor view)
    {
        long at = view.ReadInt64(0);
        Thread.MemoryBarrier();
        long now = Stopwatch.GetTimestamp();
        if (at <= lastRead || at > now || now - at > 5 * Stopwatch.Frequency)
            return null;
        int size = view.ReadInt32(sizeof(long));
        int flags = view.ReadInt32(sizeof(long) + sizeof(int));
        if (size <= 0 || size > Capacity - Header || (flags != 0 && flags != 1)) return null;
        var data = new byte[size];
        if (view.ReadArray(Header, data, 0, size) != size) return null;
        Thread.MemoryBarrier();
        if (at != view.ReadInt64(0)) return null;
        Program.Reading[] rows;
        try { rows = Json.Deserialize<Program.Reading[]>(Utf8.GetString(data)); }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException)
        {
            return null;
        }
        var seen = new HashSet<string>(StringComparer.Ordinal);
        if (rows == null || rows.Length == 0 || rows.Length > 512 || Array.Exists(rows, r => !Valid(r) || !seen.Add(r.id)))
            return null;
        var frame = new Program.Frame { Partial = flags == 1 };
        foreach (var r in rows) frame.Add(r);
        lastRead = at;
        return frame;
    }
}
