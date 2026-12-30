package com.mexplayer.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.ArrayList;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** Local Yandex Music adapter. Account credentials never leave the app's private storage. */
final class YandexMusic {
    private static final String API = "https://api.music.yandex.net";
    private static final String CLIENT = "23cabbbdc6cd418abb4b39c32c41195d";
    private static final String SECRET = "53bc75238f0c4d08a118e51fe9203300";
    private static final String SIGN_KEY = "kzqU4XhfCaY6B6JTHODeq5";
    private final SharedPreferences prefs;
    private String deviceCode;
    private String pendingToken;
    private long deadline, nextPoll, interval;
    private final Object libraryLock = new Object();
    private ArrayList<String> libraryRefs;
    private String libraryToken = "", libraryUid = "";
    private long libraryExpires;

    YandexMusic(Context context) {
        prefs = context.getSharedPreferences("yandex_music", Context.MODE_PRIVATE);
    }

    static JSONObject object(Object... fields) {
        JSONObject o = new JSONObject();
        try {
            for (int i = 0; i < fields.length; i += 2) o.put((String) fields[i], fields[i + 1]);
        } catch (Exception ignored) {}
        return o;
    }
    private static JSONObject error(String code) { return object("ok", false, "error", code); }
    private static String enc(String s) throws Exception { return URLEncoder.encode(s, "UTF-8"); }
    private static boolean id(String s) { return s != null && s.matches("[0-9]{1,20}"); }
    private static final class ApiException extends java.io.IOException {
        final String code;
        ApiException(int status) {
            code = status == 401 ? "auth_required" : status == 403 ? "access_denied" :
                status == 429 ? "rate_limited" : status == 451 ? "legal_restriction" :
                status >= 500 ? "service_unavailable" : "api_error";
        }
    }
    private static String read(InputStream in) throws Exception {
        if (in == null) return "";
        try (InputStream input = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = input.read(buf)) != -1) out.write(buf, 0, n);
            return out.toString("UTF-8");
        }
    }
    private JSONObject request(String url, String token, String form, boolean desktop) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setInstanceFollowRedirects(false);
        c.setRequestProperty("User-Agent", "Yandex-Music-API");
        if (url.startsWith(API + "/")) {
            c.setRequestProperty("X-Yandex-Music-Client", desktop ? "YandexMusicDesktopAppWindows/5.95.0" : "YandexMusicAndroid/24023621");
            if (!token.isEmpty()) c.setRequestProperty("Authorization", "OAuth " + token);
        }
        try {
            if (form != null) {
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
                try (OutputStream out = c.getOutputStream()) { out.write(form.getBytes(StandardCharsets.UTF_8)); }
            }
            int status = c.getResponseCode();
            if (status >= 400 && url.startsWith(API + "/")) throw new ApiException(status);
            String text = read(status >= 400 ? c.getErrorStream() : c.getInputStream());
            return new JSONObject(text);
        } finally { c.disconnect(); }
    }
    private String token() { return prefs.getString("token", ""); }
    private String uid() { return prefs.getString("uid", ""); }
    private JSONObject get(String path, boolean desktop) throws Exception {
        JSONObject result = request(API + path, token(), null, desktop).getJSONObject("result");
        return result;
    }
    private static JSONObject compact(JSONObject t) {
        String trackId = t.optString("id", "");
        if (!id(trackId) || t.optString("title").isEmpty()) return null;
        JSONArray artists = t.optJSONArray("artists"), albums = t.optJSONArray("albums");
        StringBuilder names = new StringBuilder();
        if (artists != null) for (int i = 0; i < artists.length(); i++) {
            JSONObject a = artists.optJSONObject(i);
            if (a != null && !a.optString("name").isEmpty()) {
                if (names.length() > 0) names.append(", ");
                names.append(a.optString("name"));
            }
        }
        JSONObject album = albums == null ? null : albums.optJSONObject(0);
        String albumId = album == null ? "" : album.optString("id", "");
        if (!id(albumId)) albumId = "";
        String cover = t.optString("coverUri", "");
        if (cover.isEmpty() && album != null) cover = album.optString("coverUri", "");
        if (!cover.isEmpty()) cover = "https://" + cover.replaceFirst("^https://", "").replace("%%", "400x400");
        return object("id", "ym-" + trackId, "source", "yandex", "yandexId", trackId,
            "yandexAlbumId", albumId, "title", t.optString("title"), "artist", names.toString(),
            "album", album == null ? "" : album.optString("title"), "cover", cover,
            "duration", t.optLong("durationMs") / 1000.0,
            "src", "/api/yandex/stream?id=" + trackId + "&album=" + albumId);
    }
    private static void append(JSONArray dest, JSONArray src) {
        if (src == null) return;
        for (int i = 0; i < src.length(); i++) {
            JSONObject item = src.optJSONObject(i);
            JSONObject track = item == null ? null : compact(item);
            if (track != null) dest.put(track);
        }
    }
    private JSONObject connect(String value) throws Exception {
        String tok = value.trim().replaceFirst("^OAuth\\s+", "");
        if (tok.isEmpty() || tok.length() > 4096 || tok.matches(".*[\\s\\p{Cntrl}].*")) return error("invalid_token");
        JSONObject status = request(API + "/account/status", tok, null, false).getJSONObject("result");
        JSONObject account = status.getJSONObject("account");
        String uid = account.optString("uid", "");
        if (!id(uid)) return error("auth_required");
        String name = account.optString("displayName", account.optString("fullName", account.optString("login", "Яндекс Музыка")));
        prefs.edit().putString("token", tok).putString("uid", uid).putString("name", name).apply();
        return object("ok", true, "connected", true, "name", name);
    }
    // Load only one page of track metadata per request. Library requests must not
    // hold the login/playback lock while the remote service is responding.
    private JSONObject library(java.util.Map<String, String> query) {
        String activeToken = token(), activeUid = uid();
        if (activeToken.isEmpty() || !id(activeUid)) return error("auth_required");
        int offset;
        try { offset = Integer.parseInt(query.containsKey("offset") ? query.get("offset") : "0"); }
        catch (NumberFormatException e) { return error("invalid_offset"); }
        if (offset < 0) return error("invalid_offset");
        try {
            synchronized (libraryLock) {
                long now = android.os.SystemClock.elapsedRealtime();
                if (offset == 0 || libraryRefs == null || !activeToken.equals(libraryToken) ||
                    !activeUid.equals(libraryUid) || now >= libraryExpires) {
                    JSONObject result = request(API + "/users/" + activeUid + "/likes/tracks?if-modified-since-revision=0",
                        activeToken, null, false).getJSONObject("result");
                    JSONObject library = result.optJSONObject("library");
                    if (library == null && !result.has("library")) return error("invalid_response");
                    JSONArray refs = library == null ? null : library.optJSONArray("tracks");
                    ArrayList<String> loaded = new ArrayList<>();
                    for (int i = 0; refs != null && i < refs.length(); i++) {
                        JSONObject ref = refs.optJSONObject(i);
                        if (ref == null || !id(ref.optString("id"))) continue;
                        String album = ref.optString("albumId", "");
                        loaded.add(ref.optString("id") + (id(album) ? ":" + album : ""));
                    }
                    libraryRefs = loaded;
                    libraryToken = activeToken;
                    libraryUid = activeUid;
                    libraryExpires = android.os.SystemClock.elapsedRealtime() + 60000;
                }
                if (offset > libraryRefs.size()) return error("invalid_offset");
                int end = Math.min(offset + 40, libraryRefs.size());
                StringBuilder form = new StringBuilder("with-positions=True");
                for (int i = offset; i < end; i++)
                    form.append("&track-ids=").append(enc(libraryRefs.get(i)));
                JSONArray tracks = new JSONArray();
                if (end > offset) {
                    JSONArray data = request(API + "/tracks", activeToken, form.toString(), false).getJSONArray("result");
                    append(tracks, data);
                }
                if (!activeToken.equals(token()) || !activeUid.equals(uid())) return error("auth_required");
                return object("ok", true, "tracks", tracks, "total", libraryRefs.size(),
                    "nextOffset", end < libraryRefs.size() ? end : -1);
            }
        } catch (ApiException e) {
            if ("auth_required".equals(e.code) && activeToken.equals(token())) prefs.edit().clear().apply();
            return error(e.code);
        }
          catch (org.json.JSONException e) { return error("invalid_response"); }
          catch (Exception e) { return error("network"); }
    }

    JSONObject handle(String method, String path, java.util.Map<String, String> query, String body) {
        if ("GET".equals(method) && path.equals("/api/yandex/library")) return library(query);
        return handleLocked(method, path, query, body);
    }

    private synchronized JSONObject handleLocked(String method, String path, java.util.Map<String, String> query, String body) {
        try {
            if ("GET".equals(method) && path.equals("/api/yandex/session"))
                return object("ok", true, "connected", !token().isEmpty(), "name", prefs.getString("name", ""));
            if ("POST".equals(method) && path.equals("/api/yandex/disconnect")) {
                deviceCode = null;
                pendingToken = null;
                prefs.edit().clear().apply();
                return object("ok", true);
            }
            if ("POST".equals(method) && path.equals("/api/yandex/connect"))
                return connect(new JSONObject(body).optString("token", ""));
            if ("POST".equals(method) && path.equals("/api/yandex/device/start")) {
                deviceCode = null;
                pendingToken = null;
                String form = "client_id=" + CLIENT + "&device_id=" + UUID.randomUUID().toString().replace("-", "").substring(0, 10) + "&device_name=Mex%20Player";
                JSONObject r = request("https://oauth.yandex.ru/device/code", "", form, false);
                String url = r.optString("verification_url", "");
                URL parsed = new URL(url);
                String host = parsed.getHost().toLowerCase(java.util.Locale.ROOT);
                if (!"https".equals(parsed.getProtocol()) || parsed.getUserInfo() != null || parsed.getPort() != -1 ||
                    !(host.equals("ya.ru") || host.equals("yandex.ru") || host.endsWith(".yandex.ru") ||
                    host.equals("yandex.com") || host.endsWith(".yandex.com"))) return error("oauth_error");
                String code = r.optString("device_code", ""), user = r.optString("user_code", "");
                long expires = Math.min(3600, r.optLong("expires_in", 0));
                if (code.isEmpty() || user.isEmpty() || expires <= 0) return error("oauth_error");
                deviceCode = code;
                interval = Math.max(1, Math.min(60, r.optLong("interval", 5)));
                deadline = android.os.SystemClock.elapsedRealtime() + expires * 1000;
                nextPoll = android.os.SystemClock.elapsedRealtime() + interval * 1000;
                return object("ok", true, "userCode", user, "verificationUrl", url, "interval", interval, "expiresIn", expires);
            }
            if ("POST".equals(method) && path.equals("/api/yandex/device/cancel")) {
                deviceCode = null;
                pendingToken = null;
                return object("ok", true);
            }
            if ("POST".equals(method) && path.equals("/api/yandex/device/poll")) {
                long now = android.os.SystemClock.elapsedRealtime();
                if (deviceCode == null || now >= deadline) { deviceCode = null; pendingToken = null; return error("expired_token"); }
                if (now < nextPoll) return object("ok", true, "pending", true);
                nextPoll = now + interval * 1000;
                if (pendingToken == null) {
                String form = "grant_type=device_code&code=" + enc(deviceCode) + "&client_id=" + CLIENT + "&client_secret=" + SECRET;
                JSONObject r = request("https://oauth.yandex.ru/token", "", form, false);
                String e = r.optString("error", "");
                if (e.equals("slow_down")) {
                    interval += 5;
                    nextPoll = now + interval * 1000;
                    return object("ok", true, "pending", true, "interval", interval);
                }
                if (e.equals("authorization_pending")) return object("ok", true, "pending", true);
                if (!e.isEmpty()) {
                    deviceCode = null;
                    return error(e.equals("expired_token") || e.equals("access_denied") ? e : "oauth_error");
                }
                pendingToken = r.optString("access_token", "");
                }
                JSONObject result = connect(pendingToken);
                if (result.optBoolean("ok")) { deviceCode = null; pendingToken = null; }
                return result;
            }
            if ("GET".equals(method) && path.equals("/api/yandex/search")) {
                String q = query.containsKey("q") ? query.get("q").trim() : "";
                JSONArray tracks = new JSONArray();
                if (q.length() >= 2 && q.length() <= 300) {
                    JSONObject r = get("/search?text=" + enc(q) + "&type=track&page=0", false);
                    JSONObject group = r.optJSONObject("tracks");
                    if (group != null) append(tracks, group.optJSONArray("results"));
                }
                return object("ok", true, "tracks", tracks);
            }
            if (token().isEmpty() || !id(uid())) return error("auth_required");
            if ("POST".equals(method) && path.equals("/api/yandex/like")) {
                JSONObject v = new JSONObject(body);
                String track = v.optString("id", ""), album = v.optString("albumId", "");
                if (!id(track)) return error("invalid_id");
                String action = v.optBoolean("liked", true) ? "add-multiple" : "remove";
                request(API + "/users/" + uid() + "/likes/tracks/" + action, token(),
                    "track-ids=" + enc(track + (id(album) ? ":" + album : "")), false);
                return object("ok", true);
            }
            return error("unknown_endpoint");
        } catch (ApiException e) { return error(e.code); }
          catch (org.json.JSONException e) { return error("invalid_response"); }
          catch (Exception e) { return error("network"); }
    }
    synchronized String playbackUrl(String track, String album, String requestedQuality) {
        if (!id(track) || token().isEmpty()) return "";
        String quality = "lq".equals(requestedQuality) || "nq".equals(requestedQuality) ? requestedQuality : "hq";
        try {
            String trackId = track + (id(album) ? ":" + album : "");
            String ts = Long.toString(System.currentTimeMillis() / 1000);
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(SIGN_KEY.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            String signature = Base64.encodeToString(mac.doFinal((ts + trackId + quality + "mp3raw").getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP | Base64.NO_PADDING);
            JSONObject info = get("/get-file-info?ts=" + ts + "&trackId=" + enc(trackId) +
                "&quality=" + quality + "&codecs=mp3&transports=raw&sign=" + enc(signature), true).optJSONObject("downloadInfo");
            if (info == null) return "";
            String url = info.optString("url", "");
            JSONArray urls = info.optJSONArray("urls");
            if (url.isEmpty() && urls != null) url = urls.optString(0, "");
            URL parsed = new URL(url);
            return "https".equals(parsed.getProtocol()) && parsed.getUserInfo() == null ? url : "";
        } catch (Exception e) { return ""; }
    }
}
