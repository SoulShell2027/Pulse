using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

namespace Pulse.Sensors;

// Optional, single-session UAC consent. The elevated reader never listens for
// connections, accepts file paths or runs the dashboard. Its only input from
// the local relay is one fixed byte requesting the next snapshot.
internal static class LocalReader
{
    private const int ReadFrame = 1;

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetNamedPipeClientProcessId(SafePipeHandle pipe, out int id);

    internal static bool Request(StreamWriter output)
    {
        bool started = false;
        try
        {
            using var identity = WindowsIdentity.GetCurrent();
            if (new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator)) return false;
            string key = Guid.NewGuid().ToString("N");
            var acl = new PipeSecurity();
            acl.SetAccessRuleProtection(true, false);
            acl.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null),
                PipeAccessRights.FullControl, AccessControlType.Deny));
            acl.AddAccessRule(new PipeAccessRule(identity.User!, PipeAccessRights.FullControl, AccessControlType.Allow));
            using var server = new NamedPipeServerStream("Pulse.Sensors." + key, PipeDirection.InOut, 1,
                PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 4096, 4096, acl);
            string exe = Assembly.GetExecutingAssembly().Location;
            using var child = Process.Start(new ProcessStartInfo {
                FileName = exe, WorkingDirectory = Path.GetDirectoryName(exe),
                Arguments = "--publish " + key, Verb = "runas", UseShellExecute = true,
                WindowStyle = ProcessWindowStyle.Hidden
            });
            if (child == null) return false;
            var wait = server.BeginWaitForConnection(null, null);
            if (!wait.AsyncWaitHandle.WaitOne(5000)) return false;
            server.EndWaitForConnection(wait);
            if (!GetNamedPipeClientProcessId(server.SafePipeHandle, out int pid) || child.Id != pid) return false;
            using var response = new StreamReader(server, Encoding.UTF8, false, 4096, leaveOpen: true);
            do
            {
                server.WriteByte(ReadFrame);
                server.Flush();
                var line = response.ReadLine();
                if (line == null) return false;
                output.WriteLine(line);
                started = true;
            } while (Console.ReadLine() == "read");
            return true;
        }
        catch (Exception e) when (e is Win32Exception or UnauthorizedAccessException or IOException or InvalidOperationException)
        {
            // Cancellation, a different UAC account or a disconnected helper
            // must not cause another prompt. The normal read path still works.
            if (started) throw new IOException("Sensor relay stopped.", e);
            return false;
        }
    }

    internal static int Publish(string key)
    {
        if (!Guid.TryParseExact(key, "N", out _)) return 2;
        try
        {
            using var watchdog = new Timer(_ => Environment.Exit(1), null, 20000, Timeout.Infinite);
            using var client = new NamedPipeClientStream(".", "Pulse.Sensors." + key, PipeDirection.InOut,
                PipeOptions.None, TokenImpersonationLevel.Anonymous);
            client.Connect(3500);
            using var output = new StreamWriter(client, new UTF8Encoding(false), 4096, leaveOpen: true) { AutoFlush = true };
            if (client.ReadByte() != ReadFrame) return 2;
            Program.Serve(output, () =>
            {
                watchdog.Change(12000, Timeout.Infinite);
                return client.ReadByte() == ReadFrame;
            });
            return 0;
        }
        catch (Exception) { return 1; }
    }
}
