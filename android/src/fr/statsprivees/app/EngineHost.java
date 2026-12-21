package fr.statsprivees.app;

import android.content.Context;
import android.graphics.Color;
import android.net.Uri;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;

/**
 * Between the page and the engine: the app's files at https://statsprivees.app/, and the requests of
 * the page (android/web/phone/boot.js). A request never waits on the page's thread: it asks with
 * window.Native.engineAsk(), is told when the answer is ready, then fetches it at /__answer.
 */
class EngineHost {
  static final String HOST = "statsprivees.app";
  static final String HOME = "https://" + HOST + "/";

  private final Context context;
  private final LocalEngine engine;
  /** Tells the page that the answer `id` is ready. */
  private final Consumer<String> ready;
  private final Map<String, LocalEngine.Answer> answers = new ConcurrentHashMap<>();

  EngineHost(Context context, Consumer<String> ready) {
    this.context = context.getApplicationContext();
    this.engine = LocalEngine.get(context);
    this.ready = ready;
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
      if (path.equals("/__answer")) return answer(u.getQueryParameter("id"));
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
    else if (p.startsWith("/phone/")) a = p.substring(1);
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

  /**
   * An answer of the engine, given once. Its status travels in a header: Android refuses to serve
   * some of them (3xx) and the page needs the exact one.
   */
  private WebResourceResponse answer(String id) throws IOException {
    LocalEngine.Answer a = id == null ? null : answers.remove(id);
    if (a == null) return text(404, "Introuvable");
    Map<String, String> h = noStore();
    h.put("x-status", String.valueOf(a.status));
    if (a.type != null) h.put("x-type", a.type);
    if (a.disposition != null) h.put("x-disposition", Uri.encode(a.disposition));
    return new WebResourceResponse("application/octet-stream", null, 200, "OK", h, new ByteArrayInputStream(a.body.getBytes("UTF-8")));
  }

  /** Cached avatars and thumbnails (written by the engine under data/media/). */
  private WebResourceResponse media(String name) throws IOException {
    if (!name.matches("[\\w-]{1,140}\\.img")) return text(404, "Introuvable");
    File f = new File(context.getFilesDir(), "data/media/" + name);
    if (!f.isFile()) return text(404, "Introuvable");
    byte[] bytes = readAll(new FileInputStream(f));
    return new WebResourceResponse(imageType(bytes), null, 200, "OK", noStore(), new ByteArrayInputStream(bytes));
  }

  /** window.Native: the engine, the widgets and the notifications. MainActivity adds what needs the user. */
  class Bridge {
    /** The page starts. Answers of the page before it will not be fetched any more. */
    @JavascriptInterface
    public void engineOpen(String language) {
      answers.clear();
      engine.language(language);
    }

    /** One request (body: JSON text or null). Returns at once. */
    @JavascriptInterface
    public void engineAsk(final String id, String method, String url, String body) {
      if (id == null || !id.matches("[a-z0-9-]{1,40}")) return;
      engine.ask(method, url, body, answer -> {
        answers.put(id, answer);
        ready.accept(id);
      });
    }

    /** The home screen widgets are drawn again when the figures have changed. */
    @JavascriptInterface
    public void updateWidgets() {
      engine.widgets();
    }

    /** Colours of the theme for the widgets: {mode, light: {name: colour}, dark: {…}} (WidgetArt). */
    @JavascriptInterface
    public void setWidgetTheme(String json) {
      if (json != null && json.length() < 4000) StatsWidget.theme(context, json);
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
