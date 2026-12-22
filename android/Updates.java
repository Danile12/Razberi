package app.razberi.pocket;

import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.provider.Settings;
import android.util.AtomicFile;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

final class Updates {
    private static final String REPO = "Danile12/Razberi";
    private final MainActivity activity;
    private final SharedPreferences prefs;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final PackageInfo installed;
    private String version = "", notes = "", digest = "", message = "";
    private int size;
    private boolean busy;

    Updates(MainActivity activity) {
        this.activity = activity;
        prefs = activity.getSharedPreferences("updates", Context.MODE_PRIVATE);
        try {
            installed = activity.getPackageManager().getPackageInfo(activity.getPackageName(), PackageManager.GET_SIGNATURES);
        } catch (PackageManager.NameNotFoundException error) { throw new IllegalStateException(error); }
    }
    void close() { worker.shutdownNow(); }
    private void status() {
        try {
            JSONObject state = new JSONObject().put("current", installed.versionName).put("busy", busy)
                .put("auto", prefs.getBoolean("auto", true)).put("version", version)
                .put("notes", notes).put("message", message);
            activity.script("updateStatus(" + state + ")");
        } catch (JSONException ignored) {}
    }
    private void fetch(String address, OutputStream output, int limit) throws IOException {
        URL url = new URL(address);
        for (int i = 0; i < 5; i++) {
            if (!url.getProtocol().equals("https") || url.getUserInfo()!=null || (url.getPort() != -1 && url.getPort() != 443) ||
                    !Arrays.asList("api.github.com","github.com","release-assets.githubusercontent.com",
                        "objects.githubusercontent.com").contains(url.getHost())) throw new IOException();
            HttpsURLConnection http = (HttpsURLConnection) url.openConnection();
            http.setInstanceFollowRedirects(false);
            http.setConnectTimeout(12000);
            http.setReadTimeout(20000);
            http.setRequestProperty("User-Agent", "Razberi/" + installed.versionName);
            try {
                int code = http.getResponseCode();
                if (code >= 300 && code < 400) {
                    url = new URL(url, http.getHeaderField("Location"));
                    continue;
                }
                if (code != 200 || http.getContentLengthLong() > limit) throw new IOException();
                try (InputStream input = http.getInputStream()) {
                    byte[] buffer = new byte[65536];
                    for (int count; (count = input.read(buffer)) != -1;) {
                        if ((limit -= count) < 0 || Thread.currentThread().isInterrupted()) throw new IOException();
                        output.write(buffer,0,count);
                    }
                }
                return;
            } finally { http.disconnect(); }
        }
        throw new IOException();
    }
    private boolean newer(String candidate) {
        String[] parts = candidate.split("\\."), old = installed.versionName.split("\\.");
        for (int i=0;i<3;i++) {
            int diff = Integer.parseInt(parts[i]) - Integer.parseInt(old[i]);
            if (diff != 0) return diff > 0;
        }
        return false;
    }
    private void check() throws Exception {
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        fetch("https://api.github.com/repos/" + REPO + "/releases/latest", data, 1048576);
        JSONObject release = new JSONObject(new String(data.toByteArray(), StandardCharsets.UTF_8));
        String tag = release.getString("tag_name");
        if (release.getBoolean("prerelease") || release.getBoolean("draft") ||
            !tag.matches("v(0|[1-9][0-9]{0,4})(\\.(0|[1-9][0-9]{0,4})){2}")) throw new IOException();
        if (!newer(tag.substring(1))) {
            version = notes = "";
            prefs.edit().putLong("checked", System.currentTimeMillis()).apply();
            message = "Установлена последняя версия.";
            return;
        }
        JSONArray files = release.getJSONArray("assets");
        for (int i=0;i<files.length();i++) {
            JSONObject apk = files.getJSONObject(i);
            if (!"Razberi.apk".equals(apk.getString("name"))) continue;
            int length = apk.getInt("size");
            String hash = apk.getString("digest");
            if (length <= 0 || length > 67108864 || !hash.matches("sha256:[a-f0-9]{64}")) throw new IOException();
            version = tag.substring(1);
            size = length;
            digest = hash;
            notes = release.optString("body","");
            message = "";
            return;
        }
        throw new IOException();
    }
    private void download() throws Exception {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        File file = UpdateProvider.file(activity);
        AtomicFile destination = new AtomicFile(file);
        FileOutputStream stream = destination.startWrite();
        try {
            fetch("https://github.com/" + REPO + "/releases/download/v" + version + "/Razberi.apk",
                new java.security.DigestOutputStream(stream, sha), size);
            StringBuilder actual = new StringBuilder("sha256:");
            for (byte b : sha.digest()) actual.append(String.format(Locale.ROOT,"%02x",b & 255));
            if (!actual.toString().equals(digest) || stream.getChannel().size() != size) throw new SecurityException();
            destination.finishWrite(stream);
        } catch (Exception e) {
            destination.failWrite(stream);
            throw e;
        }
        PackageInfo apk = activity.getPackageManager().getPackageArchiveInfo(file.getPath(), PackageManager.GET_SIGNATURES);
        if (apk == null || !installed.packageName.equals(apk.packageName) || !version.equals(apk.versionName)
                || installed.signatures == null || installed.signatures.length == 0
                || !Arrays.equals(installed.signatures, apk.signatures) || apk.versionCode <= installed.versionCode) {
            destination.delete();
            throw new SecurityException();
        }
    }
    void command(String cmd) {
        if ("status".equals(cmd)) { status(); return; }
        if (busy) return;
        if ("off".equals(cmd) || "on".equals(cmd)) {
            prefs.edit().putBoolean("auto",cmd.equals("on")).apply();
            status();
            return;
        }
        boolean install = "install".equals(cmd);
        if (install) {
            if (version.isEmpty() || !activity.hasWindowFocus()) return;
            if (!activity.getPackageManager().canRequestPackageInstalls()) {
                message = "Разрешите установку из этого источника и нажмите «Установить» ещё раз.";
                try {
                    activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + activity.getPackageName())));
                } catch (RuntimeException e) { message = "Установка обновлений запрещена на устройстве."; }
                status();
                return;
            }
        } else if ("auto".equals(cmd)) {
            if (!prefs.getBoolean("auto",true) || !version.isEmpty() ||
                    System.currentTimeMillis() - prefs.getLong("checked",0) < 43200000L) return;
        } else if (!"check".equals(cmd)) return;
        busy = true;
        message = install ? "Скачиваем и проверяем подпись…" : "Проверяем GitHub…";
        status();
        worker.execute(() -> {
            boolean ok = false;
            try {
                if (install) download(); else check();
                ok = true;
            } catch (SecurityException e) { message = "Проверка APK не пройдена. Установка отменена."; }
            catch (Exception e) { message = "Не удалось получить обновление с GitHub. Попробуйте позже."; }
            final boolean launch = ok && install;
            activity.runOnUiThread(() -> {
                if (activity.isDestroyed() || activity.isFinishing()) return;
                busy = false;
                if (launch) {
                    message = "Подтвердите установку в Android.";
                    try {
                        if (!activity.hasWindowFocus()) throw new IllegalStateException();
                        activity.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(UpdateProvider.URI, UpdateProvider.MIME)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                    } catch (RuntimeException e) { message = "Не удалось открыть установщик. Повторите попытку."; }
                }
                status();
            });
        });
    }
}
