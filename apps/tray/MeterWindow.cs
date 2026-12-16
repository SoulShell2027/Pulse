using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace Pulse.Tray
{
    internal sealed class MeterWindow : Form
    {
        const int MeterWidth = 368, MeterHeight = 286;
        readonly Options options;
        readonly NotifyIcon tray = new NotifyIcon();
        readonly ContextMenuStrip menu = new ContextMenuStrip();
        readonly ToolStripMenuItem open = new ToolStripMenuItem("打开看板");
        readonly Button primary = new Button(), hide = new Button(), more = new Button();
        readonly Timer tick = new Timer { Interval = 1000 };
        readonly Timer tween = new Timer { Interval = 30 };
        readonly HeatAlerts alerts = new HeatAlerts();
        readonly Icon logo;
        Reading sample = new Reading(Status.Starting), previous;
        bool busy, quitting, dark;
        long next;
        int animationStart;
        float scale = 1;
        Color ink, secondary, surface, accent, track, warm, blue;
        Font buttonFont;

        [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr hwnd);
        [DllImport("user32.dll")] static extern bool ReleaseCapture();
        [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hwnd, int message, IntPtr w, IntPtr l);
        [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
        [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }

        internal MeterWindow(Options options)
        {
            this.options = options;
            Text = "Pulse 桌面仪表";
            AccessibleName = Text;
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            DoubleBuffered = true;
            logo = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? (Icon)SystemIcons.Application.Clone();
            Icon = logo;
            AddButton(primary, "重试", "打开看板或重新连接", delegate { if (open.Enabled) OpenDashboard(); else RefreshSample(); });
            AddButton(more, "菜单", "托盘菜单", delegate { ShowMenu(); });
            AddButton(hide, "隐藏", "隐藏到通知区域", delegate { Hide(); });
            AcceptButton = primary;

            open.Enabled = false;
            open.Click += delegate { OpenDashboard(); };
            menu.Items.Add(open);
            menu.Items.Add("显示桌面仪表", null, delegate { Reveal(); });
            var pin = new ToolStripMenuItem("保持置顶") { CheckOnClick = true };
            pin.CheckedChanged += delegate { TopMost = pin.Checked; };
            menu.Items.Add(pin);
            var heat = new ToolStripMenuItem("高温提醒 · 连续 3 次 ≥ 85 °C") { CheckOnClick = true };
            heat.CheckedChanged += delegate { alerts.Enable(heat.Checked); };
            menu.Items.Add(heat);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出托盘", null, delegate { quitting = true; Close(); });
            tray.Icon = logo;
            tray.Text = sample.Tooltip;
            tray.ContextMenuStrip = menu;
            tray.MouseClick += delegate(object sender, MouseEventArgs e) { if (e.Button == MouseButtons.Left) Reveal(); };
            tray.BalloonTipClicked += delegate { Reveal(); };
            tick.Tick += delegate
            {
                long now = Now();
                if (sample.State == Status.Online && !Reading.Fresh(sample.Time, now)) Apply(new Reading(Status.Stale));
                if (now >= next || next - now > 5000) RefreshSample();
            };
            tween.Tick += delegate
            {
                if (!Visible || Animation() >= 1) tween.Stop();
                Invalidate();
            };
        }

        void AddButton(Button b, string label, string name, EventHandler action)
        {
            b.Text = label;
            b.AccessibleName = name;
            b.FlatStyle = FlatStyle.Flat;
            b.FlatAppearance.BorderSize = 0;
            b.UseVisualStyleBackColor = false;
            b.Cursor = Cursors.Hand;
            b.TabIndex = Controls.Count;
            b.Click += action;
            Controls.Add(b);
        }

        internal void Start()
        {
            Point position = Cursor.Position;
            Location = Screen.FromPoint(position).WorkingArea.Location;
            try { ScaleWindow((int)GetDpiForWindow(Handle)); }
            catch (EntryPointNotFoundException)
            {
                using (var surface = CreateGraphics()) ScaleWindow((int)surface.DpiX);
            }
            int rounded = 2; // Windows 11 DWM round corners. Earlier releases ignore this.
            DwmSetWindowAttribute(Handle, 33, ref rounded, sizeof(int));
            Theme();
            Rectangle desktop = Screen.FromPoint(position).WorkingArea;
            Location = new Point(Math.Max(desktop.Left, desktop.Right - Width - Px(18)),
                                 Math.Max(desktop.Top, desktop.Bottom - Height - Px(18)));
            tray.Visible = true;
            if (!options.Hidden) Reveal();
            tick.Start();
            RefreshSample();
        }

        void Reveal()
        {
            KeepVisible();
            if (!Visible) Show();
            Activate();
        }

        void KeepVisible()
        {
            Rectangle work = Screen.FromRectangle(Bounds).WorkingArea;
            Location = new Point(Math.Max(work.Left, Math.Min(Left, work.Right - Width)),
                                 Math.Max(work.Top, Math.Min(Top, work.Bottom - Height)));
        }

        int Px(int n) { return (int)Math.Round(scale * n); }

        void ScaleWindow(int dpi)
        {
            scale = Math.Max(1, dpi / 96f);
            ClientSize = new Size(Px(MeterWidth), Px(MeterHeight));
            primary.SetBounds(Px(238), Px(234), Px(110), Px(34));
            more.SetBounds(Px(227), Px(11), Px(57), Px(30));
            hide.SetBounds(Px(291), Px(11), Px(57), Px(30));
            var old = buttonFont;
            buttonFont = new Font("Microsoft YaHei UI", 13 * scale, FontStyle.Regular, GraphicsUnit.Pixel);
            more.Font = hide.Font = primary.Font = menu.Font = buttonFont;
            if (old != null) old.Dispose();
            Invalidate();
        }

        void Theme()
        {
            dark = Object.Equals(Program.ReadSetting(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme"), 0);
            ink = Color.FromArgb(unchecked((int)(dark ? 0xffedf9f6 : 0xff182621)));
            surface = Color.FromArgb(unchecked((int)(dark ? 0xff102120 : 0xfff8fcfb)));
            secondary = Color.FromArgb(unchecked((int)(dark ? 0xffb3d1cc : 0xff51625d)));
            accent = Color.FromArgb(unchecked((int)(dark ? 0xff62eed2 : 0xff077964)));
            blue = Color.FromArgb(unchecked((int)(dark ? 0xff83c7ff : 0xff0c72c4)));
            warm = Color.FromArgb(unchecked((int)(dark ? 0xffffb475 : 0xffba521c)));
            track = Color.FromArgb(unchecked((int)(dark ? 0xff253e3a : 0xffe2eeec)));
            if (SystemInformation.HighContrast)
            {
                surface = SystemColors.Window;
                ink = secondary = accent = blue = warm = SystemColors.WindowText;
                track = SystemColors.Control;
            }
            BackColor = more.BackColor = hide.BackColor = surface;
            more.ForeColor = hide.ForeColor = secondary;
            more.FlatAppearance.MouseOverBackColor = hide.FlatAppearance.MouseOverBackColor = track;
            primary.BackColor = track;
            primary.ForeColor = accent;
            menu.BackColor = surface;
            menu.ForeColor = ink;
            menu.Renderer = new MenuTheme(surface, ink, track);
            Invalidate();
        }

        sealed class MenuTheme : ToolStripProfessionalRenderer
        {
            readonly Color bg, fg, hover;
            public MenuTheme(Color bg, Color fg, Color hover) { this.bg = bg; this.fg = fg; this.hover = hover; RoundedEdges = false; }
            protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e) { e.Graphics.Clear(bg); }
            protected override void OnRenderImageMargin(ToolStripRenderEventArgs e) { }
            protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e)
            {
                using (var brush = new SolidBrush(e.Item.Selected ? hover : bg))
                    e.Graphics.FillRectangle(brush, new Rectangle(Point.Empty, e.Item.Size));
            }
            protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
            {
                e.TextColor = e.Item.Enabled ? fg : SystemColors.GrayText;
                base.OnRenderItemText(e);
            }
        }

        static long Now() { return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(); }

        void RefreshSample()
        {
            if (busy || quitting) return;
            busy = true;
            next = Now() + 4000;
            System.Threading.ThreadPool.QueueUserWorkItem(delegate
            {
                Reading result = LocalApi.Poll(options, LocalApi.Download, Now);
                try
                {
                    BeginInvoke((Action)delegate
                    {
                        busy = false;
                        if (quitting) return;
                        if (result.State == Status.Online && !Reading.Fresh(result.Time, Now()))
                            result = new Reading(Status.Stale);
                        Apply(result);
                    });
                }
                catch (InvalidOperationException) { /* The desktop has closed. */ }
            });
        }

        void Apply(Reading reading)
        {
            previous = sample;
            sample = reading;
            tray.Text = AccessibleDescription = reading.Tooltip;
            open.Enabled = reading.State == Status.Online || reading.State == Status.Stale;
            primary.Text = open.Enabled ? "打开看板" : "重新连接";
            string alert = alerts.Observe(reading);
            if (alert != null) tray.ShowBalloonTip(6000, "Pulse · 温度提醒", alert, ToolTipIcon.Warning);
            tween.Stop();
            if (Visible && reading.State == Status.Online && previous.State == Status.Online &&
                SystemInformation.IsMenuAnimationEnabled && !SystemInformation.HighContrast)
            {
                animationStart = Environment.TickCount;
                tween.Start();
            }
            Invalidate();
        }

        float Animation()
        {
            float progress = Math.Max(0, Math.Min(1, unchecked(Environment.TickCount - animationStart) / 320f));
            return 1 - (1 - progress) * (1 - progress);
        }

        void OpenDashboard()
        {
            if (!open.Enabled) return;
            try { Process.Start(new ProcessStartInfo(options.Address) { UseShellExecute = true }); }
            catch (System.ComponentModel.Win32Exception)
            {
                tray.ShowBalloonTip(4000, "Pulse", "请在浏览器打开 " + options.Address, ToolTipIcon.Info);
            }
        }

        void ShowMenu() { menu.Show(more, new Point(0, more.Height)); }

        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            if (keyData == Keys.Escape) { Hide(); return true; }
            if (keyData == Keys.F5) { RefreshSample(); return true; }
            if (keyData == (Keys.Shift | Keys.F10) || keyData == Keys.Apps) { ShowMenu(); return true; }
            return base.ProcessCmdKey(ref msg, keyData);
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button == MouseButtons.Right) menu.Show(this, e.Location);
            if (e.Button == MouseButtons.Left && e.Y < Px(50))
            {
                ReleaseCapture();
                SendMessage(Handle, 0x00a1, (IntPtr)2, IntPtr.Zero); // HTCAPTION
            }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == 0x02e0 && m.LParam != IntPtr.Zero && buttonFont != null)
            {
                var suggested = (Rect)Marshal.PtrToStructure(m.LParam, typeof(Rect));
                ScaleWindow((int)(m.WParam.ToInt64() & 0xffff));
                Location = new Point(suggested.Left, suggested.Top);
                KeepVisible();
                return;
            }
            base.WndProc(ref m);
            if (buttonFont == null || IsDisposed || Disposing) return;
            if (m.Msg == 0x001a || m.Msg == 0x031a) Theme();
            if (m.Msg == 0x007e) KeepVisible();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!quitting && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Hide();
                return;
            }
            quitting = true;
            base.OnFormClosing(e);
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            base.OnFormClosed(e);
            Application.ExitThread();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && !IsDisposed)
            {
                quitting = true;
                tween.Dispose();
                tick.Dispose();
                tray.Visible = false;
                tray.Dispose();
                menu.Dispose();
                logo.Dispose();
                if (buttonFont != null) buttonFont.Dispose();
            }
            base.Dispose(disposing);
        }

        static void Caption(Graphics g, string label, float x, float y, float width, float height,
                            float size, Color color, bool bold, bool centered)
        {
            using (var font = new Font("Microsoft YaHei UI", size, bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Pixel))
            using (var brush = new SolidBrush(color))
            using (var format = new StringFormat { LineAlignment = StringAlignment.Center,
                Alignment = centered ? StringAlignment.Center : StringAlignment.Near,
                Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap })
                g.DrawString(label, font, brush, new RectangleF(x, y, width, height), format);
        }

        void Dial(Graphics g, int center, string label, Color color, double? number, double? before,
                  string first, string second)
        {
            Caption(g, label, center - 55, 57, 110, 22, 13, secondary, true, true);
            var box = new Rectangle(center - 39, 88, 78, 78);
            using (var line = new Pen(track, 6)) g.DrawEllipse(line, box);
            if (number.HasValue)
            {
                double amount = number.Value;
                if (tween.Enabled && before.HasValue) amount = before.Value + (amount - before.Value) * Animation();
                if (amount > 0)
                    using (var line = new Pen(color, 6) { StartCap = LineCap.Round, EndCap = LineCap.Round })
                        g.DrawArc(line, box, -90, (float)(amount * 3.6));
            }
            string value = Reading.Format(number, "%");
            Caption(g, value, center - 37, 106, 74, 42, value.Length > 4 ? 17 : 20, ink, true, true);
            Caption(g, first, center - 57, 176, 114, 21, 14, ink, true, true);
            Caption(g, second, center - 57, 197, 114, 20, 12, secondary, false, true);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            var g = e.Graphics;
            g.ScaleTransform(scale, scale);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
            if (!SystemInformation.HighContrast)
                using (var glow = new LinearGradientBrush(new Rectangle(0, 0, MeterWidth, MeterHeight),
                    Color.FromArgb(24, accent), Color.FromArgb(0, surface), 42f))
                    g.FillRectangle(glow, 0, 0, MeterWidth, MeterHeight);
            using (var pen = new Pen(track, 1)) g.DrawRectangle(pen, 0, 0, MeterWidth - 1, MeterHeight - 1);
            g.DrawIcon(logo, new Rectangle(17, 14, 24, 24));
            Caption(g, "Pulse", 49, 10, 64, 31, 19, ink, true, false);
            Color status = sample.State == Status.Online ? accent : warm;
            using (var brush = new SolidBrush(status)) g.FillEllipse(brush, 116, 23, 7, 7);
            Caption(g, sample.Label, 129, 10, 96, 32, 12, status, false, false);
            Dial(g, 70, "CPU", accent, sample.Cpu, previous == null ? null : previous.Cpu,
                Reading.Format(sample.CpuTemp, " °C"), Reading.Format(sample.CpuPower, " W"));
            Dial(g, 184, sample.CardIndex.HasValue ? "GPU " + sample.CardIndex : "GPU", blue,
                sample.Gpu, previous == null || sample.CardIndex != previous.CardIndex ? null : previous.Gpu,
                Reading.Format(sample.GpuTemp, " °C"), Reading.Format(sample.GpuPower, " W"));
            Dial(g, 298, "内存", warm, sample.RamPercent, previous == null ? null : previous.RamPercent,
                Reading.Format(sample.Ram, " GiB"), sample.Total.HasValue ? "共 " + Reading.Format(sample.Total, " GiB") : "—");
            string note = sample.State == Status.Online
                ? DateTimeOffset.FromUnixTimeMilliseconds(sample.Time).LocalDateTime.ToString("HH:mm:ss") + " · 本机 " + options.Port
                : "本机 127.0.0.1:" + options.Port;
            Caption(g, note, 20, 231, 215, 40, 13, secondary, false, false);
        }
    }
}
