package com.mexplayer.app;

import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.widget.Toast;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/** Exports a user-selected MP3 from the WebView's local library. */
final class OfflineExport {
    static void save(Context context, String filename, String encoded) {
        new Thread(() -> {
            Uri entry = null;
            boolean ok = false;
            try {
                if (encoded == null || encoded.length() > 70 * 1024 * 1024) throw new Exception();
                String name = filename == null ? "track.mp3" : filename.replaceAll("[\\\\/:*?\"<>|]", "_");
                if (!name.toLowerCase(java.util.Locale.ROOT).endsWith(".mp3")) name += ".mp3";
                byte[] bytes = Base64.decode(encoded, Base64.DEFAULT);
                boolean mp3 = bytes.length >= 4 && ((bytes[0] == 'I' && bytes[1] == 'D' && bytes[2] == '3')
                    || ((bytes[0] & 255) == 255 && (bytes[1] & 224) == 224));
                if (!mp3 || bytes.length > 50 * 1024 * 1024) throw new Exception();
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, name);
                    values.put(MediaStore.Downloads.MIME_TYPE, "audio/mpeg");
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/MP");
                    values.put(MediaStore.Downloads.IS_PENDING, 1);
                    entry = context.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (entry == null) throw new Exception();
                    try (OutputStream out = context.getContentResolver().openOutputStream(entry)) {
                        if (out == null) throw new Exception();
                        out.write(bytes);
                    }
                    values.clear(); values.put(MediaStore.Downloads.IS_PENDING, 0);
                    context.getContentResolver().update(entry, values, null, null);
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "MP");
                    if (!dir.exists() && !dir.mkdirs()) throw new Exception();
                    File file = new File(dir, name);
                    for (int i = 1; file.exists(); i++) file = new File(dir, i + "-" + name);
                    try (OutputStream out = new FileOutputStream(file)) { out.write(bytes); }
                }
                ok = true;
            } catch (Exception ignored) {
                if (entry != null) try { context.getContentResolver().delete(entry, null, null); } catch (Exception ignoredAgain) {}
            }
            final boolean success = ok;
            new android.os.Handler(context.getMainLooper()).post(() -> Toast.makeText(context,
                success ? "MP3 сохранён в Загрузки/MP" : "Не удалось сохранить MP3", Toast.LENGTH_LONG).show());
        }).start();
    }
}
