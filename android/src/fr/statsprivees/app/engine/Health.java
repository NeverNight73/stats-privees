package fr.statsprivees.app.engine;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * Port of src/health.js: do the YouTube and TikTok page readers still work?
 * Every account reading feeds it, and once a day a large public reference account is read (the daily
 * check). When a site changes its page, the user gets one clear alert instead of numbers that silently
 * stop moving; another alert says when it works again.
 *
 * Threads: record() and summary() take the store's lock for an instant. check() waits on the network,
 * without the lock: never call it while holding it (it refuses).
 */
public final class Health {
  private static final long HOUR = 3600000L;
  public static final long CHECK_EVERY_MS = 24 * HOUR;
  /** Unreadable pages in a row (any account of the platform, or the daily check) before alerting. */
  public static final int BROKEN_AFTER = 3;
  /** Public reference accounts read by the daily check: official, huge, not going anywhere. */
  public static final Map<String, Object> REFERENCE = Collections.unmodifiableMap(Js.obj("youtube", "@YouTube", "tiktok", "@tiktok"));
  public static final List<String> PLATFORMS = Collections.unmodifiableList(Arrays.asList("youtube", "tiktok"));

  /** Reads one account (YouTube.fetchYouTube, TikTok.fetchTikTok). */
  public interface Fetcher {
    Map<String, Object> fetch(Object input, Net net, Map<String, Object> opts);
  }

  private final Store store;
  private final Net net;
  private final Log log;
  private final Js.Clock now;
  private final Map<String, Fetcher> fetchers;
  private final Object taskLock = new Object();
  /** The check in progress, or null. Guarded by taskLock for writing. */
  private volatile FutureTask<Map<String, Object>> running;
  private final Object timerLock = new Object();
  private ScheduledThreadPoolExecutor timer;

  /** With the real readers and clock. */
  public Health(Store store, Net net, Log log) {
    this(store, net, log, null, null);
  }

  /** @param now null = Js.now(); @param fetchers by platform, null = the real readers */
  public Health(Store store, Net net, Log log, Js.Clock now, Map<String, Fetcher> fetchers) {
    this.store = store;
    this.net = net;
    this.log = log == null ? Log.NONE : log;
    this.now = now == null ? Js::now : now;
    if (fetchers == null) {
      fetchers = new HashMap<>();
      fetchers.put("youtube", YouTube::fetchYouTube);
      fetchers.put("tiktok", TikTok::fetchTikTok);
    }
    this.fetchers = fetchers;
  }

  /**
   * reader  = the page came back but the app could not read it (site change, or a captcha page)
   * blocked = the site refused (403/429): usually temporary
   * offline = no answer at all (no internet, timeout)
   * site    = the site answered with an error (5xx...)
   * account = about one account only (not found, renamed, private): says nothing about the reader
   */
  public static String classifyError(Throwable err) {
    if (err instanceof Net.FetchError) {
      Integer status = ((Net.FetchError) err).status;
      if (status == null || status == 0) return "offline";
      return status == 429 || status == 403 ? "blocked" : "site";
    }
    return err instanceof Errors.ScrapeError ? "reader" : "account";
  }

  /** err.message */
  static String message(Throwable err) {
    return err.getMessage() == null ? String.valueOf(err) : err.getMessage();
  }

  /** What a good reading of a reference account must contain. */
  private static String checkResult(String platform, Map<String, Object> r) {
    if (!Js.truthy(Js.get(r, "name"))) return "nom du compte introuvable dans la page";
    if (!(Js.toNumber(Js.get(Js.get(r, "stats"), "followers")) > 0)) return "nombre d’abonnés illisible";
    List<Object> videos = Js.arr(Js.get(r, "videos"));
    if (platform.equals("youtube") && (videos == null || videos.isEmpty())) return "liste des vidéos vide";
    return null;
  }

  public List<Object> record(Object platform, Throwable err) {
    return record(platform, err, "account");
  }

