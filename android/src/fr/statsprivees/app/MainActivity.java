package fr.statsprivees.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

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
 * Statistique Réseaux on the phone, standalone: the same web app and engine as on the PC
 * (public/, server.js, src/) run inside this WebView, from the APK's assets/web/.
 * This class only provides what a page cannot do by itself:
 *  - serves the app's files at https://statsprivees.app/ (same rules as scripts/phone-web.mjs);
 *  - /__net: reads YouTube/TikTok pages for the engine (a page cannot read other sites);
 *  - window.Native: the app's private files (data/db.json, data/media/) and saving exports.
 */
public class MainActivity extends Activity {
  static final String HOST = "statsprivees.app";
  static final String HOME = "https://" + HOST + "/";
  static final int PICK_FILE = 42;
  static final int SAVE_FILE = 43;
  private static final int PICK_BACKUP_FOLDER = 4711;
  static final String BG = "#0f141d";

  private WebView web;
  private ValueCallback<Uri[]> fileCallback;
  private byte[] pendingSave;
  private int versionCode = 0;

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    try {
      PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
      versionCode = info.versionCode;
    } catch (Exception ignored) {
      // keep 0
    }
    getWindow().setStatusBarColor(Color.parseColor(BG));
    getWindow().setNavigationBarColor(Color.parseColor(BG));

    web = new WebView(this);
    web.setBackgroundColor(Color.parseColor(BG));
    setContentView(web);

    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setUserAgentString(s.getUserAgentString() + " StatsPriveesApp/" + versionCode);

    web.addJavascriptInterface(new Native(), "Native");
    web.setWebViewClient(new Client());
    web.setWebChromeClient(new Chrome());
    web.loadUrl(HOME);
  }

  // ---------- the app's files, pages and web relay ----------

  private class Client extends WebViewClient {
    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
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

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
      Uri u = request.getUrl();
      if (HOST.equals(u.getHost())) return false;
      openExternal(u); // YouTube/TikTok links open in the browser or their app
      return true;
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
      InputStream in = getAssets().open("web/" + a);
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
    File f = new File(getFilesDir(), "data/media/" + name);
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

  // ---------- window.Native: the app's private files ----------

  /** Virtual /data/... (as the engine sees it) -> the app's private files. */
  private File real(String p) {
    if (p == null || !(p.equals("/data") || p.startsWith("/data/")) || p.contains("..")) return null;
    return new File(getFilesDir(), p.substring(1));
  }

  private class Native {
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

    @JavascriptInterface
    public boolean fsRename(String from, String to) {
      File a = real(from);
      File b = real(to);
      return a != null && b != null && a.exists() && a.renameTo(b);
    }

    @JavascriptInterface
    public boolean fsDelete(String p) {
      File f = real(p);
      return f != null && f.isFile() && f.delete();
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

    /** Backups, CSV exports, report image: Android asks where to save them. */
    @JavascriptInterface
    public void saveFile(final String name, final String mime, String base64) {
      pendingSave = Base64.decode(base64, Base64.DEFAULT);
      runOnUiThread(new Runnable() {
        public void run() {
          Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
          i.addCategory(Intent.CATEGORY_OPENABLE);
          i.setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
          i.putExtra(Intent.EXTRA_TITLE, name);
          try {
            startActivityForResult(i, SAVE_FILE);
          } catch (ActivityNotFoundException e) {
            Toast.makeText(MainActivity.this, "Impossible d’enregistrer ce fichier sur ce téléphone.", Toast.LENGTH_LONG).show();
          }
        }
      });
    }

    /** Automatic backup (BackupFolder). */
    @JavascriptInterface
    public void backupChoose() {
      runOnUiThread(new Runnable() {
        public void run() {
          Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
          i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
          try {
            startActivityForResult(i, PICK_BACKUP_FOLDER);
          } catch (ActivityNotFoundException e) {
            Toast.makeText(MainActivity.this, "Impossible de choisir un dossier sur ce téléphone.", Toast.LENGTH_LONG).show();
          }
        }
      });
    }

    @JavascriptInterface
    public String backupFolder() {
      return BackupFolder.name(MainActivity.this);
    }

    @JavascriptInterface
    public String backupSave(String base64) {
      return BackupFolder.save(MainActivity.this, Base64.decode(base64, Base64.DEFAULT));
    }

    /** Followers shown by the home screen widget (StatsWidget). */
    @JavascriptInterface
    public void setWidget(String json) {
      if (json != null && json.length() < 20000) StatsWidget.store(MainActivity.this, json);
    }

    @JavascriptInterface
    public int version() {
      return versionCode;
    }
  }

  // ---------- file picker (import a backup), back button ----------

  private class Chrome extends WebChromeClient {
    @Override
    public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
      if (fileCallback != null) fileCallback.onReceiveValue(null);
      fileCallback = callback;
      try {
        startActivityForResult(params.createIntent(), PICK_FILE);
        return true;
      } catch (ActivityNotFoundException e) {
        fileCallback = null;
        return false;
      }
    }
  }

  @Override
  protected void onActivityResult(int request, int result, Intent data) {
    if (request == PICK_FILE && fileCallback != null) {
      fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
      fileCallback = null;
      return;
    }
    if (request == SAVE_FILE) {
      byte[] bytes = pendingSave;
      pendingSave = null;
      if (result == RESULT_OK && data != null && data.getData() != null && bytes != null) {
        try (OutputStream o = getContentResolver().openOutputStream(data.getData())) {
          o.write(bytes);
          Toast.makeText(this, "Fichier enregistré.", Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
          Toast.makeText(this, "Enregistrement impossible.", Toast.LENGTH_LONG).show();
        }
      }
      return;
    }
    if (request == PICK_BACKUP_FOLDER) {
      if (result == RESULT_OK && data != null && data.getData() != null) {
        try {
          BackupFolder.remember(this, data.getData());
          web.evaluateJavascript("window.__backupChosen && window.__backupChosen()", null);
        } catch (SecurityException e) {
          Toast.makeText(this, "Ce dossier ne peut pas être utilisé.", Toast.LENGTH_LONG).show();
        }
      }
      return;
    }
    super.onActivityResult(request, result, data);
  }

  @Override
  public void onBackPressed() {
    if (web.canGoBack()) web.goBack();
    else super.onBackPressed();
  }

  // ---------- helpers ----------

  private void openExternal(Uri u) {
    try {
      startActivity(new Intent(Intent.ACTION_VIEW, u));
    } catch (ActivityNotFoundException e) {
      Toast.makeText(this, "Aucune application pour ouvrir ce lien.", Toast.LENGTH_SHORT).show();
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
