import fr.statsprivees.app.engine.AlertText;
import fr.statsprivees.app.engine.Api;
import fr.statsprivees.app.engine.Backup;
import fr.statsprivees.app.engine.Diagnostic;
import fr.statsprivees.app.engine.Engine;
import fr.statsprivees.app.engine.Js;
import fr.statsprivees.app.engine.Json;
import fr.statsprivees.app.engine.Log;
import fr.statsprivees.app.engine.Net;
import java.io.File;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Plays a list of requests on the Java engine, for test/java-engine.test.js, which plays the same list
 * on the JavaScript engine and compares the answers.
 * Usage: java EngineCheck <dataDir> <requests.json> <nowMs> <version>   (prints a JSON array of answers)
 */
public final class EngineCheck {
  static volatile long now;

  /** tableNet() of test/java-engine.test.js. */
  static final class TableNet implements Net {
    volatile List<Object> table = new ArrayList<>();
    final List<String> calls = Collections.synchronizedList(new ArrayList<String>());

    private Reply answer(String kind, String url, Map<String, String> headers) {
      Map<String, Object> h = new LinkedHashMap<>();
      if (headers != null) h.putAll(headers);
      calls.add(kind + " " + url + " " + Json.stringify(h));
      for (Object o : table) {
        List<Object> row = Js.arr(o);
        if (!url.startsWith((String) row.get(0))) continue;
        Map<String, Object> r = Js.map(row.get(1));
        if (r.get("error") != null) {
          Object status = r.get("status");
          throw new FetchError((String) r.get("error"), status == null ? null : ((Number) status).intValue(), url);
        }
        String text = (String) r.get("text");
        String base64 = (String) r.get("base64");
        byte[] bytes = base64 != null ? Base64.getDecoder().decode(base64) : text.getBytes(StandardCharsets.UTF_8);
        Object body = kind.equals("buffer") ? bytes : (Object) new String(bytes, StandardCharsets.UTF_8);
        return new Reply(body, row.size() > 2 ? (String) row.get(2) : url, 200, "");
      }
      throw new FetchError("Page introuvable (404)", 404, url);
    }

    @Override
    public Reply text(String url, Map<String, String> headers) {
      return answer("text", url, headers);
    }

    @Override
    public Reply buffer(String url, Map<String, String> headers) {
      return answer("buffer", url, headers);
    }
  }

  /** tableFolder() of test/java-engine.test.js. */
  static final class TableFolder implements Backup.Target {
    final Map<String, Object> files = new LinkedHashMap<>();
    final Map<String, Long> versions = new LinkedHashMap<>();
    String name = "";
    boolean refuses;
    List<Object> unreadable = new ArrayList<>();
    final List<Object> reads = new ArrayList<>();

    void put(String file, String text) {
      files.put(file, text);
      Long v = versions.get(file);
      versions.put(file, v == null ? 1 : v + 1);
    }

    @Override
    public String kind() {
      return "android";
    }

    @Override
    public String folder() {
      return name;
    }

    @Override
    public void save(byte[] text) throws IOException {
      if (files.get("stats-privees-auto.json") != null) put("stats-privees-auto-precedente.json", (String) files.get("stats-privees-auto.json"));
      write("stats-privees-auto.json", text);
    }

    @Override
    public Map<String, String> stamps() {
      Map<String, String> out = new LinkedHashMap<>();
      for (String f : files.keySet()) out.put(f, f.contains("sans-date") ? null : versions.get(f) + ":" + ((String) files.get(f)).length());
      return out;
    }

    @Override
    public String read(String file) {
      reads.add(file);
      return unreadable.contains(file) ? null : (String) files.get(file);
    }

    @Override
    public void write(String file, byte[] text) throws IOException {
      if (refuses) throw new IOException("Écriture impossible dans ce dossier.");
      put(file, new String(text, StandardCharsets.UTF_8));
    }
  }

