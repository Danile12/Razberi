using System;
using System.IO;
using System.Windows.Forms;
using Microsoft.Win32;

internal sealed partial class PocketWindow {
#if CHECK
    static readonly string RunKey = @"Software\Razberi\Tests\" + Path.GetFileName(Program.Home);
#else
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
#endif
    const string RunName = "Razberi";
    static readonly string RunCommand = "\"" + Application.ExecutablePath + "\" --tray";
    readonly NotifyIcon trayIcon = new NotifyIcon();
    readonly ContextMenuStrip trayMenu = new ContextMenuStrip();
    readonly ToolStripMenuItem startup = new ToolStripMenuItem("Запускать при входе в Windows");
    readonly ToolStripMenuItem capture = new ToolStripMenuItem("Новая запись");
    static readonly string HotkeysOff = Path.Combine(Program.Home, "hotkeys.off");
    bool quitting, captureRequested, pageReady, restoring;
    FormWindowState previousState = FormWindowState.Normal;

    static bool StartsAtLogin() {
        using (var key = Registry.CurrentUser.OpenSubKey(RunKey)) {
            return key != null && string.Equals(key.GetValue(RunName) as string, RunCommand, StringComparison.OrdinalIgnoreCase);
        }
    }
    void RefreshStartup() {
        try {
            startup.Checked = StartsAtLogin();
            startup.Enabled = true;
        } catch {
            startup.Enabled = false;
        }
    }
    void SetStartup(bool enable) {
        try {
            using (var key = Registry.CurrentUser.CreateSubKey(RunKey)) {
                if (enable) key.SetValue(RunName, RunCommand, RegistryValueKind.String);
                else key.DeleteValue(RunName, false);
            }
        } catch (Exception ex) {
            MessageBox.Show("Не удалось изменить автозапуск.\n" + ex.Message, "Разбери потом",
                MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
        RefreshStartup();
    }
    void SetHotkeys(bool enabled, bool save) {
#if !CHECK
        if (enabled && !hotkey) hotkey = RegisterHotKey(Handle, 1, 0x4003, 0x20);
        if (!enabled && hotkey) { UnregisterHotKey(Handle, 1); hotkey = false; }
        if (enabled && !screenKey) screenKey=RegisterHotKey(Handle,2,0x4003,0x53);
        if (!enabled && screenKey) {UnregisterHotKey(Handle,2);screenKey=false;}
        Text = "Разбери потом" + (enabled && !hotkey ? "  ·  Ctrl + Alt + Пробел занято" : "")
            + (enabled && !screenKey ? "  ·  Ctrl + Alt + S занято" : "");
#endif
        if (save && File.Exists(HotkeysOff) == enabled) {
            try {
                if (enabled) File.Delete(HotkeysOff);
                else File.WriteAllText(HotkeysOff, "");
            } catch (IOException) { MessageBox.Show("Не удалось сохранить настройку сочетаний."); }
        }
        capture.ShortcutKeyDisplayString = hotkey ? "Ctrl+Alt+Пробел" : "";
        trayIcon.Text = hotkey ? "Разбери потом · Ctrl + Alt + Пробел" : "Разбери потом";
    }
    public void StartDesktop() {
        // Keep a window handle for the hotkey even before WebView2 is first shown.
        IntPtr hwnd = Handle;
        SetHotkeys(!File.Exists(HotkeysOff), false);
        trayMenu.Items.Add("Открыть", null, (s, e) => OpenWindow(false));
        capture.Click += (s, e) => OpenWindow(true);
        trayMenu.Items.Add(capture);
        trayMenu.Items.Add(new ToolStripSeparator());
        startup.Click += (s, e) => SetStartup(!startup.Checked);
        trayMenu.Items.Add(startup);
        trayMenu.Opening += (s, e) => RefreshStartup();
        trayMenu.Items.Add(new ToolStripSeparator());
        trayMenu.Items.Add("Выйти", null, (s, e) => Quit());
        trayIcon.Icon = Icon;
        trayIcon.ContextMenuStrip = trayMenu;
        trayIcon.MouseClick += (s, e) => {
            if (e.Button == MouseButtons.Left) OpenWindow(false);
        };
        trayIcon.Visible = true;
        SetupTools();
        StartUpdates();
        if (sync.Configured || File.Exists(clipFlag)) BeginInvoke(new Action(() => {
            if (!IsDisposed && !pageReady && !Visible) {
                IntPtr child = view.Handle;
                Initialize(this, EventArgs.Empty);
            }
        }));
        FormClosed += (s, e) => {
            sync.Dispose();
            if (hotkey) UnregisterHotKey(Handle, 1);
            trayIcon.Dispose();
            trayMenu.Dispose();
        };
    }
    public void OpenWindow(bool capture) {
        if (quitting || IsDisposed) return;
        if (!capture) ExpandWindow();
        if (capture) captureRequested = true;
        restoring = true;
        try {
            if (!Visible) Show();
            if (WindowState == FormWindowState.Minimized) WindowState = previousState;
        } finally { restoring = false; }
        Activate();
        SetForegroundWindow(Handle);
        if (pageReady) view.Focus();
        FocusCapture();
    }
    void FocusCapture() {
        if (!captureRequested || !pageReady) return;
        captureRequested = false;
        view.Focus();
#if !CHECK
        MiniWindow();
#endif
        view.CoreWebView2.ExecuteScriptAsync("quickCapture()");
    }
    protected override void OnResize(EventArgs e) {
        base.OnResize(e);
        if (WindowState != FormWindowState.Minimized) previousState = WindowState;
        else if (Visible && !quitting && !restoring) Hide();
    }
    protected override void OnFormClosing(FormClosingEventArgs e) {
        if (e.CloseReason == CloseReason.UserClosing && !quitting) {
            e.Cancel = true;
            Hide();
        }
        base.OnFormClosing(e);
    }
    void Quit() {
        quitting = true;
        Close();
    }
#if CHECK
    public void CheckTray() {
        try {
            if (Environment.GetEnvironmentVariable("RAZBERI_PHASE") == "background") return;
            if (Visible || !trayIcon.Visible || view.CoreWebView2 != null)
                throw new Exception("Tray startup failed");
            string phase = Environment.GetEnvironmentVariable("RAZBERI_PHASE");
            if (phase == "exit") {
                trayMenu.Items[trayMenu.Items.Count-1].PerformClick();
                if (!quitting || !IsDisposed) throw new Exception("Exit from tray failed");
                File.WriteAllText(Path.Combine(Program.Home, "result.txt"), "exit OK");
                return;
            }
            if (phase == "restart") {
                using (var second = System.Diagnostics.Process.Start(Application.ExecutablePath)) {
                    if (!second.WaitForExit(5000) || second.ExitCode != 0)
                        throw new Exception("Second launch failed");
                }
                // Only the second launch can activate the test window in this phase.
                return;
            }
            startup.PerformClick();
            if (!StartsAtLogin()) throw new Exception("Enable startup failed");
            startup.PerformClick();
            if (StartsAtLogin()) throw new Exception("Disable startup failed");
            Registry.CurrentUser.DeleteSubKey(RunKey, false);
            trayMenu.Items[1].PerformClick();
            if (!Visible) throw new Exception("Open from tray failed");
        } catch (Exception ex) { Program.Fail(ex.ToString()); }
    }
    void CheckRestore() {
        try {
            Close();
            if (Visible || IsDisposed) throw new Exception("Close to tray failed");
            trayMenu.Items[0].PerformClick();
            WindowState = FormWindowState.Minimized;
            if (Visible) throw new Exception("Minimize to tray failed");
            OpenWindow(true);
            if (!Visible || WindowState == FormWindowState.Minimized)
                throw new Exception("Restore failed: visible=" + Visible + " state=" + WindowState);
        } catch (Exception ex) { Program.Fail(ex.ToString()); }
    }
#endif
}
