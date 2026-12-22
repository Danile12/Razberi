using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;

internal sealed partial class PocketWindow {
    readonly SyncServer sync;
    int nextRequest;
    TaskCompletionSource<string> reply;
    int activeRequest;
    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr handle, int attribute, ref int value, int size);

    // Called on the socket worker. WebView2 itself is accessed only on the UI thread.
    string Request(string body) {
        int id = Interlocked.Increment(ref nextRequest);
        var result = new TaskCompletionSource<string>();
        BeginInvoke(new Action(() => {
            if (!pageReady || quitting) { result.TrySetCanceled(); return; }
            activeRequest = id;
            reply = result;
            view.CoreWebView2.PostWebMessageAsString("request:" + id + ":" + body);
        }));
        if (!result.Task.Wait(20000)) throw new TimeoutException();
        return result.Task.Result;
    }
    bool DesktopCommand(string message) {
        if (message.StartsWith("update:", StringComparison.Ordinal)) {
            UpdateAction(message.Substring(7));
            return true;
        }
        if (message == "theme:dark" || message == "theme:light") {
            int dark = message == "theme:dark" ? 1 : 0;
            DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int));
            return true;
        }
        if (message == "hotkeys:on" || message == "hotkeys:off") {
            SetHotkeys(message == "hotkeys:on", true);
            return true;
        }
        bool response = message.StartsWith("response:", StringComparison.Ordinal);
        if (!response && !message.StartsWith("sync:", StringComparison.Ordinal)) return false;
        var parts = message.Split(new[]{':'}, 3);
        int id;
        if (parts.Length != 3 || !int.TryParse(parts[1], out id)) return true;
        if (response) {
            if (id == activeRequest && reply != null) {
                reply.TrySetResult(parts[2]);
                reply = null;
            }
        } else {
            string json;
            try { json = sync.Command(parts[2]); }
            catch (Exception ex) {
#if CHECK
                File.WriteAllText(Path.Combine(Program.Home,"sync.log"), ex.ToString());
#else
                System.Diagnostics.Debug.WriteLine(ex);
#endif
                json = "{\"error\":\"Не удалось включить обмен. Проверьте доступность порта 41736.\"}";
            }
            view.CoreWebView2.PostWebMessageAsString("reply:" + id + ":" + json);
        }
        return true;
    }
}
