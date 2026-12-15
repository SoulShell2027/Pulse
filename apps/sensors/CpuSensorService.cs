using System;
using System.Diagnostics;
using System.IO.MemoryMappedFiles;
using System.Security.Principal;
using System.ServiceProcess;
using System.Threading;
using LibreHardwareMonitor.Hardware;

namespace Pulse.Sensors;

// SCM runs this optional, CPU-only publisher separately from the web service.
// No command channel, network endpoint or requests from the monitor.
internal sealed class CpuSensorService : ServiceBase
{
    private readonly ManualResetEvent stopping = new(false);
    private Thread? sampler;

    private CpuSensorService()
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
        using var service = new CpuSensorService();
        Run(service);
        return 0;
    }

    protected override void OnStart(string[] args)
    {
        // These are SCM start arguments, never the executable's command line.
        RequestAdditionalTime(120000);
        CpuPrerequisites.Ensure(args);
        var map = CpuSnapshots.Create();
        try
        {
            sampler = new Thread(() => Publish(map)) { IsBackground = true, Name = "Pulse CPU sampler" };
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
        using (var view = map.CreateViewAccessor(0, CpuSnapshots.Capacity, MemoryMappedFileAccess.Write))
        {
            while (!stopping.WaitOne(0))
            {
                var computer = new Computer();
                try
                {
                    computer.Open();
                    computer.IsCpuEnabled = true;
                    do
                    {
                        long at = Stopwatch.GetTimestamp();
                        var frame = new Program.Frame();
                        foreach (var device in computer.Hardware)
                            if (device.HardwareType == HardwareType.Cpu) frame.Visit(device);
                        if (stopping.WaitOne(0) || !CpuSnapshots.Write(view, frame.Sensors, at)) break;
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
                    computer.Close();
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
