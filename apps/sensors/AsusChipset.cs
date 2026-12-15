using System;
using System.Reflection;
using LibreHardwareMonitor.Hardware;
using Microsoft.Win32;

namespace Pulse.Sensors;

// The generic LHM board profile publishes only temperatures 0–6. Nct677X
// already sampled the PCH along with them. Never initiate another update.
internal static class AsusChipset
{
    private const string Prime = "/lpc/nct6701d/0";
    private const string Strix = "/lpc/nct6798d/0";
    private const string Source = "PCH_CHIP_TEMP";
    private const BindingFlags Private = BindingFlags.Instance | BindingFlags.NonPublic;
    private static readonly Lazy<string?> Expected = new(Detect);

    private static string? Match(string? maker, string? model)
    {
        if (maker?.Trim().ToUpperInvariant() is not ("ASUSTEK COMPUTER INC." or "ASUSTEK COMPUTER INC" or "ASUS"))
            return null;
        return model?.Trim().ToUpperInvariant() switch
        {
            "PRIME Z890-P WIFI" => Prime,
            "ROG STRIX Z790-A GAMING WIFI S" => Strix,
            _ => null
        };
    }

    private static string? Detect()
    {
        using var bios = Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\BIOS");
        return Match(bios?.GetValue("BaseBoardManufacturer") as string, bios?.GetValue("BaseBoardProduct") as string);
    }

    internal static Program.Reading? Read(IHardware hardware)
    {
        try
        {
            if (Expected.Value is not string id || hardware.Identifier.ToString() != id) return null;
            var controller = hardware.GetType().GetField("_superIO", Private)?.GetValue(hardware);
            return Cached(id, controller);
        }
        catch (Exception)
        {
            // Registry restrictions or library layout changes affect only this optional reading.
            return null;
        }
    }

    private static Program.Reading? Cached(string id, object? controller)
    {
        var library = typeof(Computer).Assembly;
        var type = controller?.GetType();
        if (type == null || type != library.GetType("LibreHardwareMonitor.Hardware.Motherboard.Lpc.Nct677X") ||
            library.GetName().Version != new Version(0, 9, 6, 0)) return null;

        // v0.9.6 Nct677X.cs uses separate source tables for these two chips.
        // Exclude PCH_CPU_TEMP, PCH_CHIP_CPU_MAX_TEMP and all AUXTIN inputs.
        string? chip = type.GetProperty("Chip")?.GetValue(controller)?.ToString();
        int index = (id, chip) switch
        {
            (Prime, "NCT6701D") => 10,
            (Strix, "NCT6798D") => 13,
            _ => -1
        };
        if (index < 0 || type.GetField("_temperaturesSource", Private)?.GetValue(controller) is not Array sources ||
            index >= sources.Length || sources.GetValue(index) is not object entry ||
            entry.GetType().GetField("Source")?.GetValue(entry) is not Enum source ||
            source.GetType() != type.GetNestedType("SourceNct67Xxd", BindingFlags.NonPublic) || source.ToString() != Source ||
            type.GetProperty("Temperatures")?.GetValue(controller) is not float?[] values ||
            values.Length != sources.Length || values[index] is not (> 0 and <= 125)) return null;

        return new Program.Reading {
            id = id + "/temperature/" + index, device = "Nuvoton " + chip,
            kind = "Temperature", name = Source, value = values[index].GetValueOrDefault()
        };
    }

    internal static bool AlreadyPresent(Program.Reading current, string id) =>
        current.id == id || (current.kind == "Temperature" &&
            current.name.Trim().ToUpperInvariant() is "PCH" or "PCH TEMPERATURE" or "CHIPSET" or "CHIPSET TEMPERATURE" or Source);
}
