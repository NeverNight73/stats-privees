import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import fr.statsprivees.app.engine.AlertText;
import fr.statsprivees.app.engine.Api;
import fr.statsprivees.app.engine.Backup;
import fr.statsprivees.app.engine.Engine;
import fr.statsprivees.app.engine.HttpNet;
import fr.statsprivees.app.engine.Js;
import fr.statsprivees.app.engine.Log;
import java.io.File;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.Executors;

/**
 * Development tool of scripts/phone-sim.mjs: the engine of the Android app on the PC, in place of
 * LocalEngine.java. One local address: POST /ask?m=GET&u=/api/accounts (body = the request's), POST
 * /background, POST /language?l=en. The process ends when its input is closed.
 * Usage: java SimEngine <port> <data folder> <backup folder> <version>
 */
public final class SimEngine {
  static final class Folder implements Backup.Target {
    final Path dir;

    Folder(Path dir) {
      this.dir = dir;
    }

    public String kind() {
      return "android";
    }

    public String folder() {
      return dir.getFileName().toString();
    }

    public void save(byte[] text) throws IOException {
      Path current = dir.resolve("stats-privees-auto.json");
      if (Files.exists(current)) Files.move(current, dir.resolve("stats-privees-auto-precedente.json"), StandardCopyOption.REPLACE_EXISTING);
      Files.write(current, text);
    }

    public Map<String, String> stamps() {
      Map<String, String> out = new LinkedHashMap<>();
      File[] files = dir.toFile().listFiles();
      if (files != null) for (File f : files) if (f.isFile()) out.put(f.getName(), f.length() + ":" + f.lastModified());
      return out;
    }

    public String read(String name) {
      try {
        return new String(Files.readAllBytes(dir.resolve(name)), StandardCharsets.UTF_8);
      } catch (IOException e) {
        return null;
      }
    }

    public void write(String name, byte[] text) throws IOException {
      Files.write(dir.resolve(name), text);
    }
  }

  private static String query(HttpExchange x, String key) throws IOException {
    for (String p : x.getRequestURI().getRawQuery().split("&")) if (p.startsWith(key + "=")) return URLDecoder.decode(p.substring(key.length() + 1), "UTF-8");
    return "";
  }

  private static void send(HttpExchange x, int status, String body) throws IOException {
    byte[] b = body.getBytes(StandardCharsets.UTF_8);
    x.sendResponseHeaders(status, b.length == 0 ? -1 : b.length);
    if (b.length > 0) x.getResponseBody().write(b);
    x.close();
  }

  public static void main(String[] args) throws Exception {
    Api.version = args[3];
    Path folder = new File(args[2]).toPath();
    Files.createDirectories(folder);
    Log log = new Log() {
      public void error(String message, Throwable error) {
        System.out.println("[moteur] " + message + " " + error);
      }

      public void warn(String message) {
        System.out.println("[moteur] " + message);
      }

      public void info(String message) {}
    };
    Engine engine = new Engine(new File(args[1]), new HttpNet(), new Folder(folder), log);
    engine.tracker.onAlerts(alerts -> {
      for (Object a : alerts) System.out.println("[notification] " + String.join(" | ", AlertText.translate(a)));
    });
    HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), Integer.parseInt(args[0])), 0);
    server.setExecutor(Executors.newCachedThreadPool());
    server.createContext("/ask", x -> {
      String body = new String(x.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
      Api.Response r = engine.api.request(query(x, "m"), query(x, "u"), body.isEmpty() ? null : body);
      x.getResponseHeaders().set("x-status", String.valueOf(r.status));
      if (r.headers.get("content-type") != null) x.getResponseHeaders().set("x-type", r.headers.get("content-type"));
      if (r.headers.get("content-disposition") != null) x.getResponseHeaders().set("x-disposition", URLEncoder.encode(r.headers.get("content-disposition"), "UTF-8").replace("+", "%20"));
      send(x, 200, r.body == null ? "" : r.body);
    });
    server.createContext("/background", x -> send(x, 200, Js.string(engine.backgroundRefresh(false))));
    server.createContext("/language", x -> {
      AlertText.language = query(x, "l");
      send(x, 200, "ok");
    });
    engine.start();
    server.start();
    System.out.println("prêt");
    while (System.in.read() >= 0) {
      // until phone-sim.mjs ends
    }
    engine.stop();
    System.exit(0);
  }
}
