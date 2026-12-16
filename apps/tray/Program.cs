using System;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace Pulse.Tray
{
    internal static class Program
    {
        internal static object ReadSetting(string key, string value)
        {
            try { return Registry.GetValue(key, value, null); }
            catch (System.Security.SecurityException) { return null; }
            catch (UnauthorizedAccessException) { return null; }
            catch (System.IO.IOException) { return null; }
        }

        [STAThread]
        static int Main(string[] args)
        {
            if (!Environment.UserInteractive) return 1;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            string image = ReadSetting(@"HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Services\PulseMonitor", "ImagePath") as string;
            Options options = Options.Parse(args, image);
            if (options == null)
            {
                MessageBox.Show("用法  PulseTray.exe [-port 9610] [-tray]\n端口须为 1 至 65535 的整数。", "Pulse", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 2;
            }
            bool first;
            using (var instance = new Mutex(false, @"Local\Pulse.Tray." + options.Port, out first))
            {
                if (!first)
                {
                    if (!options.Hidden)
                        MessageBox.Show("Pulse 已在通知区域运行。点击它的图标即可显示桌面仪表。", "Pulse", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return 0;
                }
                using (var window = new MeterWindow(options))
                {
                    window.Start();
                    Application.Run();
                }
            }
            return 0;
        }
    }
}
