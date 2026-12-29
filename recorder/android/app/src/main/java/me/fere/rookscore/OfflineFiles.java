package me.fere.rookscore;

import android.content.res.AssetManager;
import android.webkit.WebResourceResponse;
import androidx.webkit.WebViewAssetLoader;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashMap;
import java.util.Map;

final class OfflineFiles implements WebViewAssetLoader.PathHandler {
    static final String DOMAIN = "appassets.androidplatform.net";
    static final String ORIGIN = "https://" + DOMAIN;
    static final String HOME = ORIGIN + "/assets/index.html";
    private static final Map<String, String> MIME = Map.of(
        "index.html", "text/html", "rook.js", "application/javascript",
        "theme.css", "text/css", "rook.svg", "image/svg+xml");
    private final Map<String, byte[]> files = new HashMap<>();

    OfflineFiles(AssetManager assets, String expected) throws IOException, NoSuchAlgorithmException {
        MessageDigest hash = MessageDigest.getInstance("SHA-256");
        byte[] buffer = new byte[8192];
        for (String file : new String[]{"index.html", "theme.css", "rook.svg", "rook.js"}) {
            try (InputStream src = assets.open(file);
                 ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                int n;
                final int limit = file.equals("rook.js") ? 4_194_304 : 2_097_152;
                while ((n = src.read(buffer)) != -1) {
                    if (out.size() + n > limit) throw new IOException("Bundled " + file + " exceeds its limit of " + limit + " bytes. Rebuild the offline interface.");
                    out.write(buffer, 0, n);
                }
                byte[] bytes = out.toByteArray();
                if (bytes.length == 0) throw new IOException("A required interface file is empty.");
                hash.update(bytes);
                files.put(file, bytes);
            }
        }
        StringBuilder actual = new StringBuilder();
        for (byte b : hash.digest()) actual.append(Integer.toHexString((b & 255) | 256).substring(1));
        if (!expected.contentEquals(actual)) throw new Mismatch();
    }

    static final class Mismatch extends IOException {
        Mismatch() { super("The local interface belongs to a different build."); }
    }

    static WebResourceResponse deny() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Local content only",
            Map.of("Cache-Control", "no-store"), new ByteArrayInputStream(new byte[0]));
    }

    @Override public WebResourceResponse handle(String path) {
        byte[] body = files.get(path);
        return body == null ? deny() : new WebResourceResponse(MIME.get(path), "UTF-8",
            200, "OK", Map.of("Cache-Control", "no-store", "X-Content-Type-Options", "nosniff"),
            new ByteArrayInputStream(body));
    }
}
