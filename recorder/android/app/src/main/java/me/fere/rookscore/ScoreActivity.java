package me.fere.rookscore;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Log;
import android.view.Gravity;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.TextView;
import android.widget.FrameLayout;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.NoSuchAlgorithmException;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import me.fere.rookscore.RookWire.Phase;
import org.json.JSONException;
import org.json.JSONObject;

public final class ScoreActivity extends Activity {
    private static final String TAG = "RookScore";
    private static final int NEARBY = 1, OPEN = 2, EXPORT = 3;
    private static final String SCAN = Manifest.permission.BLUETOOTH_SCAN;
    private static final String CONNECT = Manifest.permission.BLUETOOTH_CONNECT;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private final Runnable timeout = () -> fail("The offline recorder did not finish loading. Reopen the app and check the archive.", null);
    private boolean test, ready, failed, away, destroyed;
    private int run, inFlight, awaiting = -1;
    private WebView browser;
    private ProReceiver radio;
    private ProReceiver.Resume returnTo;
    private long generation;
    private ValueCallback<Uri[]> reader;
    private Envelope.Export destination;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        test = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0 &&
            getIntent().getBooleanExtra("selftest", false);
        try {
            OfflineFiles offline = new OfflineFiles(getAssets(), RookWire.digest);
            if (test) {
                if (!Envelope.check()) { fail("The installed command parser failed its compatibility check. Rebuild the app.", null); return; }
                try {
                    new OfflineFiles(getAssets(), "incorrect");
                    fail("The recorder accepted a different build. Reinstall before use.", null);
                    return;
                } catch (OfflineFiles.Mismatch expected) {
                    Log.i(TAG, "Rejected incorrect interface fingerprint.");
                }
            }
            mount(offline);
        } catch (IOException | NoSuchAlgorithmException e) {
            fail("The offline files are missing or from different builds. Reinstall the complete recorder. Your archive is unchanged.", e);
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void mount(OfflineFiles assets) {
        WebViewAssetLoader loader = new WebViewAssetLoader.Builder().setDomain(OfflineFiles.DOMAIN)
            .addPathHandler("/assets/", assets).build();
        browser = new WebView(this);
        FrameLayout surface = new FrameLayout(this);
        surface.addView(browser);
        surface.setOnApplyWindowInsetsListener((view, insets) -> {
            Insets pad = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            view.setPadding(pad.left, pad.top, pad.right, pad.bottom);
            return WindowInsets.CONSUMED;
        });
        WebSettings settings = browser.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setBlockNetworkLoads(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        WebView.setWebContentsDebuggingEnabled(false);
        browser.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return ready || !r.isForMainFrame() || !OfflineFiles.HOME.equals(r.getUrl().toString());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!"GET".equals(r.getMethod()) || u.getQuery() != null || u.getFragment() != null)
                    return OfflineFiles.deny();
                WebResourceResponse local = loader.shouldInterceptRequest(u);
                return local == null ? OfflineFiles.deny() : local;
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) fail("The offline screen could not open. Reopen the app and check the archive. Device code " +
                    e.getErrorCode() + ".", null);
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                fail("Recording stopped unexpectedly. Recent readings may be missing. Reopen the app and check the archive.", null);
                return true;
            }
        });
        browser.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (!ready || failed || reader != null || !OfflineFiles.HOME.equals(v.getUrl()) ||
                    p.getMode() != FileChooserParams.MODE_OPEN) return false;
                reader = cb;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*").putExtra(Intent.EXTRA_LOCAL_ONLY, true);
                if (!picker(intent, OPEN)) { reader = null; cb.onReceiveValue(null); }
                return true;
            }
        });
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(browser, "RookNative", Set.of(OfflineFiles.ORIGIN),
                (source, message, origin, mainFrame, ignored) -> {
                    if (failed || destroyed || !mainFrame || source != browser ||
                        !OfflineFiles.HOME.equals(source.getUrl()) || !OfflineFiles.ORIGIN.equals(origin.toString())) return;
                    if (message.getType() != WebMessageCompat.TYPE_STRING) {
                        fail("This interface requires text messages. Quit and reopen the paired app.", null); return;
                    }
                    Envelope request = Envelope.read(message.getData());
                    if (request == null) {
                        fail("The recorder received an incompatible request. No board or file command was sent. Reopen the complete app.", null);
                        return;
                    }
                    accept(request);
                });
        } else {
            fail("Update Android System WebView and reopen the app. Your recordings are unchanged.", null);
            return;
        }
        setContentView(surface);
        main.postDelayed(timeout, 20_000);
        browser.loadUrl(OfflineFiles.HOME);
    }

    private void accept(Envelope request) {
        Envelope.Action op = request.action();
        if (op == Envelope.Command.HELLO && !ready) {
            ready = true;
            if (!test) main.removeCallbacks(timeout);
            post(0, "ready", "test", test);
            if (test) {
                post(100, "data", "data", RookWire.startPacket);
                post(200, "data", "data", RookWire.twoPliesPacket);
                post(300, "data", "data", RookWire.resultPacket);
                post(3299, "tick");
                post(3300, "tick");
            }
            return;
        }
        if (!ready) return;
        if (test) {
            if (op == Envelope.Command.TESTED) {
                main.removeCallbacks(timeout);
                Log.i(TAG, "Rook Score selftest passed " + RookWire.digest);
            }
            return;
        }
        if (op == Envelope.Command.SCAN && request.run() > run) {
            closeBoard();
            run = request.run();
            if (away) { status(Phase.paused, null); return; }
            if (allowed()) begin(null);
            else {
                awaiting = run;
                requestPermissions(new String[]{SCAN, CONNECT}, NEARBY);
            }
        } else if (op == Envelope.Command.STOP && request.run() == run) {
            closeBoard();
        } else if (op instanceof Envelope.Connect pick && request.run() == run && radio != null && !away) {
            radio.choose(pick.slot());
        } else if (op instanceof Envelope.Export export) {
            save(export);
        }
    }

    private void post(long at, String kind, Object... fields) {
        if (destroyed || failed || browser == null) return;
        try {
            JSONObject event = new JSONObject().put("v", RookWire.protocolID).put("run", run).put("at", at).put("kind", kind);
            for (int i = 0; i < fields.length; i += 2) event.put((String) fields[i], fields[i+1]);
            inFlight++;
            browser.evaluateJavascript("(function(){window.rookReceive(" + JSONObject.quote(event.toString()) + ");return true;})()",
                value -> {
                    inFlight--;
                    if (!"true".equals(value)) fail("A device event could not reach the recorder. Reopen the app and check the archive.", null);
                });
        } catch (JSONException e) {
            fail("A device event could not be encoded. Reopen the app and check the archive.", e);
        }
    }

    private boolean allowed() {
        return checkSelfPermission(SCAN) == PackageManager.PERMISSION_GRANTED &&
            checkSelfPermission(CONNECT) == PackageManager.PERMISSION_GRANTED;
    }
    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == NEARBY && awaiting == run && !away && !destroyed && !failed) {
            awaiting = -1;
            if (allowed()) begin(null); else status(Phase.permission, null);
        }
    }

    private void begin(ProReceiver.Resume target) {
        long epoch = ++generation;
        int id = run;
        radio = new ProReceiver(this, new ProReceiver.Events() {
            private boolean active() {
                if (radio == null || epoch != generation || id != run || away || destroyed || failed) return false;
                if (inFlight < 128) return true;
                status(Phase.overload, null);
                return false;
            }
            @Override public void state(Phase phase, Integer code) {
                if (active()) status(phase, code);
            }
            @Override public void choice(int index, boolean pro, int rssi) {
                if (active()) post(SystemClock.elapsedRealtime(), "choice", "slot", index, "pro", pro, "strength", rssi);
            }
            @Override public void data(byte[] data) {
                if (active()) post(SystemClock.elapsedRealtime(), "data", "data", Base64.encodeToString(data, Base64.NO_WRAP));
            }
            @Override public void tick() {
                if (active()) post(SystemClock.elapsedRealtime(), "tick");
            }
        });
        radio.start(target);
    }

    private void status(Phase phase, Integer code) {
        switch (phase) {
            case connecting, online, retrying -> getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            case searching -> { }
            default -> closeBoard();
        }
        post(SystemClock.elapsedRealtime(), "state", "state", phase.name(), "code", code);
    }

    private void closeBoard() {
        awaiting = -1;
        returnTo = null;
        ProReceiver old = radio;
        radio = null;
        if (old != null) old.close();
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private boolean picker(Intent intent, int code) {
        try {
            startActivityForResult(intent, code);
            return true;
        } catch (SecurityException | ActivityNotFoundException unavailable) {
            Log.w(TAG, "System document picker unavailable (" + unavailable.getClass().getSimpleName() + ")");
            return false;
        }
    }

    private void saved(int reference, String outcome) {
        post(SystemClock.elapsedRealtime(), "saved", "reference", reference, "outcome", outcome);
    }

    private void save(Envelope.Export request) {
        if (destination != null) { saved(request.id(), "failed"); return; }
        String type = switch (request.ext()) {
            case "csv" -> "text/csv";
            case "pgn" -> "application/x-chess-pgn";
            default -> "application/octet-stream";
        };
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(type).putExtra(Intent.EXTRA_TITLE, request.filename()).putExtra(Intent.EXTRA_LOCAL_ONLY, true);
        destination = request;
        if (!picker(intent, EXPORT)) { destination = null; saved(request.id(), "failed"); }
    }

    private void write(Uri file, Envelope.Export request) {
        try (OutputStream out = getContentResolver().openOutputStream(file, "wt")) {
            if (out == null) throw new IOException("The document provider could not open the output.");
            out.write(request.contents().getBytes(StandardCharsets.UTF_8));
        } catch (IOException | SecurityException | IllegalArgumentException e) {
            Log.w(TAG, "Document export failed (" + e.getClass().getSimpleName() + "); the provider may have created a partial file.");
            main.post(() -> saved(request.id(), "failed"));
            return;
        }
        main.post(() -> saved(request.id(), "saved"));
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        Uri file = result == RESULT_OK && data != null ? data.getData() : null;
        boolean granted = file != null && "content".equals(file.getScheme()) && file.getAuthority() != null;
        if (code == OPEN && reader != null) {
            ValueCallback<Uri[]> pending = reader;
            reader = null;
            pending.onReceiveValue(granted ? new Uri[]{file} : null);
        } else if (code == EXPORT && destination != null) {
            Envelope.Export request = destination;
            destination = null;
            if (!granted) saved(request.id(), result == RESULT_CANCELED ? "cancelled" : "failed");
            else writer.execute(() -> write(file, request));
        }
    }

    private void fail(String reason, Exception cause) {
        if (destroyed || failed) return;
        failed = true;
        main.removeCallbacks(timeout);
        closeBoard();
        Log.e(TAG, (test ? "Rook Score selftest failed. " : "") + reason +
            (cause == null ? "" : " (" + cause.getClass().getSimpleName() + ")"));
        TextView notice = new TextView(this);
        notice.setText(reason);
        notice.setTextSize(19);
        notice.setPadding(64, 64, 64, 64);
        notice.setGravity(Gravity.CENTER);
        setContentView(notice);
        if (browser != null) {
            WebView old = browser;
            browser = null;
            main.post(old::destroy);
        }
    }

    @Override protected void onStart() {
        super.onStart();
        away = false;
        ProReceiver.Resume target = returnTo;
        returnTo = null;
        if (radio != null && !destroyed && !failed && ready) {
            if (allowed()) radio.resume();
            else status(Phase.permission, null);
        } else if (target != null && !destroyed && !failed && ready) {
            if (allowed()) begin(target);
            else status(Phase.permission, null);
        }
    }
    @Override protected void onStop() {
        away = true;
        if (radio != null && radio.suspend()) {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            post(SystemClock.elapsedRealtime(), "state", "state", Phase.paused.name());
        } else if (radio != null || awaiting >= 0) {
            ProReceiver.Resume target = radio == null ? null : radio.resumable();
            status(Phase.paused, null);
            if (!failed && !destroyed) returnTo = target;
        }
        super.onStop();
    }
    @Override protected void onDestroy() {
        destroyed = true;
        closeBoard();
        main.removeCallbacks(timeout);
        if (reader != null) reader.onReceiveValue(null);
        if (browser != null) {
            setContentView(new TextView(this));
            browser.destroy();
            browser = null;
        }
        writer.shutdown();
        super.onDestroy();
    }
}
