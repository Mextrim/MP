package com.mexplayer.app;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.net.URL;

/** Private, persistent Android track storage. Keys never contain path separators. */
final class TrackCache {
    private final File dir;
    private static final long MAX_BYTES = 100L * 1024 * 1024;

    TrackCache(Context context) {
        dir = new File(context.getFilesDir(), "track-cache");
        dir.mkdirs();
        File[] files = dir.listFiles();
        if (files != null) for (File f : files) {
            if (f.getName().endsWith(".part") || f.getName().endsWith(".stage")) deleteTree(f);
        }
    }

    static boolean validKey(String key) {
        return key != null && (key.matches("vk_-?[0-9]{1,20}_[0-9]{1,20}") || key.matches("ym_[0-9]{1,20}"));
    }

    private File audio(String key) { return new File(dir, key + ".mp3"); }
    private File meta(String key) { return new File(dir, key + ".json"); }
    private File hls(String key) { return new File(dir, key + ".hls"); }

    File file(String key) {
        if (!validKey(key)) return null;
        File f = audio(key);
        if (!meta(key).isFile()) return null;
        if (f.isFile()) return f;
        File playlist = new File(hls(key), "index.m3u8");
        return playlist.isFile() ? playlist : null;
    }

    private long size(File f) {
        if (!f.isDirectory()) return f.length();
        long n = 0;
        File[] children = f.listFiles();
        if (children != null) for (File child : children) n += size(child);
        return n;
    }

