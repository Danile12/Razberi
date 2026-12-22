using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

// Only an explicit pairing or a saved partner enables the LAN listener.
internal sealed class SyncServer : IDisposable {
    const int Port = 41736;
    readonly string path = Path.Combine(Program.Home, "phone.dat");
    readonly Func<string,string> request;
    readonly object gate = new object();
    readonly SemaphoreSlim slots = new SemaphoreSlim(4);
    readonly SemaphoreSlim session = new SemaphoreSlim(1);
    readonly HashSet<TcpClient> clients = new HashSet<TcpClient>();
    TcpListener listener;
    X509Certificate2 certificate;
    string code, token;
    int attempts;
    DateTime expires;
    long last;
    Timer timer;
    string problem;
    public SyncServer(Func<string,string> request) { this.request = request; }
    public bool Configured { get { return File.Exists(path); } }
    static IEnumerable<UnicastIPAddressInformation> Addresses() {
        return NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == OperationalStatus.Up)
            .SelectMany(n => n.GetIPProperties().UnicastAddresses)
            .Where(a => {
                var b = a.Address.GetAddressBytes();
                return b.Length == 4 && (b[0] == 10 || b[0] == 192 && b[1] == 168 ||
                    b[0] == 172 && b[1] >= 16 && b[1] <= 31);
            });
    }
    static bool Local(TcpClient client) {
#if CHECK
        return IPAddress.IsLoopback(((IPEndPoint)client.Client.RemoteEndPoint).Address);
#else
        var peer = ((IPEndPoint)client.Client.RemoteEndPoint).Address.GetAddressBytes();
        var local = ((IPEndPoint)client.Client.LocalEndPoint).Address;
        return Addresses().Any(a => {
            if (!a.Address.Equals(local)) return false;
            var mask = a.IPv4Mask.GetAddressBytes();
            var ip = local.GetAddressBytes();
            return mask[0] == 255 && Enumerable.Range(0, 4).All(i => (peer[i] & mask[i]) == (ip[i] & mask[i]));
        });
#endif
    }
    static byte[] RandomBytes(int count) {
        var bytes = new byte[count];
        using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
        return bytes;
    }
    static X509Certificate2 NewCertificate() {
        using (var key = RSA.Create()) {
            key.KeySize = 2048;
            var cert = new CertificateRequest("CN=Razberi", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
            using (var temp = cert.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddYears(10)))
                return new X509Certificate2(temp.Export(X509ContentType.Pfx), (string)null, X509KeyStorageFlags.Exportable);
        }
    }
    string Fingerprint() {
        using (var sha = SHA256.Create()) {
            var hex = BitConverter.ToString(sha.ComputeHash(certificate.RawData)).Replace("-", "");
            return string.Join(" ", Enumerable.Range(0,4).Select(n => hex.Substring(n*4,4)));
        }
    }
    public void Resume() {
        lock (gate) {
            if (!Configured || listener != null) return;
            try {
                var bytes = ProtectedData.Unprotect(File.ReadAllBytes(path), null, DataProtectionScope.CurrentUser);
                certificate = new X509Certificate2(bytes.Skip(32).ToArray());
                token = Convert.ToBase64String(bytes, 0, 32);
                Start();
            } catch { problem = "Не удалось запустить обмен. Отключите телефон и подключите его заново."; }
        }
    }
    public string Command(string action) {
        lock (gate) {
            if (action == "forget") {
                if (Configured) File.Delete(path);
                Stop();
            }
            if (action == "pair" && token == null) {
                Stop();
#if !CHECK
                if (!Addresses().Any()) return "{\"error\":\"Подключите ПК к домашней сети\"}";
#endif
                try {
                    certificate = NewCertificate();
                    code = (BitConverter.ToUInt32(RandomBytes(4), 0) % 1000000).ToString("D6");
                    expires = DateTime.UtcNow.AddMinutes(5);
                    attempts = 0;
                    Start();
                    timer = new Timer(o => {
                        lock (gate) if (code != null && DateTime.UtcNow >= expires) Stop();
                    }, null, 300100, Timeout.Infinite);
                } catch {
                    Stop();
                    throw;
                }
            }
            return new JavaScriptSerializer().Serialize(new {
                paired = token != null || Configured, code, last, problem,
                host = string.Join(" · ", Addresses().Select(a => a.Address.ToString()).Distinct()),
                fingerprint = code != null ? Fingerprint() : null
            });
        }
    }
    void Start() {
#if CHECK
        var server = new TcpListener(IPAddress.Loopback, Port);
#else
        var server = new TcpListener(IPAddress.Any, Port);
#endif
        server.Start(8);
        listener = server;
        Task.Run(() => Accept(server));
    }
    void Accept(TcpListener server) {
        while (true) {
            TcpClient client;
            try { client = server.AcceptTcpClient(); }
            catch { return; }
            lock (gate) {
                if (listener != server || !slots.Wait(0)) { client.Close(); continue; }
                clients.Add(client);
            }
            Task.Run(() => {
                try { if (Local(client)) Serve(client); }
                catch (Exception) { /* Connection closed; incomplete writes are never committed. */ }
                finally {
                    lock (gate) clients.Remove(client);
                    client.Close();
                    slots.Release();
                }
            });
        }
    }
    static string Read(Stream stream) {
        var size = new byte[4];
        ReadAll(stream, size);
        int length = IPAddress.NetworkToHostOrder(BitConverter.ToInt32(size,0));
        if (length <= 0 || length > 8388608) throw new InvalidDataException();
        var body = new byte[length];
        ReadAll(stream, body);
        return Encoding.UTF8.GetString(body);
    }
    static void ReadAll(Stream stream, byte[] bytes) {
        for (int n=0; n<bytes.Length;) {
            int count = stream.Read(bytes, n, bytes.Length-n);
            if (count == 0) throw new EndOfStreamException();
            n += count;
        }
    }
    static void Send(Stream stream, string text) {
        var body = Encoding.UTF8.GetBytes(text);
        var header = BitConverter.GetBytes(IPAddress.HostToNetworkOrder(body.Length));
        stream.Write(header,0,4);
        stream.Write(body,0,body.Length);
    }
    void Serve(TcpClient client) {
        client.NoDelay = true;
        client.ReceiveTimeout = client.SendTimeout = 15000;
        var identity = certificate;
        using (var tls = new SslStream(client.GetStream())) {
            tls.AuthenticateAsServer(identity, false, SslProtocols.Tls12, false);
            string auth = Read(tls);
            if (auth == "PROBE") { Send(tls, "OK"); return; }
            string answer = "DENIED";
            lock (gate) {
                if (identity != certificate) return;
                if (auth.StartsWith("PAIR ") && code != null && DateTime.UtcNow < expires && attempts++ < 5) {
                    if (auth == "PAIR " + code) {
                        byte[] secret = RandomBytes(32);
                        var bytes = secret.Concat(certificate.Export(X509ContentType.Pfx)).ToArray();
                        File.WriteAllBytes(path, ProtectedData.Protect(bytes, null, DataProtectionScope.CurrentUser));
                        token = Convert.ToBase64String(secret);
                        code = null;
                        timer.Dispose();
                        answer = "TOKEN " + token;
                    } else if (attempts == 5) { Stop(); return; }
                } else if (token != null && auth == "AUTH " + token) answer = "OK";
            }
            Send(tls, answer);
            if (answer == "DENIED" || !session.Wait(3000)) return;
            try {
                while (true) {
                    var message = Read(tls);
                    lock (gate) if (certificate != identity) return;
                    if (message == "DONE") {
                        lock (gate) last = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                        Send(tls, "OK");
                        return;
                    }
                    Send(tls, request(message));
                }
            } finally { session.Release(); }
        }
    }
    void Stop() {
        if (timer != null) timer.Dispose();
        if (listener != null) listener.Stop();
        listener = null;
        foreach (var c in clients) c.Close();
        if (certificate != null) certificate.Dispose();
        certificate = null;
        code = token = problem = null;
        last = 0;
    }
    public void Dispose() { lock (gate) Stop(); }
}
