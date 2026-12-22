using System;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Разбери потом")]
[assembly: AssemblyProduct("Разбери потом")]
[assembly: AssemblyVersion("1.2.0.0")]

internal static class Program {
    public static readonly string Home = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
#if CHECK
        "Razberi-Test-" + Environment.GetEnvironmentVariable("RAZBERI_TEST")
#else
        "Razberi"
#endif
    );
    public static byte[] Bytes(string name) {
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
        using (var buffer = new MemoryStream()) {
            stream.CopyTo(buffer);
            return buffer.ToArray();
        }
    }
    [DllImport("kernel32",CharSet=CharSet.Unicode)]
    static extern IntPtr LoadLibrary(string path);

    [STAThread]
    static void Main(string[] args) {
        try {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            bool tray = Array.IndexOf(args, "--tray") >= 0;
            string name = @"Local\Razberi-Show-" + WindowsIdentity.GetCurrent().User.Value + "-" + Path.GetFileName(Home);
            bool first;
            using (var activate = new EventWaitHandle(false, EventResetMode.AutoReset, name, out first)) {
                if (!first) {
                    if (!tray) activate.Set();
                    return;
                }
                PrepareRuntime();
                Run(tray, activate);
            }
        } catch (Exception ex) { Fail(ex.ToString()); }
    }
    static void PrepareRuntime() {
        Directory.CreateDirectory(Home);
        var runtime = Path.Combine(Home, "Runtime", "4022");
        Directory.CreateDirectory(runtime);
        var loader = Path.Combine(runtime, "WebView2Loader.dll");
        byte[] binary = Bytes("loader");
        if (!File.Exists(loader) || !System.Linq.Enumerable.SequenceEqual(File.ReadAllBytes(loader), binary))
            File.WriteAllBytes(loader, binary);
        if (LoadLibrary(loader) == IntPtr.Zero) throw new Exception("Ошибка загрузки WebView2.");
        foreach (string doc in new[]{"LICENSE.txt", "NOTICE.txt", "OFL.txt"})
            File.WriteAllBytes(Path.Combine(runtime, doc), Bytes(doc));
        AppDomain.CurrentDomain.AssemblyResolve += (sender, args) => {
            var name = new AssemblyName(args.Name).Name;
            if (name == "Microsoft.Web.WebView2.Core" || name == "Microsoft.Web.WebView2.WinForms")
                return Assembly.Load(Bytes(name));
            return null;
        };
    }
    static void Run(bool tray, EventWaitHandle activate) {
        using (var window = new PocketWindow())
        using (var context = new ApplicationContext()) {
            // Application.Run shows MainForm automatically; a login launch must stay hidden.
            window.FormClosed += (s, e) => context.ExitThread();
            window.StartDesktop();
            var listener = ThreadPool.RegisterWaitForSingleObject(activate, (state, timeout) => {
                try {
                    window.BeginInvoke(new Action(() => window.OpenWindow(false)));
                } catch (InvalidOperationException) { /* Already exiting. */ }
            }, null, Timeout.Infinite, false);
            try {
                if (!tray) window.OpenWindow(false);
#if CHECK
                else window.BeginInvoke(new Action(window.CheckTray));
#endif
                Application.Run(context);
            } finally { listener.Unregister(null); }
        }
    }
    public static void Fail(string message) {
#if CHECK
        File.WriteAllText(Path.Combine(Home, "result.txt"), message);
#else
        MessageBox.Show(message, "Разбери потом", MessageBoxButtons.OK, MessageBoxIcon.Error);
#endif
        Application.Exit();
    }
}
