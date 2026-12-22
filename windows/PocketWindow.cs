using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed partial class PocketWindow : Form {
    const string Root = "https://razberi.invalid/";
    readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill };
    bool hotkey = false;
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint key);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hwnd, int id);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);

    public PocketWindow() {
        sync = new SyncServer(Request);
        Text = "Разбери потом";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1160, 800);
        MinimumSize = new Size(360, 480);
        BackColor = Color.FromArgb(251, 250, 247);
        Controls.Add(view);
        Shown += Initialize;
    }
    protected override void WndProc(ref Message m) {
        if(m.Msg==0x031D) { ClipboardChanged();return; }
        if(m.Msg==0x0312 && m.WParam.ToInt32()==2) {TakeShot();return;}
        if (m.Msg == 0x0312 && m.WParam.ToInt32() == 1) {
            OpenWindow(true);
            return;
        }
        base.WndProc(ref m);
    }
    async void Initialize(object sender, EventArgs args) {
        if(initialized)return;
        initialized=true;
        IntPtr child=view.Handle;
        Shown -= Initialize;
        try {
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.Home, "Profile"));
            if (IsDisposed || quitting) return;
            await view.EnsureCoreWebView2Async(env);
            if (IsDisposed || quitting) return;
            var core = view.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.Settings.IsBuiltInErrorPageEnabled = false;
            core.AddWebResourceRequestedFilter(Root + "*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
            core.WebResourceRequested += (s, e) => {
                string path = new Uri(e.Request.Uri).AbsolutePath.TrimStart('/');
                string mime;
                bool compressed = false;
                switch (path) {
                    case "index.html": mime = "text/html; charset=utf-8"; break;
                    case "app.css": mime = "text/css"; break;
                    case "library.js": case "vault.js": case "media.js": mime = "text/javascript"; break;
                    case "qrcode.js": case "jsQR.js": case "worker.min.js": case "tesseract.min.js":
                    case "core.js": mime = "text/javascript"; compressed = true; break;
                    case "Apache-2.txt": mime = "text/plain"; compressed = true; break;
                    case "app.js": case "storage.js": case "icons.js": case "sync.js": case "settings.js": mime = "text/javascript"; break;
                    case "onest.ttf": mime = "font/ttf"; break;
                    case "empty.svg": case "pocket.svg": mime = "image/svg+xml"; break;
                    default:
                        e.Response = env.CreateWebResourceResponse(null, 404, "Not Found", "");
                        return;
                }
                var content = new MemoryStream(Program.Bytes(path + (compressed ? ".gz" : "")));
                if (compressed) {
                    using (var gz = new System.IO.Compression.GZipStream(content, System.IO.Compression.CompressionMode.Decompress)) {
                        content = new MemoryStream();
                        gz.CopyTo(content);
                        content.Position = 0;
                    }
                }
                e.Response = env.CreateWebResourceResponse(content, 200, "OK",
                    "Content-Type: " + mime + "\r\nCache-Control: no-store");
            };
            core.NavigationStarting += (s, e) => {
                e.Cancel = e.Uri != Root + "index.html";
                if (!e.Cancel) pageReady = false;
            };
            core.WebMessageReceived += (s, e) => {
                if (e.Source != Root + "index.html") return;
                var message = e.TryGetWebMessageAsString();
                if (ToolsCommand(message) || DesktopCommand(message)) return;
                if (message == "ready") {
                    pageReady = true;
                    SendShot();
                    UpdateStatus();
                    sync.Resume();
#if CHECK
                    if (Environment.GetEnvironmentVariable("RAZBERI_PHASE") != "background") CheckRestore();
#endif
                    FocusCapture();
                }
            };
            core.NewWindowRequested += (s, e) => {
                e.Handled = true;
                Uri url;
                if (!e.IsUserInitiated || !Uri.TryCreate(e.Uri, UriKind.Absolute, out url)
                    || (url.Scheme != "https" && url.Scheme != "http")) return;
                try { Process.Start(new ProcessStartInfo(url.AbsoluteUri) { UseShellExecute = true }); }
                catch { MessageBox.Show("Не удалось открыть браузер."); }
            };
            core.PermissionRequested += (s, e) => {
                if (e.PermissionKind == CoreWebView2PermissionKind.ClipboardRead && e.IsUserInitiated &&
                    e.Uri.StartsWith(Root, StringComparison.Ordinal)) e.State = CoreWebView2PermissionState.Allow;
            };
#if CHECK
            core.DownloadStarting += (s, e) => {
                e.ResultFilePath = Path.Combine(Program.Home, "saved.txt");
                e.Handled = true;
                var download = e.DownloadOperation;
                download.StateChanged += (sender2, args2) => {
                    if (download.State == CoreWebView2DownloadState.Completed)
                        core.PostWebMessageAsString("downloaded");
                };
            };
            core.WebMessageReceived += async (s, e) => {
                var result = e.TryGetWebMessageAsString();
                if (result == "ready" && Environment.GetEnvironmentVariable("RAZBERI_PHASE") == "background") {
                    var status = await CheckJava("resume");
                    sync.Command("forget");
                    File.WriteAllText(Path.Combine(Program.Home,"result.txt"),
                        !Visible && status == "OK" ? "background OK" : "background failed " + status);
                    Quit();
                    return;
                }
                if (result.StartsWith("java:")) {
                    string status = await CheckJava(result.Substring(5));
                    core.PostWebMessageAsString("java:" + status);
                    return;
                }
                if (result == "ready" || result.StartsWith("desk:") || result.StartsWith("update:") || result.StartsWith("sync:") || result.StartsWith("response:") ||
                    result.StartsWith("hotkeys:") || result.StartsWith("theme:")) return;
                if (result == "phone") {
                    ClientSize = new Size(375, 750);
                    return;
                }
                if (result.StartsWith("shot-")) {
                    using (var file = File.Create(Path.Combine(Program.Home, result + ".png")))
                        await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, file);
                    core.PostWebMessageAsString("captured");
                    return;
                }
                File.WriteAllText(Path.Combine(Program.Home, "result.txt"), result);
                Quit();
            };
            core.NavigationCompleted += async (s, e) => {
                if (Environment.GetEnvironmentVariable("RAZBERI_PHASE") == "background") return;
                await core.ExecuteScriptAsync("window.testOnline="+(Environment.GetEnvironmentVariable("RAZBERI_ONLINE")=="yes"?"true":"false")+";"+
                    Encoding.UTF8.GetString(Program.Bytes("test.js")));
            };
#endif
            core.Navigate(Root + "index.html");
        } catch (Exception ex) {
            if (quitting || IsDisposed) return;
            Program.Fail("Проверьте установку Microsoft Edge WebView2 Runtime.\n" + ex);
        }
    }
#if CHECK
    async System.Threading.Tasks.Task<string> CheckJava(string args) {
        return await System.Threading.Tasks.Task.Run(() => {
            var cp = Path.GetDirectoryName(Application.ExecutablePath);
            var start = new ProcessStartInfo(Environment.GetEnvironmentVariable("RAZBERI_JAVA"),
                "-cp \"" + cp + "\" app.razberi.pocket.SyncCheck " + args) {
                WorkingDirectory=Program.Home, UseShellExecute=false, CreateNoWindow=true,
                RedirectStandardOutput=true, RedirectStandardError=true
            };
            using (var p = Process.Start(start)) {
                if (!p.WaitForExit(30000)) { p.Kill(); return "Java timeout"; }
                return (p.StandardOutput.ReadToEnd() + p.StandardError.ReadToEnd()).Trim();
            }
        });
    }
#endif
}
