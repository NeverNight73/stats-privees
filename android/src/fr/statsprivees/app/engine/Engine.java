package fr.statsprivees.app.engine;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * createApp() of server.js for the Java engine: the database, the images, the reader monitor, the
 * tracker, the backup and sync folder and the /api/ routes, wired together.
 *
 * api.request() may be called from any thread except the screen's: the routes that read the networks
 * block until the reading is done, the others answer at once, even during a reading.
 */
public final class Engine implements Api.Readings {
  public final Store store;
  public final Media media;
  public final Health health;
  public final Tracker tracker;
  public final Backup backup;
  public final Api api;
  private final Updates updates;
  private final Log log;
  private ScheduledThreadPoolExecutor timers;

  /** The app's delays between accounts and pages. */
  public Engine(File dataDir, Net net, Backup.Target folder, Log log) {
    this(dataDir, net, folder, log, 2500, 700);
  }

  public Engine(File dataDir, Net net, Backup.Target folder, Log log, long betweenAccountsMs, long tiktokDelayMs) {
    store = Store.open(dataDir);
    media = new Media(new File(dataDir, "media"), net);
    health = new Health(store, net, log);
    tracker = new Tracker(store, net, media, log, betweenAccountsMs, tiktokDelayMs, null, health);
    backup = new Backup(dataDir, store, folder, log, this::synced);
    updates = new Updates(net, Api.version, log);
    api = new Api(store, this);
    this.log = log;
  }

  /** Start the automatic readings, backups and exchanges. */
  public synchronized void start() {
    tracker.schedule();
    health.start();
    if (timers != null) return;
    timers = Tracker.daemon("stats-folder", 2); // the folder may be slow: the update check does not wait for it
    every(3000, 30000, backup::sync);
    every(20000, 3600000, () -> backup.run(false));
    every(30000, 6 * 3600000, this::checkUpdate);
  }

  private void every(long firstMs, long periodMs, Runnable job) {
    timers.scheduleWithFixedDelay(() -> {
      try {
        job.run();
      } catch (Throwable e) {
        log.error("[timer]", e); // an escaping error would cancel the next runs
      }
    }, firstMs, periodMs, TimeUnit.MILLISECONDS);
  }

  /** Stop them and write what is waiting. */
  public synchronized void stop() {
    if (timers != null) timers.shutdown();
    timers = null;
    tracker.stop();
    health.stop();
    synchronized (store) {
      store.flush();
    }
  }

  /** Another device's file brought changes in: drop the images of what it deleted. */
  private void synced(Map<String, Object> removed) {
    List<String> keepFor = new ArrayList<>();
    synchronized (store) {
      for (Object a : store.listAccounts()) keepFor.add(Js.string(Js.get(a, "id")) + "_");
    }
    for (Object id : Js.arr(removed.get("accounts"))) media.removeByPrefix(Js.string(id) + "_", keepFor);
    for (Object id : Js.arr(removed.get("watch"))) media.removeByPrefix("watch_" + Js.string(id));
    tracker.reschedule();
  }

  /** Newer release published on GitHub, or null; raises one alert per new version. */
  private Map<String, Object> checkUpdate() {
    synchronized (store) {
      if (!Js.truthy(store.settings().get("checkUpdates"))) return null;
    }
    Map<String, Object> found = updates.check();
    if (found == null) return null;
    List<Object> added;
    synchronized (store) {
      added = Js.arr(Js.clone(store.addAlerts(Js.list(Js.obj(
          "key", "update:" + found.get("version"),
          "type", "update",
          "accountId", null,
          "title", "Mise à jour " + found.get("version") + " disponible",
          "body", "Ouvre Statistique Réseaux pour la télécharger.")))));
      if (!added.isEmpty()) store.save();
    }
    tracker.emit(added);
    return found;
  }

  /**
   * One reading for the widgets and notifications while the app is closed (background.js): reads what is
   * due, exchanges with the other devices, checks the reminders of the day. Blocks; no timer needed.
   * @param all every account, even those read recently (the button of a widget)
   * @return the rows of the widgets as JSON, or null when nothing is new
   */
  public String backgroundRefresh(boolean all) {
    try {
      boolean readings;
      synchronized (store) {
        readings = Js.truthy(store.settings().get("autoRefreshHours"));
      }
      // 0: automatic readings switched off; the folder sync and the day's reminders still run
      Map<String, Object> result = all || readings ? tracker.refreshAll(!all, false) : null;
      Map<String, Object> synced = backup.sync(); // a folder out of reach is in its error, not thrown
      tracker.checkDaily();
      synchronized (store) {
        store.flush();
      }
      return Js.truthy(Js.get(result, "ok")) || Js.truthy(synced.get("added")) ? widgetRows() : null;
    } catch (RuntimeException e) {
      log.error("[background]", e);
      return null;
    }
  }

  /** Rows of the widgets as JSON, from the database as it is. */
  public String widgetRows() {
    synchronized (store) {
      double now = Js.now();
      return Json.stringify(Widgets.rows(api.accounts(), id -> Widgets.days(store.snapshots(id), now, Widgets.DAYS)));
    }
  }

  /** What the widgets were last drawn from: the data's revision and the day. */
  private String widgetState;

  /** widgetRows(), or null when neither the data nor the day changed since the last call. */
  public String newWidgetRows() {
    synchronized (store) {
      String state = store.revision() + " " + Metrics.dayKey((double) Js.now());
      if (state.equals(widgetState)) return null;
      widgetState = state;
      return widgetRows();
    }
  }

  // ---------- what the routes ask for ----------

  @Override
  public boolean isRefreshing(String id) {
    return tracker.isRefreshing(id);
  }

  @Override
  public void reschedule() {
    tracker.reschedule();
  }

  @Override
  public void removeMedia(String prefix, List<String> keepFor) {
    media.removeByPrefix(prefix, keepFor);
  }

  @Override
  public Map<String, Object> addAccount(String platform, String input) {
    return tracker.addAccount(platform, input);
  }

  @Override
  public Map<String, Object> refreshAccount(String id) {
    return tracker.refreshAccount(id, true);
  }

  @Override
  public boolean startRefreshAll() {
    return tracker.startRefreshAll(true);
  }

  @Override
  public Map<String, Object> status() {
    return tracker.status();
  }

  @Override
  public Map<String, Object> addVideo(String input) {
    return tracker.addVideo(input);
  }

  @Override
  public Map<String, Object> refreshVideo(String id) {
    return tracker.refreshVideo(id);
  }

  @Override
  public Map<String, Object> healthInfo() {
    synchronized (store) {
      Map<String, Object> out = Js.map(Js.clone(store.health()));
      out.put("reference", Health.REFERENCE);
      out.put("brokenAfter", (long) Health.BROKEN_AFTER);
      out.put("checking", health.checking());
      return out;
    }
  }

  @Override
  public void healthCheck() {
    health.check(true);
  }

  @Override
  public Map<String, Object> update() {
    return checkUpdate();
  }

  @Override
  public Backup backup() {
    return backup;
  }
}
