package fr.statsprivees.app;

import android.content.Context;
import android.graphics.Color;
import android.net.Uri;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;

/**
 * What the engine needs from Android, with or without a screen (MainActivity, RefreshJob): the
 * app's files at https://statsprivees.app/, the web relay and the private files (window.Native).
 */
class EngineHost {
  static final String HOST = "statsprivees.app";
  static final String HOME = "https://" + HOST + "/";

  /** Shared by the engines with and without a screen. */
  private static final Object FILES = new Object();

  private final Context context;

  EngineHost(Context context) {
    this.context = context.getApplicationContext();
  }

  static int versionCode(Context c) {
    try {
      return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionCode;
    } catch (Exception e) {
      return 0;
    }
  }

  static void configure(WebView web) {
    web.setBackgroundColor(Color.parseColor(MainActivity.BG));
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setUserAgentString(s.getUserAgentString() + " StatsPriveesApp/" + versionCode(web.getContext()));
  }

  /** null = not an address of the app: the WebView loads it itself. */
  WebResourceResponse intercept(WebResourceRequest request) {
    Uri u = request.getUrl();
    if (!HOST.equals(u.getHost())) return null;
    String path = u.getPath() == null ? "/" : u.getPath();
    try {
      if (path.equals("/__net")) return relay(u.getQueryParameter("u"), u.getQueryParameter("h"));
      if (path.startsWith("/media/")) return media(path.substring("/media/".length()));
      return asset(path);
    } catch (Exception e) {
      return text(500, "Erreur interne : " + e);
    }
  }

  /** Address -> file in assets/web/ (keep in sync with assetFor() in scripts/phone-web.mjs). */
  private WebResourceResponse asset(String path) {
    String p = Uri.decode(path);
    if (p.contains("..") || p.contains("\\")) return text(404, "Introuvable");
    String a;
    if (p.equals("/") || p.equals("/index.html")) a = "phone.html";
    else if (p.equals("/server.js") || p.startsWith("/src/") || p.startsWith("/phone/") || p.startsWith("/public/")) a = p.substring(1);
    else a = "public" + p;
    try {
      InputStream in = context.getAssets().open("web/" + a);
      String mime = mimeOf(a);
      boolean textual = mime.startsWith("text/") || mime.equals("application/json") || mime.equals("image/svg+xml");
      return new WebResourceResponse(mime, textual ? "utf-8" : null, 200, "OK", noStore(), in);
    } catch (IOException e) {
      return text(404, "Introuvable");
    }
  }

  /** Cached avatars and thumbnails (written by the engine under data/media/). */
  private WebResourceResponse media(String name) throws IOException {
    if (!name.matches("[\\w-]{1,140}\\.img")) return text(404, "Introuvable");
    File f = new File(context.getFilesDir(), "data/media/" + name);
    if (!f.isFile()) return text(404, "Introuvable");
    byte[] bytes = readAll(new FileInputStream(f));
    return new WebResourceResponse(imageType(bytes), null, 200, "OK", noStore(), new ByteArrayInputStream(bytes));
  }

  /** GET for the engine, with its headers (JSON in h=), following up to 6 redirects. */
  private WebResourceResponse relay(String target, String headersJson) {
    Map<String, String> out = noStore();
    try {
      if (target == null || !(target.startsWith("https://") || target.startsWith("http://"))) throw new IOException("adresse refusée");
      JSONObject headers = headersJson == null || headersJson.isEmpty() ? new JSONObject() : new JSONObject(headersJson);
      URL url = new URL(target);
      HttpURLConnection c = null;
      int code = 0;
      for (int hop = 0; hop < 7; hop++) {
        c = (HttpURLConnection) url.openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(20000);
        c.setReadTimeout(25000);
        Iterator<String> keys = headers.keys();
        while (keys.hasNext()) {
          String k = keys.next();
          c.setRequestProperty(k, headers.getString(k));
        }
        code = c.getResponseCode();
        String location = c.getHeaderField("Location");
        if (code >= 300 && code < 400 && location != null) {
          url = new URL(url, location);
          c.disconnect();
          continue;
        }
        break;
      }
      InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
      byte[] body = in == null ? new byte[0] : readAll(in);
      String type = c.getContentType() == null ? "application/octet-stream" : c.getContentType();
      String mime = type.split(";")[0].trim();
      String charset = null;
      for (String part : type.split(";")) {
        String t = part.trim();
        if (t.toLowerCase().startsWith("charset=")) charset = t.substring(8).replace("\"", "");
      }
      out.put("x-final-url", url.toString());
      if (code < 200 || (code >= 300 && code < 400) || code > 599) code = 502;
      return new WebResourceResponse(mime, charset, code, code < 400 ? "OK" : "Erreur", out, new ByteArrayInputStream(body));
    } catch (Exception e) {
      out.put("x-net-error", Uri.encode(String.valueOf(e.getMessage() != null ? e.getMessage() : e)));
      return new WebResourceResponse("text/plain", "utf-8", 502, "Erreur", out, new ByteArrayInputStream(new byte[0]));
    }
  }

  /** Virtual /data/... (as the engine sees it) -> the app's private files. */
  private File real(String p) {
    if (p == null || !(p.equals("/data") || p.startsWith("/data/")) || p.contains("..")) return null;
    return new File(context.getFilesDir(), p.substring(1));
  }

