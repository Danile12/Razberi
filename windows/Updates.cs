using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal sealed class Release {
    const string Repo = "Danile12/Razberi";
    const int MaxSize = 64 * 1024 * 1024;
    internal static readonly Version Current = new Version(Assembly.GetExecutingAssembly().GetName().Version.ToString(3));
    public Version Number;
    public string Notes, Digest;
    public int Size;
    public class Asset {
        public string name { get; set; }
        public string digest { get; set; }
        public int size { get; set; }
    }
    public class Metadata {
        public string tag_name { get; set; }
        public string body { get; set; }
        public bool prerelease { get; set; }
        public bool draft { get; set; }
        public Asset[] assets { get; set; }
    }
    internal static Release Parse(string json, Version current) {
        var m = new JavaScriptSerializer().Deserialize<Metadata>(json);
        if (m == null || m.draft || m.prerelease ||
            !Regex.IsMatch(m.tag_name ?? "", @"\Av(0|[1-9][0-9]{0,4})(\.(0|[1-9][0-9]{0,4})){2}\z"))
            throw new InvalidDataException("Неизвестный формат релиза.");
        var version = new Version(m.tag_name.Substring(1));
        if (version <= current) return null;
        if(m.assets == null) throw new InvalidDataException("Нет файлов релиза.");
        var exe = m.assets.SingleOrDefault(a => a.name == "Razberi.exe");
        var sig = m.assets.SingleOrDefault(a => a.name == "Razberi.exe.sig");
        if (exe == null || exe.size < 1 || exe.size > MaxSize || sig == null || sig.size != 384 ||
            !Regex.IsMatch(exe.digest ?? "", @"\Asha256:[a-f0-9]{64}\z"))
            throw new InvalidDataException("В релизе нет подписанной сборки Windows.");
        return new Release { Number=version, Size=exe.size, Digest=exe.digest.Substring(7), Notes=m.body ?? "" };
    }
    internal static byte[] Fetch(string address, int limit) {
        var url = new Uri(address);
        for (int i = 0; i < 5; i++) {
            if (url.Scheme != "https" || url.UserInfo.Length!=0 || !url.IsDefaultPort || (url.Host != "api.github.com" &&
                url.Host != "github.com" && url.Host != "release-assets.githubusercontent.com" &&
                url.Host != "objects.githubusercontent.com")) throw new InvalidDataException("Недопустимый адрес загрузки.");
            var request = (HttpWebRequest)WebRequest.Create(url);
            request.UserAgent = "Razberi/" + Current;
            request.AllowAutoRedirect = false;
            request.Timeout = 20000;
            request.ReadWriteTimeout = 20000;
            using (var response = (HttpWebResponse)request.GetResponse()) {
                if ((int)response.StatusCode >= 300 && (int)response.StatusCode < 400) {
                    url = new Uri(url, response.Headers["Location"]);
                    continue;
                }
                if (response.StatusCode != HttpStatusCode.OK || response.ContentLength > limit)
                    throw new InvalidDataException("Некорректный ответ GitHub.");
                using (var input = response.GetResponseStream())
                using (var output = new MemoryStream()) {
                    byte[] buffer = new byte[65536];
                    int count;
                    while ((count = input.Read(buffer, 0, buffer.Length)) > 0) {
                        if (output.Length + count > limit) throw new InvalidDataException("Превышен размер файла.");
                        output.Write(buffer, 0, count);
                    }
                    return output.ToArray();
                }
            }
        }
        throw new IOException("Слишком много перенаправлений.");
    }
    public static Release Latest() {
        return Parse(Encoding.UTF8.GetString(Fetch("https://api.github.com/repos/" + Repo + "/releases/latest", 1048576)), Current);
    }
    internal static bool ValidSignature(byte[] binary, byte[] signature) {
        using (var rsa = new RSACryptoServiceProvider()) {
            rsa.PersistKeyInCsp = false;
            rsa.FromXmlString(Encoding.UTF8.GetString(Program.Bytes("update-public.xml")));
            return rsa.VerifyData(binary, "SHA256", signature);
        }
    }
    public byte[] Download() {
        string url = "https://github.com/" + Repo + "/releases/download/v" + Number + "/Razberi.exe";
        byte[] sig = Fetch(url + ".sig", 384);
        byte[] exe = Fetch(url, Size);
        Verify(exe,sig);
        return exe;
    }
    internal void Verify(byte[] exe,byte[] sig) {
        using (var sha = SHA256.Create()) {
            string actual = BitConverter.ToString(sha.ComputeHash(exe)).Replace("-", "").ToLowerInvariant();
            if (exe.Length != Size || actual != Digest || sig.Length != 384 || !ValidSignature(exe, sig))
                throw new InvalidDataException("Не удалось подтвердить подпись или контрольную сумму обновления.");
        }
    }
    // Keep the previous executable until the replacement has been started.
    public static string Replace(string path, byte[] exe, Version version) {
        string staged = path + "." + Guid.NewGuid().ToString("N") + ".new";
        string backup = staged + ".bak";
        try {
            using (var file = new FileStream(staged, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                file.Write(exe, 0, exe.Length);
                file.Flush(true);
            }
            var assembly = AssemblyName.GetAssemblyName(staged);
            if (assembly.Name != "Razberi" || assembly.Version.ToString(3) != version.ToString() || version <= Current)
                throw new InvalidDataException("Версия файла не совпадает с релизом.");
            File.Move(path, backup);
            try { File.Move(staged, path); }
            catch { File.Move(backup, path); throw; }
            return backup;
        } finally { if (File.Exists(staged)) File.Delete(staged); }
    }
    // ReplaceFile needs write access to the still-running image. Rename it instead.
    public static void Rollback(string path,string backup) {
        string failed=path+"."+Guid.NewGuid().ToString("N")+".new";
        File.Move(path,failed);
        try { File.Move(backup,path); }
        catch { File.Move(failed,path); throw; }
        File.Delete(failed);
    }
}

internal sealed partial class PocketWindow {
    readonly Timer updateTimer = new Timer { Interval = 60 * 60 * 1000 };
    readonly string autoOff = Path.Combine(Program.Home, "updates.off");
    readonly string lastCheck = Path.Combine(Program.Home, "updates.checked");
    Release release;
    string updateMessage = "";
    bool updating;
    DateTime nextCheck;
    void UpdateStatus() {
        if (!pageReady || quitting || IsDisposed) return;
        string json = new JavaScriptSerializer().Serialize(new {
            current = Release.Current.ToString(), auto = !File.Exists(autoOff), busy = updating,
            version = release == null ? "" : release.Number.ToString(),
            notes = release == null ? "" : release.Notes, message = updateMessage
        });
        view.CoreWebView2.PostWebMessageAsString("update:" + json);
    }
    void StartUpdates() {
#if !CHECK
        updateTimer.Tick += (s,e) => UpdateAction("auto");
        updateTimer.Start();
        BeginInvoke(new Action(() => UpdateAction("auto")));
#endif
        FormClosed += (s,e) => updateTimer.Dispose();
    }
    async void UpdateAction(string command) {
        if (command == "status") { UpdateStatus(); return; }
        if (updating || quitting) return;
        try {
            if (command == "on" || command == "off") {
                if (command == "off") File.WriteAllText(autoOff, "");
                else File.Delete(autoOff);
                return;
            }
            if (command == "auto" && (File.Exists(autoOff) || DateTime.UtcNow<nextCheck ||
                File.GetLastWriteTimeUtc(lastCheck) > DateTime.UtcNow.AddHours(-12))) return;
            if (command == "auto" || command == "check") {
                updating = true;
                updateMessage = "Проверяем GitHub…";
                UpdateStatus();
                var result = await Task.Run(() => Release.Latest());
                if (quitting || IsDisposed) return;
                bool notify = result != null && (release == null || result.Number != release.Number);
                release = result;
                nextCheck = DateTime.UtcNow.AddHours(12);
                if (release == null) File.WriteAllText(lastCheck, "");
                else File.Delete(lastCheck);
                updateMessage = release == null ? "Установлена последняя версия." : "";
                if (notify && !Visible) trayIcon.ShowBalloonTip(7000, "Разбери потом",
                    "Доступна версия " + release.Number + ". Откройте настройки для установки.", ToolTipIcon.Info);
            } else if (command == "install" && release != null && Visible && pageReady) {
                updating = true;
                updateMessage = "Скачиваем и проверяем подпись…";
                UpdateStatus();
                var bytes = await Task.Run(() => release.Download());
                if (quitting || IsDisposed) return;
                Program.UpdatePath = Application.ExecutablePath;
                Program.UpdateBackup = Release.Replace(Program.UpdatePath, bytes, release.Number);
                Quit();
            }
        } catch (InvalidDataException ex) { updateMessage = ex.Message; }
        catch (Exception ex) {
#if CHECK
            File.WriteAllText(Path.Combine(Program.Home,"update.log"),ex.ToString());
#endif
            updateMessage = ex is WebException ? "GitHub недоступен. Повторите проверку позже." :
                "Не удалось обновить приложение. Проверьте доступ к папке программы.";
        }
        finally {
            updating = false;
            UpdateStatus();
        }
    }
}
