package fr.statsprivees.app;

import android.content.Context;
import android.util.Log;

import fr.statsprivees.app.engine.AlertText;
import fr.statsprivees.app.engine.Api;
import fr.statsprivees.app.engine.Engine;
import fr.statsprivees.app.engine.HttpNet;
import fr.statsprivees.app.engine.Js;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The engine of the app (engine/): one for the whole process, shared by the screen (MainActivity) and
 * the background reading (RefreshJob), so only one ever writes the data. Everything runs on its own
 * threads: nothing here may be waited for on the screen's.
 */
final class LocalEngine {
  private static final String TAG = "StatsEngine";
  private static final String PREFS = "engine";
  private static LocalEngine one;

  private final Context context;
  private final ExecutorService requests = Executors.newCachedThreadPool(r -> thread(r, "stats-request"));
  /** Start, stop and write, in the order they were asked. */
  private final ExecutorService control = Executors.newSingleThreadExecutor(r -> thread(r, "stats-control"));
  private Engine engine;
  /** The screen the timers run for: the end of an older one must not stop them. */
  private volatile Object owner;

  private LocalEngine(Context context) {
    this.context = context;
  }

  static synchronized LocalEngine get(Context c) {
    if (one == null) one = new LocalEngine(c.getApplicationContext());
    return one;
  }

  private static Thread thread(Runnable r, String name) {
    Thread t = new Thread(r, name);
    t.setDaemon(true);
    return t;
  }

  /** Opens the database the first time. Throws when it cannot be read: tried again at the next call. */
  private synchronized Engine engine() {
    if (engine != null) return engine;
    Api.version = version();
    AlertText.language = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        .getString("language", "fr".equals(Locale.getDefault().getLanguage()) ? "fr" : "en");
    Engine e = new Engine(new File(context.getFilesDir(), "data"), new HttpNet(), new BackupFolder.Target(context), LOG);
    // every newly raised alert becomes an Android notification (dropped while they are off)
    e.tracker.onAlerts((List<Object> alerts) -> {
      for (Object a : alerts) {
        String[] text = AlertText.translate(a);
        Notifier.show(context, Js.string(Js.get(a, "key")), text[0], text[1]);
      }
    });
    engine = e;
    return e;
  }

  /** public/lib/version.js, the same number as on the PC. */
  private String version() {
    try (InputStream in = context.getAssets().open("web/public/lib/version.js")) {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] buf = new byte[1024];
      for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
      Matcher m = Pattern.compile("VERSION = '([0-9.]+)'").matcher(out.toString("UTF-8"));
      if (m.find()) return m.group(1);
    } catch (IOException e) {
      Log.w(TAG, e);
    }
    return "0.0.0";
  }

  /** Language of the page, kept for the notifications raised while it is closed. */
  void language(String language) {
    AlertText.language = "en".equals(language) ? "en" : "fr";
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("language", AlertText.language).apply();
  }

  /** The app is on screen: automatic readings, backups and exchanges. */
  void start(Object screen) {
    owner = screen;
    control(() -> {
      if (owner == screen) engine().start();
    });
  }

  void stop(Object screen) {
    control(() -> {
      if (owner != screen) return;
      owner = null;
      engine().stop();
    });
  }

  /** Android may end the app at any time once it is hidden: write what is waiting. */
  void flush() {
    control(() -> {
      Engine e = engine();
      synchronized (e.store) {
        e.store.flush();
      }
    });
  }

  private void control(Runnable r) {
    control.execute(() -> {
      try {
        r.run();
      } catch (RuntimeException e) {
        Log.e(TAG, "control", e); // the page shows why the database cannot be opened
      }
    });
  }

  /** One request of the page. `done` gets the answer on another thread, whatever happens. */
  void ask(String method, String url, String body, Consumer<Answer> done) {
    requests.execute(() -> {
      Answer answer;
      try {
        answer = new Answer(engine().api.request(method, url, body));
      } catch (Throwable e) { // the page would wait for ever
        Log.e(TAG, method + " " + url, e);
        answer = new Answer(e);
      }
      done.accept(answer);
    });
  }

  /** What the page gets back, kept until it comes to fetch it (EngineHost). */
  static final class Answer {
    final int status;
    final String type;
    final String disposition;
    final String body;

    Answer(Api.Response r) {
      status = r.status;
      type = r.headers.get("content-type");
      disposition = r.headers.get("content-disposition");
      body = r.body == null ? "" : r.body;
    }

    Answer(Throwable e) {
      status = 500;
      type = "application/json; charset=utf-8";
      disposition = null;
      body = fr.statsprivees.app.engine.Json.stringify(Js.obj("error", String.valueOf(e.getMessage() != null ? e.getMessage() : e)));
    }
  }

  /**
   * One reading while the app is closed (RefreshJob). Blocks.
   * @param all every account, even those that are not due (the arrow of a widget)
   * @return the widgets' rows, null when nothing is new
   */
  String background(boolean all) {
    return engine().backgroundRefresh(all);
  }

  /** The page has new figures: the widgets follow. */
  void widgets() {
    control(() -> {
      String rows = engine().newWidgetRows();
      if (rows != null) StatsWidget.store(context, rows);
    });
  }

  private static final fr.statsprivees.app.engine.Log LOG = new fr.statsprivees.app.engine.Log() {
    @Override
    public void error(String message, Throwable error) {
      Log.e(TAG, message, error);
    }

    @Override
    public void warn(String message) {
      Log.w(TAG, message);
    }

    @Override
    public void info(String message) {
      Log.i(TAG, message);
    }
  };
}
