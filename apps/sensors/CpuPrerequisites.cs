using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Security.Principal;
using System.ServiceProcess;

namespace Pulse.Sensors;

// Only an explicit installer-supplied SCM start argument can provision PawnIO.
// Neither a normal service start nor any dashboard request can initiate setup.
// The digest pins the entire original, Authenticode-signed official installer.
internal static class CpuPrerequisites
{
    private const string SetupSha256 = "1F519A22E47187F70A1379A48CA604981C4FCF694F4E65B734AAA74A9FBA3032";

    internal static void Ensure(string[] args)
    {
        if (args == null || args.Length == 0) return;
        using var identity = WindowsIdentity.GetCurrent();
        if (args.Length != 1 || args[0] != "--install-pawnio" || !identity.IsSystem)
            throw new InvalidOperationException("Invalid CPU service startup options.");

        // An existing driver belongs to the machine administrator. Do not
        // replace it, change its access controls or request a machine restart.
        foreach (var driver in ServiceController.GetDevices())
        {
            using (driver)
                if (string.Equals(driver.ServiceName, "PawnIO", StringComparison.OrdinalIgnoreCase)) return;
        }

        var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "PulseMonitor");
        var folder = Path.Combine(root, "setup");
        var path = Path.Combine(folder, "PawnIO_setup.exe");
        if (!string.Equals(Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory).TrimEnd('\\'),
                           Path.Combine(root, "sensors"), StringComparison.OrdinalIgnoreCase))
            throw new IOException("Unexpected service installation directory.");
        foreach (var item in new[] { root, folder, path })
            if ((File.GetAttributes(item) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Linked setup paths are not supported.");

        using var file = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        using var sha = SHA256.Create();
        if (file.Length != 3410960 || BitConverter.ToString(sha.ComputeHash(file)).Replace("-", "") != SetupSha256)
            throw new IOException("Expected the official PawnIO 2.2.0 installer.");
        using var setup = Process.Start(new ProcessStartInfo
        {
            FileName = path,
            Arguments = "-install -silent",
            WorkingDirectory = folder,
            UseShellExecute = false,
            CreateNoWindow = true
        });
        if (setup == null || !setup.WaitForExit(90000))
            throw new System.TimeoutException("Check the PawnIO installation before retrying.");
        if (setup.ExitCode == 3010)
            throw new InvalidOperationException("Windows requires a restart to complete PawnIO installation.");
        if (setup.ExitCode != 0)
            throw new InvalidOperationException($"PawnIO setup returned {setup.ExitCode}.");
    }
}