  public static void main(String[] args) throws Exception {
    now = Long.parseLong(args[2]);
    Js.clock = () -> now;
    Api.randomSuffix = () -> "i"; // the JS side runs with Math.random() = 0.5, whose base-36 digits are "i"
    Api.version = args[3];
    TableNet net = new TableNet();
    Diagnostic.platform = args[4];
    Diagnostic.runtime = args[5];
    TableFolder folder = new TableFolder();
    Engine engine = new Engine(new File(args[0]), net, folder, Log.NONE, 0, 0);
    List<Object> notified = Collections.synchronizedList(new ArrayList<Object>());
    engine.tracker.onAlerts(alerts -> {
      for (Object a : alerts) notified.add(notification(a));
    });
    String text = new String(Files.readAllBytes(new File(args[1]).toPath()), StandardCharsets.UTF_8);
    List<Object> out = new ArrayList<>();
    for (Object o : Js.arr(Json.parse(text))) {
      Map<String, Object> req = Js.map(o);
      if (req.get("at") != null) now = ((Number) req.get("at")).longValue();
      if (req.get("net") != null) net.table = Js.arr(req.get("net"));
      if (req.containsKey("folder")) folder.name = (String) req.get("folder");
      if (req.containsKey("refuses")) folder.refuses = Boolean.TRUE.equals(req.get("refuses"));
      if (req.containsKey("unreadable")) folder.unreadable = Js.arr(req.get("unreadable"));
      if (req.get("files") != null) {
        for (Map.Entry<String, Object> f : Js.map(req.get("files")).entrySet()) {
          if (f.getValue() != null) folder.put(f.getKey(), (String) f.getValue());
          else folder.files.remove(f.getKey());
        }
      }
      folder.reads.clear();
      notified.clear();
      net.calls.clear();
      if (req.get("translate") != null) {
        List<Object> texts = new ArrayList<>();
        for (Object a : Js.arr(req.get("translate"))) texts.add(notification(a));
        out.add(texts);
        continue;
      }
      Object widget = null;
      if (Boolean.TRUE.equals(req.get("background"))) widget = engine.backgroundRefresh(false);
      if (Boolean.TRUE.equals(req.get("sync"))) engine.backup.sync();
      if (Boolean.TRUE.equals(req.get("backup"))) engine.backup.run(false);
      if (req.get("url") == null) {
        out.add(Js.obj("widget", widget, "calls", sorted(net), "folder", Js.clone(folder.files), "reads", Js.clone(folder.reads), "notified", new ArrayList<>(notified)));
        continue;
      }
      Object body = req.get("body");
      Api.Response r = engine.api.request((String) req.get("method"), (String) req.get("url"), body == null ? null : Json.stringify(body));
      while (Boolean.TRUE.equals(engine.status().get("refreshingAll"))) Thread.sleep(2);
      out.add(Js.obj(
          "status", (long) r.status,
          "type", r.headers.get("content-type"),
          "disposition", r.headers.get("content-disposition"),
          "body", r.body,
          "calls", sorted(net),
          "folder", Js.clone(folder.files),
          "reads", Js.clone(folder.reads),
          "notified", new ArrayList<>(notified)));
    }
    engine.stop();
    PrintWriter w = new PrintWriter(new OutputStreamWriter(System.out, StandardCharsets.UTF_8));
    w.print(Json.stringify(out));
    w.flush();
  }

  private static List<Object> sorted(TableNet net) {
    synchronized (net.calls) {
      List<Object> calls = new ArrayList<>();
      List<String> sorted = new ArrayList<>(net.calls);
      Collections.sort(sorted);
      calls.addAll(sorted);
      return calls;
    }
  }

  /** What Android would show, in both languages. */
  private static Object notification(Object alert) {
    List<Object> out = new ArrayList<>();
    out.add(Js.get(alert, "key"));
    for (String language : new String[] {"fr", "en"}) {
      AlertText.language = language;
      Collections.addAll(out, (Object[]) AlertText.translate(alert));
    }
    return out;
  }
}
