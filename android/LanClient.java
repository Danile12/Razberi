package app.razberi.pocket;

import javax.net.ssl.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Locale;

// Shared by Android and the JVM interoperability check.
final class LanClient implements Closeable {
    private volatile Socket socket;
    private DataInputStream input;
    private DataOutputStream output;
    private static String hash(X509Certificate certificate) throws CertificateException {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded());
            StringBuilder result = new StringBuilder();
            for (byte b : digest) result.append(String.format(Locale.ROOT, "%02X", b & 255));
            return result.toString();
        } catch (GeneralSecurityException error) { throw new CertificateException(error); }
    }
    String connect(InetAddress host, String pin) throws Exception {
        close();
        Socket raw = new Socket();
        socket = raw;
        raw.connect(new InetSocketAddress(host, 41736), 5000);
        raw.setSoTimeout(24000);
        raw.setTcpNoDelay(true);
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(null, new TrustManager[]{new X509TrustManager() {
            public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
            public void checkClientTrusted(X509Certificate[] chain, String type) throws CertificateException {
                throw new CertificateException();
            }
            public void checkServerTrusted(X509Certificate[] chain, String type) throws CertificateException {
                if (chain == null || chain.length != 1) throw new CertificateException();
                chain[0].checkValidity();
                try { chain[0].verify(chain[0].getPublicKey()); }
                catch (GeneralSecurityException error) { throw new CertificateException(error); }
                if (pin != null && !pin.equals(hash(chain[0]))) throw new CertificateException("Certificate changed");
            }
        }}, null);
        SSLSocket tls = (SSLSocket)context.getSocketFactory().createSocket(raw, host.getHostAddress(), 41736, true);
        socket = tls;
        tls.setEnabledProtocols(new String[]{"TLSv1.2"});
        tls.startHandshake();
        String identity = hash((X509Certificate)tls.getSession().getPeerCertificates()[0]);
        if (pin != null && !pin.equals(identity)) throw new SSLHandshakeException("Certificate changed");
        input = new DataInputStream(new BufferedInputStream(tls.getInputStream()));
        output = new DataOutputStream(new BufferedOutputStream(tls.getOutputStream()));
        return identity;
    }
    String call(String text) throws IOException {
        if (socket == null) throw new EOFException();
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > 8388608) throw new IOException("Frame too large");
        output.writeInt(bytes.length);
        output.write(bytes);
        output.flush();
        int size = input.readInt();
        if (size < 1 || size > 8388608) throw new IOException("Invalid response size");
        bytes = new byte[size];
        input.readFully(bytes);
        return new String(bytes, StandardCharsets.UTF_8);
    }
    public void close() {
        Socket previous = socket;
        socket = null;
        if (previous != null) try { previous.close(); } catch (IOException ignored) {}
    }
}