  /**
   * window.Native without a screen: files, widgets, notifications and the backup folder.
   * MainActivity adds what needs the user.
   */
  class Bridge {
    @JavascriptInterface
    public String fsRead(String p) {
      File f = real(p);
      if (f == null || !f.isFile()) return null;
      try {
        return Base64.encodeToString(readAll(new FileInputStream(f)), Base64.NO_WRAP);
      } catch (IOException e) {
        return "!EIO:" + e.getMessage(); // not null: the file exists, it must not look missing
      }
    }

    @JavascriptInterface
    public boolean fsWrite(String p, String base64) {
      synchronized (FILES) {
        File f = real(p);
        if (f == null) return false;
        File dir = f.getParentFile();
        if (dir != null && !dir.isDirectory() && !dir.mkdirs()) return false;
        try (OutputStream o = new FileOutputStream(f)) {
          o.write(Base64.decode(base64, Base64.DEFAULT));
          return true;
        } catch (IOException e) {
          return false;
        }
      }
    }

    @JavascriptInterface
    public boolean fsRename(String from, String to) {
      synchronized (FILES) {
        File a = real(from);
        File b = real(to);
        return a != null && b != null && a.exists() && a.renameTo(b);
      }
    }

    @JavascriptInterface
    public boolean fsDelete(String p) {
      synchronized (FILES) {
        File f = real(p);
        return f != null && f.isFile() && f.delete();
      }
    }

    @JavascriptInterface
    public boolean fsMkdir(String p) {
      File f = real(p);
      return f != null && (f.isDirectory() || f.mkdirs());
    }

    @JavascriptInterface
    public String fsList(String p) {
      File f = real(p);
      String[] names = f == null ? null : f.list();
      if (names == null) return null;
      JSONArray a = new JSONArray();
      for (String n : names) a.put(n);
      return a.toString();
    }

    @JavascriptInterface
    public String fsStat(String p) {
      File f = real(p);
      if (f == null || !f.exists()) return null;
      try {
        return new JSONObject().put("size", f.length()).put("mtime", f.lastModified()).put("dir", f.isDirectory()).toString();
      } catch (Exception e) {
        return null;
      }
    }

    /** Followers shown by the home screen widget (StatsWidget). */
    @JavascriptInterface
    public void setWidget(String json) {
      if (json != null && json.length() < 20000) StatsWidget.store(context, json);
    }

    @JavascriptInterface
    public void notify(String key, String title, String body) {
      Notifier.show(context, key, title, body);
    }

    /** "on", "off" or "denied". */
    @JavascriptInterface
    public String notificationsState() {
      return Notifier.state(context);
    }

    /** Automatic backup and sync folder (BackupFolder). */
    @JavascriptInterface
    public String backupFolder() {
      return BackupFolder.name(context);
    }

    @JavascriptInterface
    public String backupSave(String base64) {
      return BackupFolder.save(context, Base64.decode(base64, Base64.DEFAULT));
    }

    /** This device's sync file; "" or the reason it could not be written. */
    @JavascriptInterface
    public String backupWrite(String name, String base64) {
      return BackupFolder.write(context, name, Base64.decode(base64, Base64.DEFAULT));
    }

    /** JSON array of the file names in the folder. */
    @JavascriptInterface
    public String backupList() {
      return BackupFolder.list(context);
    }

    /** JSON object { file name: "size:date" } of the sync files, or null when the folder cannot be read. */
    @JavascriptInterface
    public String backupStamps() {
      return BackupFolder.stamps(context);
    }

    /** One file of the folder, in base64; null when it cannot be read. */
    @JavascriptInterface
    public String backupRead(String name) {
      return BackupFolder.read(context, name);
    }

    /** The background reading asked by RefreshJob is over. */
    @JavascriptInterface
    public void backgroundDone() {
      RefreshJob.done();
    }
  }

  private static Map<String, String> noStore() {
    Map<String, String> h = new HashMap<>();
    h.put("Cache-Control", "no-store");
    return h;
  }

  private static WebResourceResponse text(int code, String message) {
    try {
      return new WebResourceResponse("text/plain", "utf-8", code, code == 404 ? "Not Found" : "Error", noStore(), new ByteArrayInputStream(message.getBytes("UTF-8")));
    } catch (IOException e) {
      return null;
    }
  }

  private static byte[] readAll(InputStream in) throws IOException {
    try (InputStream input = in) {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] buf = new byte[16384];
      int n;
      while ((n = input.read(buf)) > 0) out.write(buf, 0, n);
      return out.toByteArray();
    }
  }

  private static String mimeOf(String name) {
    String n = name.toLowerCase();
    if (n.endsWith(".html")) return "text/html";
    if (n.endsWith(".js") || n.endsWith(".mjs")) return "text/javascript";
    if (n.endsWith(".css")) return "text/css";
    if (n.endsWith(".svg")) return "image/svg+xml";
    if (n.endsWith(".json")) return "application/json";
    if (n.endsWith(".png")) return "image/png";
    if (n.endsWith(".ico")) return "image/x-icon";
    return "application/octet-stream";
  }

  private static String imageType(byte[] b) {
    if (b.length > 3 && (b[0] & 0xff) == 0xff && (b[1] & 0xff) == 0xd8) return "image/jpeg";
    if (b.length > 3 && (b[0] & 0xff) == 0x89 && b[1] == 'P' && b[2] == 'N' && b[3] == 'G') return "image/png";
    if (b.length > 11 && b[0] == 'R' && b[1] == 'I' && b[2] == 'F' && b[3] == 'F' && b[8] == 'W' && b[9] == 'E') return "image/webp";
    if (b.length > 3 && b[0] == 'G' && b[1] == 'I' && b[2] == 'F') return "image/gif";
    return "image/jpeg";
  }
}