  /**
   * Feed one reading outcome (err = null when it worked).
   * @param source "account", or "check" = the daily reading of the reference account
   * @return the alerts raised (copies: free to use without the lock)
   */
  public List<Object> record(Object platform, Throwable err, String source) {
    synchronized (store) {
      Map<String, Object> h = PLATFORMS.contains(platform) ? Js.map(store.health().get((String) platform)) : null;
      List<Object> raised = new ArrayList<>();
      if (h == null) return raised;
      String t = Js.iso(now.now());
      String name = platform.equals("youtube") ? "YouTube" : "TikTok";
      if ("check".equals(source)) {
        h.put("checkedAt", t);
        h.put("checkOk", err == null);
      }
      if (err == null) {
        if ("reader".equals(h.get("status"))) {
          Object since = h.get("brokenSince");
          raised.addAll(store.addAlerts(Js.list(Js.obj(
              "key", "reader-ok:" + platform + ":" + t,
              "type", "reader",
              "title", "Les chiffres " + name + " s’actualisent de nouveau",
              "body", "L’app relit " + name + " normalement" + (Js.truthy(since) ? " (en panne depuis le " + Alerts.frDayMonth(since) + ")" : "") + ".")), t));
        }
        h.put("status", "ok");
        h.put("failStreak", 0L);
        h.put("lastOkAt", t);
        h.put("brokenSince", null);
        h.put("message", null);
      } else {
        String kind = classifyError(err);
        if (!kind.equals("account")) {
          String message = Js.slice(message(err), 300);
          h.put("lastFailAt", t);
          h.put("message", message);
          if (kind.equals("reader")) {
            Number streak = Js.number(Js.toNumber(h.get("failStreak")) + 1);
            h.put("failStreak", streak);
            if (Js.d(streak) >= BROKEN_AFTER && !"reader".equals(h.get("status"))) {
              h.put("status", "reader");
              h.put("brokenSince", t);
              raised.addAll(store.addAlerts(Js.list(Js.obj(
                  "key", "reader:" + platform + ":" + t,
                  "type", "reader",
                  "title", "Les chiffres " + name + " ne s’actualisent plus",
                  "body", name + " renvoie une page que l’app ne sait plus lire (« " + Js.slice(message, 160) + " »). Si ça dure plus d’un jour, " + name
                      + " a sans doute changé sa page : l’app doit être mise à jour. Détails dans Réglages › État des lecteurs.")), t));
            }
          } else if (!"reader".equals(h.get("status"))) {
            h.put("status", kind); // temporary trouble: shown in Réglages, no alert
          }
        }
      }
      store.saveLater();
      return Js.arr(Js.clone(raised));
    }
  }

  public Map<String, Object> check() {
    return check(false);
  }

  /**
   * Daily reading of the reference accounts, for the platforms the user follows. Blocks until done
   * (a second caller waits for the check in progress).
   * @return a copy of store.health
   */
  public Map<String, Object> check(boolean force) {
    Tracker.mustNotHold(store);
    final Set<Object> used = new HashSet<>();
    boolean due;
    synchronized (store) {
      for (Object a : store.listAccounts()) used.add(Js.get(a, "platform"));
      for (Object w : store.watchList()) used.add(Js.get(w, "platform"));
      double last = Js.parseDate(store.health().get("lastCheckAt"));
      due = force || Double.isNaN(last) || now.now() - last >= CHECK_EVERY_MS;
    }
    used.retainAll(PLATFORMS);
    FutureTask<Map<String, Object>> task;
    boolean mine = false;
    synchronized (taskLock) {
      task = running;
      if (task == null && due && !used.isEmpty()) {
        task = new FutureTask<>(() -> readReferences(used));
        running = task;
        mine = true;
      }
    }
    if (task == null) return snapshot();
    if (mine) task.run();
    try {
      return task.get();
    } catch (ExecutionException e) {
      log.error("[readers]", e.getCause());
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
    }
    return snapshot();
  }

  private Map<String, Object> snapshot() {
    synchronized (store) {
      return Js.map(Js.clone(store.health()));
    }
  }

  private Map<String, Object> readReferences(Set<Object> used) {
    try {
      for (String p : PLATFORMS) {
        if (!used.contains(p)) continue;
        RuntimeException failed = null;
        try {
          Map<String, Object> opts = p.equals("tiktok") ? Js.obj("detailed", false, "delayMs", 0L, "withVideos", true) : Js.obj("withVideos", true);
          String problem = checkResult(p, fetchers.get(p).fetch(REFERENCE.get(p), net, opts));
          if (problem != null) failed = new Errors.ScrapeError("Compte de référence " + REFERENCE.get(p) + " : " + problem);
        } catch (RuntimeException e) {
          failed = e;
        }
        record(p, failed, "check");
      }
      synchronized (store) {
        store.health().put("lastCheckAt", Js.iso(now.now()));
        store.save();
        return snapshot();
      }
    } finally {
      synchronized (taskLock) {
        running = null;
      }
    }
  }

  public boolean checking() {
    return running != null;
  }

  /** Status of each reader, for the 30-second status poll. */
  public Map<String, Object> summary() {
    synchronized (store) {
      Map<String, Object> out = Js.obj();
      for (String p : PLATFORMS) out.put(p, Js.get(store.health().get(p), "status"));
      return out;
    }
  }

  /** First check 2 min after start, then every hour (it runs only once a day), on a thread of its own. */
  public void start() {
    synchronized (timerLock) {
      stop();
      timer = Tracker.daemon("stats-health", 1);
      timer.scheduleWithFixedDelay(() -> {
        try {
          check();
        } catch (RuntimeException e) {
          log.error("[readers]", e); // an escaping error would cancel the next runs
        }
      }, 2 * 60000L, HOUR, TimeUnit.MILLISECONDS);
    }
  }

  /** Cancel the timers. A check in progress ends by itself. */
  public void stop() {
    synchronized (timerLock) {
      if (timer != null) timer.shutdown();
      timer = null;
    }
  }
}
