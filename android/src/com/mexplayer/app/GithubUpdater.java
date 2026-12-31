package com.mexplayer.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Downloads only this repository's APKs and checks the installed app's signature. */
final class GithubUpdater {
    private static final String RELEASES = "https://api.github.com/repos/mextrim/MP/releases?per_page=100";
    private static final String DOWNLOAD_PATH = "/mextrim/MP/releases/download/";
    private static final ExecutorService WORK = Executors.newSingleThreadExecutor();
    private static final long MAX_APK = 300L * 1024 * 1024;
    private static volatile boolean awaitingPermission;
    private static String cachedCheck = "";
    private static long checkedAt;

    private static long versionCode(PackageInfo p) {
        return Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode;
    }
    private static PackageInfo installed(Context c) throws Exception {
        return c.getPackageManager().getPackageInfo(c.getPackageName(), signatureFlags());
    }
    private static int signatureFlags() {
        return Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
    }
    private static Signature[] signatures(PackageInfo p) {
        return Build.VERSION.SDK_INT >= 28 && p.signingInfo != null
            ? p.signingInfo.getApkContentsSigners() : p.signatures;
    }
    private static int compare(String a, String b) {
        String[] x = a.replaceFirst("^[vV]", "").split("[.-]");
        String[] y = b.replaceFirst("^[vV]", "").split("[.-]");
        for (int i = 0; i < 3; i++) {
            int n = 0, m = 0;
            try { if (i < x.length) n = Integer.parseInt(x[i]); } catch (Exception ignored) {}
            try { if (i < y.length) m = Integer.parseInt(y[i]); } catch (Exception ignored) {}
            if (n != m) return n < m ? -1 : 1;
        }
        return 0;
    }
    private static HttpURLConnection connect(URL url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) url.openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setInstanceFollowRedirects(false);
        c.setRequestProperty("User-Agent", "MexPlayer-Android");
        return c;
    }
    private static String read(InputStream input, int limit) throws Exception {
        try (InputStream in = input; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) {
                if (out.size() + n > limit) throw new Exception("Response too large");
                out.write(buf, 0, n);
            }
            return out.toString("UTF-8");
        }
    }
    private static boolean allowedDownload(String s) {
        try {
            URL u = new URL(s);
            String path = u.getPath();
            return "https".equals(u.getProtocol()) && "github.com".equalsIgnoreCase(u.getHost())
                && u.getPort() == -1 && u.getUserInfo() == null
                && u.getQuery() == null && u.getRef() == null
                && path.length() > DOWNLOAD_PATH.length()
                && path.regionMatches(true, 0, DOWNLOAD_PATH, 0, DOWNLOAD_PATH.length());
        } catch (Exception e) { return false; }
    }
    static synchronized JSONObject check(Context context) {
        long now = android.os.SystemClock.elapsedRealtime();
        if (!cachedCheck.isEmpty() && now - checkedAt < 120000) {
            try { return new JSONObject(cachedCheck); } catch (Exception ignored) {}
        }
        JSONObject out = new JSONObject();
        HttpURLConnection c = null;
        try {
            PackageInfo app = installed(context);
            String current = app.versionName;
            out.put("ok", true).put("platform", "android").put("current_version", current)
                .put("latest_version", current).put("has_update", false);
            boolean preview = context.getPackageName().endsWith(".preview");
            c = connect(new URL(RELEASES));
            c.setRequestProperty("Accept", "application/vnd.github+json");
            int status = c.getResponseCode();
            if (status != 200) {
                out.put("ok", false).put("error",
                    status == 429 || (status == 403 && "0".equals(c.getHeaderField("X-RateLimit-Remaining")))
                        ? "rate_limit" : "github_http").put("http_status", status);
                return out;
            }
            JSONArray releases = new JSONArray(read(c.getInputStream(), 8 * 1024 * 1024));
            String best = current;
            for (int i = 0; i < releases.length(); i++) {
                JSONObject r = releases.optJSONObject(i);
                if (r == null || r.optBoolean("draft") || r.optBoolean("prerelease") != preview) continue;
                String tag = r.optString("tag_name", "");
                if (!tag.matches("[vV]?[0-9]+\\.[0-9]+\\.[0-9]+(-preview|-android|-rust-android)?")) continue;
                String pkg = "", asset = "", version = "";
                for (String line : r.optString("body", "").split("\\r?\\n")) {
                    line = line.trim();
                    if (line.startsWith("Android-Package:")) {
                        pkg = line.substring(16).trim();
                    } else if (line.startsWith("Android-Asset:")) {
                        asset = line.substring(14).trim();
                    } else if (line.startsWith("Android-Version:")) {
                        version = line.substring(16).trim();
                    }
                }
                if (!pkg.equals(context.getPackageName()) || asset.isEmpty() ||
                    !version.matches("[0-9]+\\.[0-9]+\\.[0-9]+") || compare(version, best) <= 0) continue;
                JSONArray assets = r.optJSONArray("assets");
                if (assets == null) continue;
                for (int j = 0; j < assets.length(); j++) {
                    JSONObject a = assets.optJSONObject(j);
                    if (a == null) continue;
                    String name = a.optString("name", "");
                    boolean matches = !asset.isEmpty() ? name.equals(asset)
                        : preview ? name.toLowerCase(java.util.Locale.ROOT).endsWith("-preview.apk")
                        : name.equals("MexPlayer-Android.apk");
                    if (!matches) continue;
                    String url = a.optString("browser_download_url", "");
                    String candidate = version;
                    if (!allowedDownload(url) || compare(candidate, best) <= 0) continue;
                    String digest = a.optString("digest", "");
                    if (!digest.matches("sha256:[0-9a-fA-F]{64}")) {
                        out.put("ok", false).put("error", "missing_checksum");
                        continue;
                    }
                    best = candidate;
                    out.put("ok", true).remove("error");
                    out.put("latest_version", candidate).put("has_update", true)
                        .put("download_url", url).put("digest", digest)
                        .put("notes", r.optString("body", ""))
                        .put("release_url", r.optString("html_url", ""));
                }
            }
            cachedCheck = out.toString();
            checkedAt = android.os.SystemClock.elapsedRealtime();
        } catch (Exception e) {
            try { out = new JSONObject().put("ok", false).put("error", "network"); } catch (Exception ignored) {}
        } finally { if (c != null) c.disconnect(); }
        return out;
    }

    static void checkAsync(MainActivity activity, String requestId) {
        WORK.execute(() -> {
            JSONObject result = check(activity.getApplicationContext());
            activity.runOnUiThread(() -> activity.deliverGithubUpdateCheck(requestId, result.toString()));
        });
    }
    private static void verify(Context context, File apk, String digest) throws Exception {
        if (digest == null || !digest.matches("sha256:[0-9a-fA-F]{64}"))
            throw new Exception("Missing SHA-256");
        {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            try (InputStream in = new FileInputStream(apk)) {
                byte[] b = new byte[8192]; int n;
                while ((n = in.read(b)) != -1) md.update(b, 0, n);
            }
            StringBuilder hex = new StringBuilder();
            for (byte b : md.digest()) hex.append(String.format(java.util.Locale.ROOT, "%02x", b & 255));
            if (!digest.substring(7).equalsIgnoreCase(hex.toString())) throw new Exception("Checksum mismatch");
        }
        PackageInfo old = installed(context);
        PackageInfo next = context.getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(), signatureFlags());
        if (next == null || !context.getPackageName().equals(next.packageName) || versionCode(next) <= versionCode(old))
            throw new Exception("Incompatible APK");
        Signature[] a = signatures(old), b = signatures(next);
        if (a == null || b == null || a.length == 0 ||
            !new HashSet<>(Arrays.asList(a)).equals(new HashSet<>(Arrays.asList(b))))
            throw new Exception("Signature mismatch");
    }
    private static void download(Context context, JSONObject info) throws Exception {
        String link = info.optString("download_url", ""), digest = info.optString("digest", "");
        if (!allowedDownload(link)) throw new Exception("Invalid download");
        File target = UpdateProvider.file(context);
        File dir = target.getParentFile();
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("Storage unavailable");
        String saved = context.getSharedPreferences("github_update", 0).getString("url", "");
        if (target.exists() && saved.equals(link)) {
            try {
                verify(context, target, digest);
                context.getSharedPreferences("github_update", 0).edit()
                    .putString("url", link).putString("digest", digest).apply();
                return;
            } catch (Exception ignored) { target.delete(); }
        }
        File temp = new File(dir, "download.apk");
        HttpURLConnection c = null;
        try {
            URL url = new URL(link);
            for (int i = 0; i < 6; i++) {
                c = connect(url);
                int status = c.getResponseCode();
                if (status >= 300 && status < 400) {
                    URL next = new URL(url, c.getHeaderField("Location"));
                    String host = next.getHost().toLowerCase(java.util.Locale.ROOT);
                    if (!"https".equals(next.getProtocol()) || next.getUserInfo() != null || next.getPort() != -1 ||
                        !(host.equals("github.com") || host.equals("release-assets.githubusercontent.com") ||
                          host.equals("objects.githubusercontent.com"))) throw new Exception("Invalid redirect");
                    c.disconnect(); c = null; url = next; continue;
                }
                if (status != 200 || c.getContentLength() > MAX_APK) throw new Exception("Download failed");
                try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(temp)) {
                    byte[] b = new byte[16384]; int n; long total = 0;
                    while ((n = in.read(b)) != -1) {
                        total += n;
                        if (total > MAX_APK) throw new Exception("APK too large");
                        out.write(b, 0, n);
                    }
                }
                verify(context, temp, digest);
                if (target.exists() && !target.delete()) throw new Exception("Storage unavailable");
                if (!temp.renameTo(target)) throw new Exception("Storage unavailable");
                context.getSharedPreferences("github_update", 0).edit()
                    .putString("url", link).putString("digest", digest).apply();
                return;
            }
            throw new Exception("Too many redirects");
        } finally {
            if (c != null) c.disconnect();
            if (temp.exists()) temp.delete();
        }
    }
    static void update(MainActivity activity, boolean install, String expectedUrl) {
        Context context = activity.getApplicationContext();
        WORK.execute(() -> {
            try {
                if (install) {
                    String digest = context.getSharedPreferences("github_update", 0).getString("digest", "");
                    File prepared = UpdateProvider.file(context);
                    String savedUrl = context.getSharedPreferences("github_update", 0).getString("url", "");
                    if (prepared.isFile() && !digest.isEmpty() && allowedDownload(expectedUrl) && savedUrl.equals(expectedUrl)) {
                        try {
                            verify(context, prepared, digest);
                            activity.runOnUiThread(() -> install(activity));
                            return;
                        } catch (Exception invalid) {
                            // A stale or damaged download must be checked again against GitHub.
                            prepared.delete();
                        }
                    }
                }
                JSONObject info = check(context);
                if (!info.optBoolean("ok") || !info.optBoolean("has_update")) throw new Exception("No compatible update");
                activity.updateStatus("Загружаем обновление из GitHub…");
                download(context, info);
                activity.updateStatus("Обновление готово к установке.");
                if (install) activity.runOnUiThread(() -> install(activity));
            } catch (Exception e) {
                activity.updateStatus("Не удалось подготовить обновление. Проверьте сеть и совместимость версии.");
            }
        });
    }
    static void install(Activity activity) {
        if (!UpdateProvider.file(activity).isFile()) return;
        try {
            if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
                awaitingPermission = true;
                activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + activity.getPackageName())));
                return;
            }
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(UpdateProvider.uri(activity), "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(intent);
        } catch (Exception e) { awaitingPermission = false; }
    }
    static void resume(Activity activity) {
        if (awaitingPermission) {
            awaitingPermission = false;
            if (Build.VERSION.SDK_INT < 26 || activity.getPackageManager().canRequestPackageInstalls()) install(activity);
        }
    }
}
