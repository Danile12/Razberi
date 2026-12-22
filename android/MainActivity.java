package app.razberi.pocket;

import android.app.Activity;
import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.os.*;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.WindowInsets;
import android.webkit.*;
import android.widget.Toast;
import org.json.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final int PICK = 1, EXPORT = 2, BACKUP = 3, MEDIA = 4;
    private PermissionRequest pendingMedia;
    private boolean secure;
    private String pendingAction;
    private final ExecutorService https = Executors.newSingleThreadExecutor();
    private static final Map<String,String> ASSETS = new HashMap<>();
    static {
        ASSETS.put("index.html","text/html");
        ASSETS.put("app.css","text/css");
        ASSETS.put("onest.ttf","font/ttf");
        ASSETS.put("Apache-2.txt","text/plain");
        for (String name : new String[]{"library.js","vault.js","media.js","qrcode.js","jsQR.js","worker.min.js","tesseract.min.js","core.js"})
            ASSETS.put(name,"text/javascript");
        for (String name : new String[]{"app.js","icons.js","storage.js","sync.js","settings.js"}) ASSETS.put(name,"text/javascript");
        for (String name : new String[]{"pocket.svg","empty.svg"}) ASSETS.put(name,"image/svg+xml");
    }
    private final Map<String,Uri> incoming = new ConcurrentHashMap<>();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private final LanClient client = new LanClient();
    private final List<Intent> pending = new ArrayList<>();
    private WebView web;
    private Updates updates;
    private boolean loaded;
    private String exportId;
    private volatile OutputStream output;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        updates = new Updates(this);
        web = new WebView(this);
        web.setBackgroundColor(0xfffbfaf7);
        if (Build.VERSION.SDK_INT >= 35) {
            web.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets edges = insets.getInsets(WindowInsets.Type.systemBars() |
                        WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(web);
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if ("https".equals(url.getScheme()) && HOST.equals(url.getAuthority())) {
                    try {
                        String name = url.getPath().substring(1);
                        if (ASSETS.containsKey(name))
                            return new WebResourceResponse(ASSETS.get(name), "UTF-8", getAssets().open(name));
                        if (name.startsWith("incoming/")) {
                            Uri file = incoming.get(name.substring(9));
                            if (file != null) {
                                String type = getContentResolver().getType(file);
                                if (type == null || !type.matches("image/(png|jpeg|gif|webp|bmp|avif)"))
                                    type = "application/octet-stream";
                                InputStream stream = getContentResolver().openInputStream(file);
                                if (stream != null)
                                    return new WebResourceResponse(type, null, 200, "OK",
                                            Collections.singletonMap("Cache-Control", "no-store"), stream);
                            }
                        }
                    } catch (Exception ignored) {}
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, null);
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (request.isForMainFrame() && request.hasGesture() &&
                        ("https".equals(url.getScheme()) || "http".equals(url.getScheme()))) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE)); }
                    catch (RuntimeException e) { message("Не удалось открыть браузер"); }
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public void onPermissionRequest(PermissionRequest request){
                String[] resources=request.getResources();
                if(!HOST.equals(request.getOrigin().getHost()) || resources.length!=1 || pendingMedia!=null){request.deny();return;}
                String permission;
                if(PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resources[0]))permission=android.Manifest.permission.RECORD_AUDIO;
                else if(PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resources[0]))permission=android.Manifest.permission.CAMERA;
                else {request.deny();return;}
                if(checkSelfPermission(permission)==android.content.pm.PackageManager.PERMISSION_GRANTED)request.grant(resources);
                else {pendingMedia=request;requestPermissions(new String[]{permission},MEDIA);}
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request){
                if(pendingMedia==request)pendingMedia=null;
            }
        });
        web.addJavascriptInterface(new Bridge(), "Pocket");
        if (state == null && (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0)
            enqueue(getIntent());
        web.loadUrl("https://" + HOST + "/index.html");
    }

    private void message(String text) {
        runOnUiThread(() -> Toast.makeText(this, text, Toast.LENGTH_SHORT).show());
    }
    void script(String js) {
        runOnUiThread(() -> {
            if (!isDestroyed() && !isFinishing()) web.evaluateJavascript(js, null);
        });
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        enqueue(intent);
    }
    private void enqueue(Intent intent) {
        String action = intent.getAction();
        if("app.razberi.NEW".equals(action)||"app.razberi.REMIND".equals(action)){
            pendingAction=action;
            if(loaded)openAction();
            return;
        }
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;
        if (loaded) receive(intent, "share");
        else pending.add(intent);
    }
    private String fileName(Uri uri) {
        try (Cursor cursor = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0))
                return cursor.getString(0).replace('/', '_').replace('\\', '_');
        } catch (RuntimeException ignored) {}
        return "Вложение";
    }
    private void receive(Intent intent, String source) {
        worker.execute(() -> {
            try {
                LinkedHashSet<Uri> uris = new LinkedHashSet<>();
                CharSequence extra = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
                String text = extra == null ? "" : extra.toString();
                if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
                    ArrayList<Uri> streams = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                    if (streams != null) uris.addAll(streams);
                } else {
                    Uri stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                    if (stream != null) uris.add(stream);
                }
                ClipData clip = intent.getClipData();
                if (clip != null) for (int i = 0; i < clip.getItemCount(); i++) {
                    ClipData.Item item = clip.getItemAt(i);
                    if (item.getUri() != null) uris.add(item.getUri());
                    if (text.isEmpty() && item.getText() != null) text = item.getText().toString();
                }
                if (!"share".equals(source) && intent.getData() != null) uris.add(intent.getData());
                JSONArray files = new JSONArray();
                for (Uri uri : uris) {
                    if (uri == null) continue;
                    if (!"content".equals(uri.getScheme())) {
                        if (text.isEmpty() && ("http".equals(uri.getScheme()) || "https".equals(uri.getScheme())))
                            text = uri.toString();
                        continue;
                    }
                    String token = UUID.randomUUID().toString();
                    incoming.put(token, uri);
                    files.put(new JSONObject().put("token", token).put("name", fileName(uri)));
                }
                JSONObject payload = new JSONObject().put("source", source).put("text", text).put("files", files);
                script("receiveAndroid(" + payload + ")");
            } catch (Exception e) { message("Не удалось получить запись"); }
        });
    }
    private void choose(Intent intent, int code) {
        try { startActivityForResult(intent, code); }
        catch (RuntimeException e) { message("Не удалось открыть выбор файлов"); }
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (result != RESULT_OK || data == null) return;
        if (request == PICK) receive(data, "pick");
        else if(request==BACKUP)receive(data,"backup");
        else if (request == EXPORT && exportId != null && data.getData() != null) {
            final String id = exportId;
            final Uri dest = data.getData();
            worker.execute(() -> {
                try {
                    output = getContentResolver().openOutputStream(dest, "wt");
                    if (output == null) throw new IOException();
                    script("writeAndroid(" + JSONObject.quote(id) + ")");
                } catch (Exception e) { message("Не удалось создать файл"); }
            });
        }
    }
    private java.net.InetAddress address(String host) throws Exception {
        if (!host.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")) throw new IllegalArgumentException();
        java.net.InetAddress ip = java.net.InetAddress.getByName(host);
        if (!ip.isSiteLocalAddress()) throw new IllegalArgumentException();
        return ip;
    }
    private String syncCommand(String cmd, String json) throws Exception {
        SharedPreferences prefs = getSharedPreferences("partner", MODE_PRIVATE);
        if ("rpc".equals(cmd)) return client.call(json);
        if ("end".equals(cmd)) { client.close(); return "{}"; }
        if ("done".equals(cmd)) {
            if (!"OK".equals(client.call("DONE"))) throw new IOException();
            return "{}";
        }
        if ("forget".equals(cmd)) {
            client.close();
            prefs.edit().clear().commit();
        }
        if ("probe".equals(cmd)) {
            // No code, token or library data is sent until the user compares the fingerprint.
            String pin = client.connect(address(new JSONObject(json).getString("host")), null);
            client.call("PROBE");
            client.close();
            String shortCode = pin.substring(0,16).replaceAll("(.{4})", "$1 ").trim();
            return new JSONObject().put("pin", pin).put("fingerprint", shortCode).toString();
        }
        if ("open".equals(cmd)) {
            JSONObject data = new JSONObject(json);
            boolean pair = data.has("code");
            String host = pair ? data.getString("host") : prefs.getString("host", "");
            String pin = pair ? data.getString("pin") : prefs.getString("pin", "");
            if (!pin.matches("[A-F0-9]{64}")) throw new IllegalArgumentException();
            client.connect(address(host), pin);
            if (pair) {
                String code = data.getString("code");
                if (!code.matches("[0-9]{6}")) return "{\"error\":\"Введите 6 цифр\"}";
                String result = client.call("PAIR " + code);
                if (!result.startsWith("TOKEN ")) return "{\"error\":\"Неверный код или время подключения истекло\"}";
                prefs.edit().putString("host", host).putString("pin", pin).putString("token", result.substring(6)).commit();
            } else if (!"OK".equals(client.call("AUTH " + prefs.getString("token", "")))) {
                return "{\"error\":\"Доступ отозван. Подключитесь заново.\"}";
            }
        }
        return new JSONObject().put("paired", prefs.contains("token")).put("host", prefs.getString("host","")).toString();
    }
    private final class Bridge {
        @JavascriptInterface public void request(String json){
            https.execute(()->script("serviceReply("+Remote.run(json)+")"));
        }
        @JavascriptInterface public void alarms(String json){
            runOnUiThread(()->Reminders.schedule(MainActivity.this,json));
        }
        @JavascriptInterface public void notifications(){
            if(Build.VERSION.SDK_INT>=33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=0)
                runOnUiThread(()->requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},7));
        }
        @JavascriptInterface public void pickBackup(){
            runOnUiThread(()->choose(new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*")
                .addCategory(Intent.CATEGORY_OPENABLE),BACKUP));
        }
        @JavascriptInterface public void secure(boolean enabled) {
            runOnUiThread(()->{
                secure=enabled;
                if(enabled)getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
                else getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
            });
        }
        @JavascriptInterface public boolean supportsBio(){return Build.VERSION.SDK_INT>=28;}
        @JavascriptInterface public void biometric(){
            if(Build.VERSION.SDK_INT>=28)runOnUiThread(()->authenticate());
        }
        @JavascriptInterface public void update(String command) {
            runOnUiThread(() -> { if (!isDestroyed()) updates.command(command); });
        }
        @JavascriptInterface public void theme(boolean dark) {
            runOnUiThread(() -> {
                int color = dark ? 0xff191a1d : 0xfffbfaf7;
                web.setBackgroundColor(color);
                getWindow().setStatusBarColor(color);
                getWindow().setNavigationBarColor(color);
                android.view.View decor = getWindow().getDecorView();
                int icons = android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR |
                    android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                int flags = decor.getSystemUiVisibility();
                decor.setSystemUiVisibility(dark ? flags & ~icons : flags | icons);
            });
        }
        @JavascriptInterface public void sync(int id, String cmd, String json) {
            network.execute(() -> {
                String result;
                try { result = syncCommand(cmd, json); }
                catch (Exception error) {
                    client.close();
                    if (error instanceof IllegalArgumentException) result = "{\"error\":\"Введите локальный IPv4-адрес ПК\"}";
                    else if (error instanceof javax.net.ssl.SSLException) result = "{\"error\":\"Не удалось проверить ПК. Сверьте адрес и подключитесь заново.\"}";
                    else result = "{\"error\":\"Нет связи с ПК. Проверьте сеть, адрес и брандмауэр.\"}";
                }
                script("syncReply(" + id + "," + JSONObject.quote(result) + ")");
            });
        }
        @JavascriptInterface public void ready() {
            runOnUiThread(() -> {
                loaded = true;
                openAction();
                for (Intent intent : pending) receive(intent, "share");
                pending.clear();
            });
        }
        @JavascriptInterface public void release(String token) { incoming.remove(token); }
        @JavascriptInterface public void pick() {
            runOnUiThread(() -> choose(new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*")
                .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true), PICK));
        }
        @JavascriptInterface public void copy(String text) {
            runOnUiThread(() -> getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Запись", text)));
        }
        @JavascriptInterface public void paste() {
            runOnUiThread(() -> {
                ClipData clip = getSystemService(ClipboardManager.class).getPrimaryClip();
                if (clip == null || clip.getItemCount() == 0) { message("Буфер обмена пуст"); return; }
                ClipData.Item item = clip.getItemAt(0);
                if (item.getText() != null) script("insertText(" + JSONObject.quote(item.getText().toString()) + ")");
                else {
                    Intent paste = new Intent();
                    paste.setClipData(clip);
                    receive(paste, "pick");
                }
            });
        }
        @JavascriptInterface public void exportFile(String id, String name) {
            runOnUiThread(() -> {
                if (output != null) { message("Дождитесь сохранения файла"); return; }
                exportId = id;
                choose(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, name), EXPORT);
            });
        }
        @JavascriptInterface public boolean write(String chunk) {
            try {
                output.write(Base64.decode(chunk, Base64.NO_WRAP));
                return true;
            } catch (Exception e) { return false; }
        }
        @JavascriptInterface public boolean finishExport() { return closeOutput(); }
    }
    private void openAction(){
        if("app.razberi.NEW".equals(pendingAction)){
            web.requestFocus();
            script("quickCapture()");
            web.postDelayed(()->getSystemService(android.view.inputmethod.InputMethodManager.class).showSoftInput(web,0),200);
        }else if("app.razberi.REMIND".equals(pendingAction))script("filterGroup('alarm','','Напоминания')");
        pendingAction=null;
    }
    @android.annotation.TargetApi(28)
    private void authenticate(){
        new android.hardware.biometrics.BiometricPrompt.Builder(this).setTitle("Открыть Разбери потом")
            .setNegativeButton("PIN-код",getMainExecutor(),(dialog,which)->{}).build()
            .authenticate(new CancellationSignal(),getMainExecutor(),new android.hardware.biometrics.BiometricPrompt.AuthenticationCallback(){
                @Override public void onAuthenticationSucceeded(android.hardware.biometrics.BiometricPrompt.AuthenticationResult result){
                    script("biometricResult(true)");
                }
                @Override public void onAuthenticationError(int code,CharSequence error){message(error.toString());}
            });
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] grants) {
        super.onRequestPermissionsResult(code,permissions,grants);
        if(code==MEDIA && pendingMedia!=null){
            if(grants.length>0 && grants[0]==0)pendingMedia.grant(pendingMedia.getResources());
            else pendingMedia.deny();
            pendingMedia=null;
        }
        if(code==7 && (grants.length==0 || grants[0]!=0))message("Разрешите уведомления для напоминаний");
    }
    @Override protected void onStop(){
        if(loaded && secure)script("lockApp()");
        super.onStop();
    }
    private boolean closeOutput() {
        try {
            if (output != null) output.close();
            return true;
        } catch (IOException e) { return false; }
        finally { output = null; }
    }
    @Override public void onBackPressed() {
        if (!loaded) { super.onBackPressed(); return; }
        web.evaluateJavascript("back()", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }
    @Override public void onDestroy() {
        updates.close();
        https.shutdownNow();
        network.shutdownNow();
        client.close();
        worker.shutdownNow();
        closeOutput();
        web.removeJavascriptInterface("Pocket");
        web.destroy();
        super.onDestroy();
    }
}
