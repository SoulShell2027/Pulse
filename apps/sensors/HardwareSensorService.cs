using System;
using System.Diagnostics;
using System.IO.MemoryMappedFiles;
using System.Security.Principal;
using System.ServiceProcess;
using System.Threading;
using LibreHardwareMonitor.Hardware;

namespace Pulse.Sensors;

// This optional publisher runs separately from the web service. Retain the
// registered 4.2.1 service name and executable arguments across upgrades.
// No command channel, network endpoint or requests from the monitor.
internal sealed class HardwareSensorService : ServiceBase
{
    private readonly ManualResetEvent stopping = new(false);
    private Thread? sampler;

    private HardwareSensorService()
    {
        ServiceName = "PulseCpuSensors";
        AutoLog = false;
        CanShutdown = true;
    }

    internal static int RunService()
    {
        using var identity = WindowsIdentity.GetCurrent();
        if (!identity.IsSystem || Environment.UserInteractive || Process.GetCurrentProcess().SessionId != 0)
            return 2;
        Console.SetOut(System.IO.TextWriter.Null);
        using var service = new HardwareSensorService();
        Run(service);
        return 0;
    }

    protected override void OnStart(string[] args)
    {
        // These are SCM start arguments, never the executable's command line.
        RequestAdditionalTime(120000);
        CpuPrerequisites.Ensure(args);
        var map = HardwareSnapshots.Create();
        try
        {
            sampler = new Thread(() => Publish(map)) { IsBackground = true, Name = "Pulse hardware sampler" };
            sampler.Start();
        }
        catch
        {
            map.Dispose();
            throw;
        }
    }

    private void Publish(MemoryMappedFile map)
    {
        using (map)
        using (var view = map.CreateViewAccessor(0, HardwareSnapshots.Capacity, MemoryMappedFileAccess.Write))
        {
            while (!stopping.WaitOne(0))
            {
                var computer = new Computer();
                try
                {
                    var init = Program.OpenDevices(computer, extended: true);
                    do
                    {
                        var frame = Program.Capture(computer, init);
                        if (stopping.WaitOne(0) ||
                            !HardwareSnapshots.Write(view, frame, Stopwatch.GetTimestamp())) break;
                    } while (!stopping.WaitOne(1000));
                }
                catch (Exception)
                {
                    // A driver may still be initializing at boot. Invalidate
                    // the previous sample before retrying device discovery.
                }
                finally
                {
                    view.Write(0, 0L);
                    try { computer.Close(); } catch (Exception) { /* Retry discovery. */ }
                }
                if (stopping.WaitOne(15000)) break;
            }
        }
    }

    protected override void OnStop()
    {
        stopping.Set();
        sampler?.Join(4000);
    }

    protected override void OnShutdown() => OnStop();
}