    private boolean deleteTree(File f) {
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) for (File child : children) if (!deleteTree(child)) return false;
        }
        return !f.exists() || f.delete();
    }

    JSONObject list() {
        JSONArray tracks = new JSONArray();
        long bytes = 0;
        File[] files = dir.listFiles();
        if (files != null) for (File f : files) {
            String name = f.getName();
            if (!name.endsWith(".json")) continue;
            String key = name.substring(0, name.length() - 5);
            File audio = file(key);
            if (audio == null) continue;
            try (FileInputStream in = new FileInputStream(f); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[4096]; int n;
                while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                JSONObject item = new JSONObject(out.toString("UTF-8"));
                long trackBytes = size(audio.isDirectory() ? audio : audio.getName().endsWith(".m3u8") ? hls(key) : audio);
                item.put("size", trackBytes);
                tracks.put(item);
                bytes += trackBytes;
            } catch (Exception ignored) {}
        }
        return YandexMusic.object("ok", true, "tracks", tracks, "bytes", bytes);
    }

    synchronized JSONObject save(JSONObject request, String url, Downloader downloader) {
        String key = request.optString("key");
        if (!validKey(key)) return YandexMusic.object("ok", false, "error", "Некорректный трек");
        if (file(key) != null) return YandexMusic.object("ok", true, "existing", true);
        File part = new File(dir, key + ".part");
        File jsonPart = new File(dir, key + ".json.part");
        try {
            if (url == null || !(url.startsWith("https://") || url.startsWith("http://")))
                throw new IOException("Трек недоступен для сохранения");
            boolean segmented = url.toLowerCase(java.util.Locale.ROOT).contains(".m3u8");
            if (segmented) {
                saveHls(key, url, downloader);
            } else {
                String resolved = downloader.download(url, part, MAX_BYTES);
                byte[] head = new byte[7];
                try (FileInputStream in = new FileInputStream(part)) {
                    new DataInputStream(in).readFully(head);
                }
                if (new String(head, StandardCharsets.US_ASCII).equals("#EXTM3U")) {
                    segmented = true;
                    saveHls(key, resolved, downloader);
                } else {
                    if (part.length() < 4096) throw new IOException("Получен пустой аудиофайл");
                    if (!Arrays.equals(Arrays.copyOf(head, 3), new byte[]{73,68,51}) &&
                        !((head[0] & 255) == 255 && (head[1] & 224) == 224))
                        throw new IOException("Источник вернул файл в неподдерживаемом формате");
                }
            }
            JSONObject item = YandexMusic.object("key", key,
                "format", segmented ? "hls" : "mp3",
                "source", key.startsWith("ym_") ? "yandex" : "vk",
                "title", request.optString("title", "Без названия"),
                "artist", request.optString("artist", ""),
                "album", request.optString("album", ""),
                "cover", request.optString("cover", ""),
                "duration", request.optDouble("duration", 0));
            if (key.startsWith("ym_")) {
                item.put("yandexId", key.substring(3));
                item.put("yandexAlbumId", request.optString("albumId", ""));
            }
            else {
                String[] ids = key.split("_");
                item.put("owner_id", ids[1]); item.put("id", ids[2]);
            }
            try (FileOutputStream out = new FileOutputStream(jsonPart)) {
                out.write(item.toString().getBytes(StandardCharsets.UTF_8));
            }
            if (!segmented && !part.renameTo(audio(key))) throw new IOException("Не удалось сохранить аудио");
            if (!jsonPart.renameTo(meta(key))) {
                audio(key).delete();
                deleteTree(hls(key));
                throw new IOException("Не удалось сохранить сведения о треке");
            }
            return YandexMusic.object("ok", true, "format", segmented ? "hls" : "mp3", "size", segmented ? size(hls(key)) : audio(key).length());
        } catch (Exception e) {
            return YandexMusic.object("ok", false, "error", e.getMessage() == null ? "Ошибка сохранения" : e.getMessage());
        } finally { part.delete(); jsonPart.delete(); }
    }

    synchronized JSONObject remove(String key) {
        if (!validKey(key)) return YandexMusic.object("ok", false, "error", "Некорректный трек");
        boolean ok = !meta(key).exists() || meta(key).delete();
        if (ok) ok = (!audio(key).exists() || audio(key).delete()) && deleteTree(hls(key));
        return YandexMusic.object("ok", ok, "error", ok ? "" : "Не удалось удалить файл");
    }

    // Store finite HLS playlists with their segments under private app storage.
    // Each referenced resource gets a local name, so playback needs no network.
    private void saveHls(String key, String source, Downloader downloader) throws IOException {
        File stage = new File(dir, key + ".stage");
        deleteTree(stage);
        if (!stage.mkdirs()) throw new IOException("Не удалось создать папку кэша");
        try {
            URL base = new URL(source);
            String manifest = "";
            File temp = new File(stage, "manifest.tmp");
            for (int depth = 0; depth < 5; depth++) {
                base = new URL(downloader.download(base.toString(), temp, 2 * 1024 * 1024));
                byte[] bytes = new byte[(int)temp.length()];
                try (DataInputStream in = new DataInputStream(new FileInputStream(temp))) { in.readFully(bytes); }
                manifest = new String(bytes, StandardCharsets.UTF_8);
                if (!manifest.trim().startsWith("#EXTM3U")) throw new IOException("Некорректный HLS-плейлист");
                String[] lines = manifest.split("\\r?\\n");
                boolean master = false; String next = "";
                for (String line : lines) {
                    if (line.startsWith("#EXT-X-STREAM-INF:")) {
                        master = true;
                        if (line.contains("AUDIO=")) throw new IOException("Отдельная звуковая дорожка HLS не поддерживается");
                    } else if (master && !line.trim().isEmpty() && !line.startsWith("#")) {
                        next = line.trim(); break;
                    }
                }
                if (!master) break;
                if (next.isEmpty() || depth == 4) throw new IOException("Некорректный HLS-плейлист");
                base = resourceUrl(base, next);
            }
            if (!manifest.contains("#EXT-X-ENDLIST") || manifest.contains("#EXT-X-BYTERANGE") || manifest.contains("BYTERANGE="))
                throw new IOException("Для кэша нужен конечный HLS-плейлист без byte ranges");
            java.util.Map<String, String> resources = new java.util.HashMap<>();
            long[] remaining = { MAX_BYTES };
            StringBuilder result = new StringBuilder();
            for (String raw : manifest.split("\\r?\\n")) {
                String line = raw.trim();
                if (line.startsWith("#EXT-X-KEY:") && !line.contains("METHOD=NONE") &&
                    !line.contains("METHOD=AES-128")) throw new IOException("Формат защиты HLS не поддерживается");
                if (!line.isEmpty() && !line.startsWith("#")) {
                    line = storeResource(base, line, stage, downloader, resources, remaining);
                } else if (line.startsWith("#EXT-X-KEY:") || line.startsWith("#EXT-X-MAP:")) {
                    int start = line.indexOf("URI=\"");
                    if (start >= 0) {
                        start += 5;
                        int end = line.indexOf('"', start);
                        if (end < 0) throw new IOException("Некорректная ссылка HLS");
                        String local = storeResource(base, line.substring(start, end), stage, downloader, resources, remaining);
                        line = line.substring(0, start) + local + line.substring(end);
                    }
                }
                result.append(line).append('\n');
            }
            if (resources.isEmpty()) throw new IOException("В HLS нет аудиосегментов");
            try (FileOutputStream out = new FileOutputStream(new File(stage, "index.m3u8"))) {
                out.write(result.toString().getBytes(StandardCharsets.UTF_8));
            }
            temp.delete();
            deleteTree(hls(key));
            if (!stage.renameTo(hls(key))) throw new IOException("Не удалось сохранить HLS");
        } finally { deleteTree(stage); }
    }

    private URL resourceUrl(URL base, String ref) throws IOException {
        URL url = new URL(base, ref);
        if (!("https".equals(url.getProtocol()) || "http".equals(url.getProtocol())) || url.getUserInfo() != null)
            throw new IOException("Некорректная ссылка HLS");
        return url;
    }

    private String storeResource(URL base, String ref, File stage, Downloader downloader,
            java.util.Map<String, String> resources, long[] remaining) throws IOException {
        URL url = resourceUrl(base, ref);
        String old = resources.get(url.toString());
        if (old != null) return old;
        if (resources.size() >= 5000 || remaining[0] <= 0) throw new IOException("Превышен размер кэша трека");
        String path = url.getPath().toLowerCase(java.util.Locale.ROOT);
        String ext = path.endsWith(".m4s") ? ".m4s" : path.endsWith(".mp4") ? ".mp4" :
            path.endsWith(".aac") ? ".aac" : path.endsWith(".key") ? ".key" : ".ts";
        String name = "s" + resources.size() + ext;
        File target = new File(stage, name);
        downloader.download(url.toString(), target, remaining[0]);
        if (target.length() == 0) throw new IOException("Пустой сегмент HLS");
        remaining[0] -= target.length();
        resources.put(url.toString(), name);
        return name;
    }

    void streamHls(OutputStream out, String key, String name, String range, String origin) throws IOException {
        if (file(key) == null || name == null || !name.matches("(index\\.m3u8|s[0-9]+\\.(ts|aac|m4s|mp4|key))")) {
            out.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.UTF_8));
            return;
        }
        File target = new File(hls(key), name);
        String mime = name.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" :
            name.endsWith(".ts") ? "video/mp2t" : name.endsWith(".aac") ? "audio/aac" : "application/octet-stream";
        streamFile(out, target, range, origin, mime);
    }

    interface Downloader { String download(String url, File file, long maxBytes) throws IOException; }

    void stream(OutputStream out, String key, String range, String origin) throws IOException {
        File f = file(key);
        streamFile(out, f, range, origin, "audio/mpeg");
    }

    private void streamFile(OutputStream out, File f, String range, String origin, String mime) throws IOException {
        if (f == null || !f.isFile()) { out.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n".getBytes(StandardCharsets.UTF_8)); return; }
        try (RandomAccessFile in = new RandomAccessFile(f, "r")) {
            long length = in.length(), start = 0, end = length - 1;
            boolean partial = range != null && !range.isEmpty();
            if (partial) {
                try {
                    if (!range.matches("bytes=[0-9]+-[0-9]*")) throw new IllegalArgumentException();
                    String[] bounds = range.substring(6).split("-", -1);
                    start = Long.parseLong(bounds[0]);
                    if (!bounds[1].isEmpty()) end = Math.min(end, Long.parseLong(bounds[1]));
                    if (start > end || start >= length) throw new IllegalArgumentException();
                } catch (Exception e) {
                    out.write(("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */" + length +
                        "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.UTF_8));
                    return;
                }
            }
            long remaining = end - start + 1;
            String headers = "HTTP/1.1 " + (partial ? "206 Partial Content" : "200 OK") +
                "\r\nContent-Type: " + mime + "\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: " + origin +
                "\r\nCache-Control: no-store\r\nContent-Length: " + remaining +
                (partial ? "\r\nContent-Range: bytes " + start + "-" + end + "/" + length : "") +
                "\r\nConnection: close\r\n\r\n";
            out.write(headers.getBytes(StandardCharsets.UTF_8));
            in.seek(start);
            byte[] buf = new byte[16384];
            while (remaining > 0) {
                int n = in.read(buf, 0, (int)Math.min(buf.length, remaining));
                if (n < 0) break;
                out.write(buf, 0, n); remaining -= n;
            }
            out.flush();
        }
    }
}
