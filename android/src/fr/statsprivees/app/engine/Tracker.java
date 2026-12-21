package fr.statsprivees.app.engine;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.CopyOnWriteArraySet;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;

/**
 * Port of src/tracker.js: fetch accounts, store snapshots, run the periodic automatic readings.
 *
 * Threads. The screens answer their requests inside synchronized (store), so this class takes that lock
 * only to read or write the store, never while it waits for the network, an image, a delay or another
 * reading. The methods that read the networks (addAccount, refreshAccount, refreshAll, addVideo,
 * refreshVideo) block until done and throw the reading's error: call them from a worker thread, without
 * the lock (they refuse it). A second caller for the same account waits for the reading in progress and
 * gets the same result. The accounts and videos they return are the live objects of the store: read or
 * change them inside synchronized (store).
 *
 * Locks are always taken in this order: store, timerLock, state. No untilQuiet() here, unlike the JS:
 * this engine has its own threads, a reading does not stop a finger that is scrolling.
 */
public final class Tracker {
  private static final long MIN = 60000L;
  private static final long HOUR = 60 * MIN;
  private static final long DAY = 24 * HOUR;
  private static final long MAX_TIMER_MS = 15 * MIN;
  /** Twitch is read through a rate-limited third party: never more often than this automatically. */
  public static final long TWITCH_MIN_MS = 5 * MIN;
  /** Bluesky, Mastodon and Telegram: public pages, never read more often than this automatically. */
  public static final long SOCIAL_MIN_MS = 2 * MIN;
  /**
   * decapi.me allows 100 requests per window and a reading takes up to 6: "refresh all" reads at
   * most this many Twitch accounts within TWITCH_MIN_MS, the least recently read first.
   */
  public static final int TWITCH_PER_PASS = 15;
  /** Thumbnails are compared once a day, on videos published less than 30 days ago. */
  private static final long THUMB_CHECK_MS = DAY;
  private static final long THUMB_WATCHED_MS = 30 * DAY;
  /** Recent videos are re-read at most this often; readings in between only fetch the counters. */
  public static final long VIDEO_REFRESH_MS = 30 * MIN;

  // ---------- when things are due ----------

  /** Date.parse(v ?? '') || 0 */
  private static double timeOr0(Object v) {
    double t = v instanceof String ? Js.parseDate(v) : Double.NaN;
    return Double.isNaN(t) ? 0 : t;
  }

  /** Date.parse(v ?? '') */
  private static double ms(Object v) {
    return v instanceof String ? Js.parseDate(v) : Double.NaN;
  }

  private static double failedAt(Object item) {
    return timeOr0(Js.get(Js.get(item, "lastError"), "at"));
  }

  /**
   * When an account is next due for an automatic refresh (ms).
   * After a failure: retry after the interval, but at least 5 min (never hammer a site
   * that just showed a captcha) and at most 1 h.
   */
  public static double accountDueAt(Object account, double hours) {
    Object platform = Js.get(account, "platform");
    // Twitch goes through a rate-limited third party; the other followers-only sites are read gently too.
    double interval = Math.max(hours * HOUR, "twitch".equals(platform) ? TWITCH_MIN_MS : Metrics.followersOnly(platform) ? SOCIAL_MIN_MS : 0);
    double ok = timeOr0(Js.get(account, "lastRefresh"));
    double failed = failedAt(account);
    return failed > ok ? failed + Math.min(Math.max(interval, 5 * MIN), HOUR) : ok + interval;
  }

  /**
   * Followed videos: every 15 min during their first 48 h (the hours that decide a video's fate),
   * then every hour. Independent of the account frequency, but off when automatic readings are off.
   */
  public static double watchDueAt(Object w, double now) {
    boolean young = now - ms(Js.get(w, "published")) < 2 * DAY;
    return Math.max(timeOr0(Js.get(w, "lastRefresh")), failedAt(w)) + (young ? 15 * MIN : HOUR);
  }

  /** How early an account may be refreshed with the others in the same run. */
  private static boolean isDue(Object account, double hours, double now) {
    return accountDueAt(account, hours) <= now + Math.min(60000, (hours * HOUR) / 2);
  }

  /** Earliest due time across accounts, or null when nothing is scheduled. */
  public static Number nextDueAt(List<Object> accounts, Object hours) {
    if (!Js.truthy(hours) || accounts.isEmpty()) return null;
    double min = Double.POSITIVE_INFINITY;
    for (Object a : accounts) min = Math.min(min, accountDueAt(a, Js.toNumber(hours)));
    return Js.number(min);
  }

  /** Short, stable tag for a key (FNV-1a): keeps two ids apart when cleaning the key made them equal. */
  private static String keyHash(String s) {
    int h = 0x811c9dc5;
    for (int i = 0; i < s.length(); i++) h = (h ^ s.charAt(i)) * 0x01000193;
    return Long.toString(h & 0xffffffffL, 36);
  }

  // ---------- threads ----------

  /** Waiting for the network with the store's lock would freeze the screens: refuse loudly instead. */
  static void mustNotHold(Store store) {
    if (Thread.holdsLock(store)) throw new IllegalStateException("Reading started while holding the store's lock");
  }

  /** Timer threads that never keep the app alive; shutdown() drops what was planned. */
  static ScheduledThreadPoolExecutor daemon(String name, int threads) {
    ScheduledThreadPoolExecutor e = new ScheduledThreadPoolExecutor(threads, r -> {
      Thread t = new Thread(r, name);
      t.setDaemon(true);
      return t;
    });
    e.setRemoveOnCancelPolicy(true);
    e.setExecuteExistingDelayedTasksAfterShutdownPolicy(false);
    return e;
  }

  private static void sleep(long delayMs) {
    if (delayMs <= 0) return;
    try {
      Thread.sleep(delayMs);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
    }
  }

  /** The result of a task run here or by another thread; its error is thrown as it was. */
  private static <T> T result(FutureTask<T> task) {
    try {
      return task.get();
    } catch (ExecutionException e) {
      Throwable cause = e.getCause();
      if (cause instanceof RuntimeException) throw (RuntimeException) cause;
      if (cause instanceof Error) throw (Error) cause;
      throw new IllegalStateException(cause);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new IllegalStateException("Interrupted", e);
    }
  }

  private interface Step {
    void run(int index);
  }

  /** step(0..count-1), at most `limit` at a time, on this thread and short-lived helpers. */
  private static void parallel(int count, int limit, Step step) {
    AtomicInteger next = new AtomicInteger();
    AtomicReference<Throwable> failed = new AtomicReference<>();
    Runnable worker = () -> {
      try {
        for (int i = next.getAndIncrement(); i < count && failed.get() == null; i = next.getAndIncrement()) step.run(i);
      } catch (RuntimeException | Error e) {
        failed.compareAndSet(null, e);
      }
    };
    List<Thread> helpers = new ArrayList<>();
    for (int i = 1; i < Math.min(limit, count); i++) {
      Thread t = new Thread(worker, "stats-images");
      t.setDaemon(true);
      t.start();
      helpers.add(t);
    }
    worker.run();
    boolean interrupted = false;
    for (Thread t : helpers) {
      while (t.isAlive()) {
        try {
          t.join();
        } catch (InterruptedException e) {
          interrupted = true;
        }
      }
    }
    if (interrupted) Thread.currentThread().interrupt();
    Throwable e = failed.get();
    if (e instanceof Error) throw (Error) e;
    if (e != null) throw (RuntimeException) e;
  }

  // ---------- state ----------

  private final Store store;
  private final Net net;
  private final Media media;
  private final Log log;
  private final long betweenAccountsMs;
  private final long tiktokDelayMs;
  private final Health health;
  private final Set<Consumer<List<Object>>> listeners = new CopyOnWriteArraySet<>();

  /** Last known live state per account: a failed live check does not forget "offline". Used under the store's lock. */
  private final Map<Object, Object> lastLive = new HashMap<>();

  /** Guards the fields below; held for an instant, and nothing else is locked meanwhile. */
  private final Object state = new Object();
  /** Readings in progress, by account id or "video:" + id. */
  private final Map<String, FutureTask<Map<String, Object>>> inflight = new LinkedHashMap<>();
  private FutureTask<Map<String, Object>> running;
  /** When refreshAll read Twitch accounts, to keep within the request window. */
  private final List<Double> twitchReads = new ArrayList<>();
  /** Counts readings started: the thumbnail sweep stops as soon as one begins. */
  private int readings = 0;
  private double sweptAt = 0;
  /** During a run over all the accounts the database is written once, at the end. */
  private volatile boolean batching = false;

  private final Object timerLock = new Object();
  private ScheduledThreadPoolExecutor timers;
  private ScheduledFuture<?> nextRun;
  private boolean active = false;
  private volatile String nextRunAt = null;

  /** The app's delays: 2.5 s between accounts, 0.7 s between TikTok pages. */
  public Tracker(Store store, Net net, Media media, Log log, Consumer<List<Object>> onAlerts, Health health) {
    this(store, net, media, log, 2500, 700, onAlerts, health);
  }

  /**
   * @param log null = Log.NONE
   * @param betweenAccountsMs pause between two accounts of refreshAll
   * @param tiktokDelayMs pause between two TikTok video pages
   * @param onAlerts first listener (see onAlerts()), or null
   * @param health reader monitor, or null
   */
  public Tracker(Store store, Net net, Media media, Log log, long betweenAccountsMs, long tiktokDelayMs, Consumer<List<Object>> onAlerts, Health health) {
    this.store = store;
    this.net = net;
    this.media = media;
    this.log = log == null ? Log.NONE : log;
    this.betweenAccountsMs = betweenAccountsMs;
    this.tiktokDelayMs = tiktokDelayMs;
    this.health = health;
    if (onAlerts != null) listeners.add(onAlerts);
  }

  /**
   * `fn` gets the newly raised alerts (copies) after each raise, on the thread of the reading and without
   * the store's lock. It must return quickly and not start a reading itself.
   * @return unsubscribe
   */
  public Runnable onAlerts(Consumer<List<Object>> fn) {
    listeners.add(fn);
    return () -> listeners.remove(fn);
  }

  /** Newly raised alerts go to every listener; a failing one never breaks a reading. */
  public void emit(List<Object> raised) {
    if (raised.isEmpty()) return;
    for (Consumer<List<Object>> fn : listeners) {
      try {
        fn.accept(raised);
      } catch (RuntimeException e) {
        log.error("[alerts]", e);
      }
    }
  }

  /** Copies of store alerts, to use without its lock. */
  private static List<Object> copy(List<Object> raised) {
    return Js.arr(Js.clone(raised));
  }

  /** Tell the reader monitor how a reading went (Health). */
  private void report(Object platform, Throwable err) {
    if (health == null) return;
    try {
      emit(health.record(platform, err));
    } catch (RuntimeException e) {
      log.error("[readers]", e);
    }
  }

  private void countReading() {
    synchronized (state) {
      readings++;
    }
  }

  /** Light readings can come every 30 s and a run covers all the accounts: these are written in batches. */
  private void save(boolean later) {
    synchronized (store) {
      if (later) store.saveLater();
      else store.save();
    }
  }

  /** An error is already on its way to the caller: a failed write must not hide it. */
  private void saveQuietly(boolean later) {
    try {
      save(later);
    } catch (RuntimeException ignored) {
      // the next write tries again
    }
  }

  // ---------- Twitch request window ----------

  /** @return 0 when a Twitch account may be read now, else when the next one may. */
  private double twitchFreeAt(double now) {
    synchronized (state) {
      twitchReads.removeIf(t -> !(now - t < TWITCH_MIN_MS));
      return twitchReads.size() < TWITCH_PER_PASS ? 0 : twitchReads.get(0) + TWITCH_MIN_MS;
    }
  }

  /** `list` without the Twitch accounts that have to wait for a later pass. */
  private List<Object> withTwitchCap(List<Object> list) {
    twitchFreeAt(Js.now());
    int free;
    synchronized (state) {
      free = Math.max(0, TWITCH_PER_PASS - twitchReads.size());
    }
    List<Object> twitch = new ArrayList<>();
    for (Object a : list) if ("twitch".equals(Js.get(a, "platform"))) twitch.add(a);
    twitch.sort((a, b) -> Double.compare(lastTry(a), lastTry(b)));
    Set<Object> allowed = Collections.newSetFromMap(new IdentityHashMap<>());
    allowed.addAll(twitch.subList(0, Math.min(free, twitch.size())));
    List<Object> out = new ArrayList<>();
    for (Object a : list) if (!"twitch".equals(Js.get(a, "platform")) || allowed.contains(a)) out.add(a);
    return out;
  }

  private static double lastTry(Object a) {
    return Math.max(timeOr0(Js.get(a, "lastRefresh")), failedAt(a));
  }

  private boolean dueNow(Object a, double hours, double now) {
    return isDue(a, hours, now) && !("twitch".equals(Js.get(a, "platform")) && twitchFreeAt(now) != 0);
  }

  // ---------- one reading ----------

  /** Reads the network: never under the lock. */
  private Map<String, Object> fetchFor(String platform, Object ref, boolean light, boolean avatar) {
    switch (platform) {
      case "twitch":
        return Twitch.fetchTwitch(ref, net, Js.obj("avatar", avatar));
      case "bluesky":
        return Social.fetchBluesky(ref, net);
      case "mastodon":
        return Social.fetchMastodon(ref, net);
      case "telegram":
        return Social.fetchTelegram(ref, net);
      case "youtube":
        return YouTube.fetchYouTube(ref, net, Js.obj("withVideos", !light));
      case "tiktok":
        return TikTok.fetchTikTok(ref, net, Js.obj("detailed", tiktokDetailed(), "delayMs", tiktokDelayMs, "withVideos", !light));
      default:
        throw new Errors.UserError("Plateforme inconnue.");
    }
  }

  private Object tiktokDetailed() {
    synchronized (store) {
      return Js.get(store.settings(), "tiktokDetailed");
    }
  }

  private static final String[] THUMB_KEYS = {"thumb", "thumbHash", "thumbAt", "thumbSrc", "published"};

  /** What trackThumb needs of a stored video, copied to be read without the lock. */
  private static Map<String, Object> thumbState(Object video) {
    Map<String, Object> out = new HashMap<>();
    for (String k : THUMB_KEYS) out.put(k, Js.get(video, k));
    return out;
  }

  private static Object orNull(Object v) {
    return v == Js.UNDEFINED ? null : v;
  }

  /** a ?? b */
  private static Object or(Object a, Object b) {
    return a != null && a != Js.UNDEFINED ? a : b;
  }

  /**
   * Cached thumbnail of a video, compared by content: YouTube keeps the same address when the
   * image changes, TikTok changes the address on every reading.
   * @param prev thumbState() of the stored video, or null
   * @param src where the address comes from: images of different sources are never compared
   * @return {thumb, thumbHash?, thumbAt?, thumbSrc?, thumbChange?: {from, to}}
   */
  private Map<String, Object> trackThumb(Map<String, Object> prev, Object url, String key, String src, Object published, String t) {
    Object stored = Js.truthy(Js.get(prev, "thumb")) && media.has(prev.get("thumb")) ? prev.get("thumb") : null;
    double now = Js.parseDate(t);
    boolean watched = Js.truthy(url) && Js.truthy(published) && now - ms(published) < THUMB_WATCHED_MS;
    Object thumb = stored != null ? stored : media.cache(url, key);
    Map<String, Object> plain = Js.obj("thumb", thumb);
    if (!watched || now - ms(Js.get(prev, "thumbAt")) < THUMB_CHECK_MS) return plain;
    Object prevSrc = Js.get(prev, "thumbSrc");
    // TikTok detail page unreadable this time: its fallback cover is another image file
    if (src.equals("e") && "d".equals(prevSrc) && Js.truthy(tiktokDetailed())) return plain;
    if (thumb == null) return plain;
    // nothing was stored: the image just cached is this reading's one, no second request
    byte[] fresh;
    if (stored != null) fresh = media.download(url);
    else {
      Media.Image image = media.read(thumb);
      fresh = image == null ? null : image.buf;
    }
    if (fresh == null) return Js.obj("thumb", thumb, "thumbAt", t);
    String hash = Media.imageHash(fresh);
    Map<String, Object> next = Js.obj("thumb", thumb, "thumbHash", hash, "thumbAt", t, "thumbSrc", src);
    String versioned = key + "_" + hash.substring(0, 12);
    Object prevHash = Js.get(prev, "thumbHash");
    boolean sameSource = src.equals(prevSrc);
    if (hash.equals(prevHash) && sameSource) {
      if (stored == null) next.put("thumb", or(media.save(versioned, fresh), thumb));
      return next;
    }
    // no comparable reference (older data, other source): replace the reference silently
    if (!Js.truthy(prevHash) || !sameSource) {
      // a recorded change may point to the current file: only overwrite it when none can
      next.put("thumb", or(media.save(Js.truthy(prevHash) ? versioned : key, fresh), thumb));
      return next;
    }
    // the old file stays, to show the image as it was before
    String changed = media.save(versioned, fresh);
    if (changed == null) return plain;
    next.put("thumb", changed);
    next.put("thumbChange", Js.obj("from", stored, "to", changed));
    return next;
  }

  /** Videos as detectAlerts reads them, copied: later readings change the stored ones. */
  private static List<Object> copyVideos(List<Object> videos) {
    List<Object> out = new ArrayList<>(videos.size());
    for (Object v : videos) {
      Map<String, Object> c = new LinkedHashMap<>(Js.map(v));
      if (c.get("stats") instanceof Map) c.put("stats", new LinkedHashMap<>(Js.map(c.get("stats"))));
      if (c.get("history") instanceof List) c.put("history", new ArrayList<>(Js.arr(c.get("history")))); // points never change
      out.add(c);
    }
    return out;
  }

  /** @return false when the account was deleted/replaced meanwhile (nothing written). */
  private boolean applyResult(Map<String, Object> account, String id, String platform, Map<String, Object> r, String t, boolean light) {
    String avatar = media.cache(Js.get(r, "avatarUrl"), id + "_avatar", DAY);
    List<Object> read = Js.arr(Js.get(r, "videos"));
    Object[] videos = new Object[read == null ? 0 : read.size()];
    if (videos.length > 0) {
      Map<Object, Map<String, Object>> known = new HashMap<>();
      synchronized (store) {
        for (Object v : store.videos(id)) known.put(Js.get(v, "id"), thumbState(v));
      }
      parallel(videos.length, 4, i -> {
        Map<String, Object> v = new LinkedHashMap<>(Js.map(read.get(i)));
        Object url = v.remove("thumbUrl");
        Map<String, Object> prev = known.get(Js.get(v, "id"));
        // TikTok: likes are only known when the video's own page was read
        String src = platform.equals("youtube") ? "y" : orNull(Js.get(Js.get(v, "stats"), "likes")) != null ? "d" : "e";
        Object published = or(Js.get(v, "published"), Js.get(prev, "published"));
        v.putAll(trackThumb(prev, url, id + "_v_" + Js.string(Js.get(v, "id")), src, published, t));
        videos[i] = v;
      });
    }

    Map<String, Object> wentLive = null;
    Object prevFollowers = null;
    Map<String, Object> accountCopy = null;
    List<Object> snapsCopy = null;
    List<Object> videosCopy = null;
    Object enabled = null;
    boolean here;
    List<String> keepFor = null;
    synchronized (store) {
      // Downloads take time: the account may have been deleted or replaced by an import.
      Map<String, Object> now = store.getAccount(id);
      here = now == account;
      if (now == null) {
        keepFor = new ArrayList<>();
        for (Object a : store.listAccounts()) keepFor.add(Js.string(Js.get(a, "id")) + "_");
      }
      if (here) {
        for (String k : new String[] {"name", "handle", "url", "ref", "meta"}) account.put(k, Js.get(r, k));
        account.put("lastRefresh", t);
        account.put("lastError", null);
        Object settings = store.settings().get("alerts");
        if (platform.equals("twitch")) {
          Object live = Js.get(r, "live");
          if (!Boolean.FALSE.equals(Js.get(settings, "live"))) wentLive = Alerts.liveAlert(account, or(Js.get(account, "live"), lastLive.get(id)), live);
          if (Js.truthy(live)) lastLive.put(id, live);
          account.put("live", live);
        }
        if (avatar != null) account.put("avatar", avatar);
        if (!light) {
          account.put("lastVideoRefresh", t);
          account.put("lastWarning", or(Js.get(r, "warning"), null));
          store.upsertVideos(id, Js.list(videos), t);
        }
        prevFollowers = orNull(Js.get(Metrics.lastWith(store.snapshots(id), "followers"), "followers"));
        Map<String, Object> snap = Js.obj("t", t);
        if (Js.map(Js.get(r, "stats")) != null) snap.putAll(Js.map(r.get("stats")));
        snap.put("source", "auto");
        store.addSnapshot(id, snap);
        accountCopy = new LinkedHashMap<>(account);
        snapsCopy = new ArrayList<>(store.snapshots(id));
        videosCopy = copyVideos(store.videos(id));
        enabled = Js.clone(settings);
      }
    }
    if (!here) {
      if (keepFor != null) media.removeByPrefix(id + "_", keepFor);
      return false;
    }

    // Looks at the whole history: done on the copies, without the lock.
    List<Object> found = Alerts.detectAlerts(accountCopy, prevFollowers, snapsCopy, videosCopy, enabled, Js.now());
    List<Object> raised;
    synchronized (store) {
      if (store.getAccount(id) != account) return false;
      raised = new ArrayList<>(store.addAlerts(found, t));
      if (wentLive != null) raised.addAll(store.addAlerts(Js.list(wentLive), t));
      // Followers goal reached: remember when, and say it once.
      Map<String, Object> g = Js.map(account.get("goal"));
      Object followers = orNull(Js.get(Js.get(r, "stats"), "followers"));
      if (g != null && !Js.truthy(Js.get(g, "reachedAt")) && followers != null && Js.toNumber(followers) >= Js.toNumber(Js.get(g, "target"))) {
        g.put("reachedAt", t);
        double target = Js.toNumber(Js.get(g, "target"));
        raised.addAll(store.addAlerts(Js.list(Js.obj(
            "key", "goal:" + id + ":" + Js.string(g.get("target")),
            "type", "milestone",
            "accountId", id,
            "title", "Objectif atteint : " + Js.string(account.get("name")) + " a " + Alerts.frNumber(target) + " abonnés",
            "body", Alerts.frNumber(Js.toNumber(followers)) + " abonnés, objectif fixé le " + Alerts.frDate(Js.get(g, "setAt")) + ".")), t));
      }
      raised = copy(raised);
    }
    emit(raised);
    save(light || batching);
    return true;
  }

  /** The parser of the pasted link, by platform. */
  private static Object parse(Object platform, Object input) {
    switch (Js.string(platform)) {
      case "youtube":
        return YouTube.parseYouTubeInput(input);
      case "tiktok":
        return TikTok.parseTikTokInput(input);
      case "twitch":
        return Twitch.parseTwitchInput(input);
      case "bluesky":
        return Social.parseBlueskyInput(input);
      case "mastodon":
        return Social.parseMastodonInput(input);
      case "telegram":
        return Social.parseTelegramInput(input);
      default:
        throw new Errors.UserError("Choisis un réseau dans la liste.");
    }
  }

  private Map<String, Object> add(Object platformName, Object input) {
    mustNotHold(store);
    countReading();
    Object ref = parse(platformName, input);
    String platform = (String) platformName;
    // Twitch: the login is the identifier, so no request is spent on an account already followed.
    if (platform.equals("twitch")) {
      String login = Js.string(Js.get(ref, "value"));
      synchronized (store) {
        if (store.getAccount("twitch-" + login) != null) throw new Errors.UserError(login + " est déjà suivi.", 409);
      }
    }
    Map<String, Object> r;
    try {
      r = fetchFor(platform, ref, false, true);
    } catch (RuntimeException e) {
      report(platform, e);
      throw e;
    }
    report(platform, null);
    Object key = Js.get(r, "key");
    String keyText = Js.string(key);
    String id = Media.clean(platform + "-" + keyText);
    String t;
    Map<String, Object> account;
    // Check and insert under one lock, so two parallel adds cannot duplicate.
    synchronized (store) {
      Map<String, Object> taken = store.getAccount(id);
      boolean known = taken != null && (orNull(Js.get(taken, "key")) == null || Js.string(taken.get("key")).equals(keyText));
      for (Object a : store.listAccounts()) if (platform.equals(Js.get(a, "platform")) && Js.string(Js.get(a, "key")).equals(keyText)) known = true;
      if (known) throw new Errors.UserError(Js.string(Js.get(r, "name")) + " est déjà suivi.", 409);
      // A key with "@" or "." (Mastodon "user@server") can share its id with another account: tell them apart.
      // Ids are kept under 140 characters (see normalizeAccount in store.js).
      if (taken != null || id.length() > 120) id = Js.slice(id, 120) + "-" + keyHash(keyText);
      t = Js.nowIso();
      account = Js.obj("id", id, "platform", platform, "key", key, "ref", Js.get(r, "ref"), "addedAt", t, "name", Js.get(r, "name"));
      if (platform.equals("twitch")) account.put("avatarAt", t);
      store.addAccount(account);
    }
    try {
      applyResult(account, id, platform, r, t, false);
    } catch (RuntimeException e) {
      // Never leave a half-created account behind (it would block a retry with "déjà suivi").
      synchronized (store) {
        if (store.getAccount(id) == account) {
          store.removeAccount(id);
          saveQuietly(false);
        }
      }
      throw e;
    }
    return account;
  }

  // ---------- followed videos ----------

  private boolean applyVideo(Map<String, Object> w, String id, Map<String, Object> r, String t) {
    Map<String, Object> before;
    Object platform;
    synchronized (store) {
      before = thumbState(w);
      platform = Js.get(w, "platform");
    }
    Object published = or(Js.get(r, "published"), before.get("published"));
    Map<String, Object> seen = trackThumb(before, Js.get(r, "thumbUrl"), "watch_" + id, "youtube".equals(platform) ? "y" : "d", published, t);
    List<Object> raised = new ArrayList<>();
    synchronized (store) {
      if (store.getWatch(id) != w) return false;
      Object stats = Js.get(r, "stats");
      seen.put("title", Js.get(r, "title"));
      seen.put("stats", stats);
      store.applyWatchMedia(id, seen, t);
      for (String k : new String[] {"ref", "url", "author", "accountKey"}) w.put(k, Js.get(r, k));
      w.put("published", or(Js.get(r, "published"), Js.get(w, "published")));
      w.put("duration", or(Js.get(r, "duration"), Js.get(w, "duration")));
      w.put("isShort", Js.get(r, "isShort"));
      w.put("commentsApprox", Js.get(r, "commentsApprox"));
      w.put("lastRefresh", t);
      w.put("lastError", null);
      List<Object> history = Js.arr(w.get("history"));
      Object prevViews = history.isEmpty() ? null : Js.get(history.get(history.size() - 1), "views");
      store.addWatchPoint(id, t, stats);
      Object views = Js.get(stats, "views");
      Number m = Js.truthy(Js.get(store.settings().get("alerts"), "milestone")) ? Alerts.crossedMilestone(prevViews, views) : null;
      if (m != null && Js.d(m) >= 1000) {
        Object accountId = null;
        for (Object a : store.listAccounts()) {
          if (Js.same(Js.get(a, "platform"), platform) && Js.string(Js.get(a, "key")).equals(Js.string(Js.get(w, "accountKey")))) {
            accountId = Js.get(a, "id");
            break;
          }
        }
        String author = Js.truthy(w.get("author")) ? ", " + Js.string(w.get("author")) : "";
        raised = copy(store.addAlerts(Js.list(Js.obj(
            "key", "vmilestone:" + id + ":" + Js.string(m),
            "type", "milestone",
            "accountId", accountId,
            "videoId", id,
            "title", "« " + Js.slice(Js.string(w.get("title")), 60) + " » a passé " + Alerts.frNumber(Js.d(m)) + " vues",
            "body", Alerts.frNumber(Js.toNumber(views)) + " vues" + author + ".")), t));
      }
    }
    emit(raised);
    save(batching);
    return true;
  }

  private Map<String, Object> follow(Object input) {
    mustNotHold(store);
    countReading();
    Map<String, Object> ref = Watch.parseVideoInput(input);
    synchronized (store) {
      if (!store.canWatchMore()) throw new Errors.UserError("50 vidéos suivies au maximum : arrête d’en suivre une avant d’en ajouter.", 400);
    }
    Map<String, Object> r = Watch.fetchVideo(ref, net);
    String id = Js.string(Js.get(r, "platform")) + "-" + Js.string(Js.get(r, "videoId"));
    String t;
    Map<String, Object> w;
    synchronized (store) {
      if (store.getWatch(id) != null) throw new Errors.UserError("Cette vidéo est déjà suivie.", 409);
      t = Js.nowIso();
      w = store.addWatch(Js.obj("id", id, "platform", Js.get(r, "platform"), "ref", Js.get(r, "ref"), "addedAt", t, "title", Js.get(r, "title")));
    }
    try {
      applyVideo(w, Js.string(w.get("id")), r, t);
    } catch (RuntimeException e) {
      synchronized (store) {
        store.removeWatch(id);
        saveQuietly(false);
      }
      throw e;
    }
    return w;
  }

  /** The reading called `key`: started here, or the one already in progress. */
  private Map<String, Object> single(String key, Callable<Map<String, Object>> job) {
    mustNotHold(store);
    FutureTask<Map<String, Object>> task;
    boolean mine = false;
    synchronized (state) {
      task = inflight.get(key);
      if (task == null) {
        readings++;
        task = new FutureTask<>(() -> {
          try {
            return job.call();
          } finally {
            synchronized (state) {
              inflight.remove(key);
            }
          }
        });
        inflight.put(key, task);
        mine = true;
      }
    }
    if (mine) task.run();
    return result(task);
  }

  private Map<String, Object> readVideo(String id) {
    return single("video:" + id, () -> {
      Map<String, Object> w;
      Object platform;
      Map<String, Object> ref;
      synchronized (store) {
        w = store.getWatch(id);
        if (w == null) throw new Errors.UserError("Vidéo inconnue.", 404);
        platform = Js.get(w, "platform");
        ref = Js.map(Js.clone(w.get("ref")));
      }
      try {
        Map<String, Object> r;
        try {
          r = Watch.fetchVideo(ref, net);
        } catch (RuntimeException e) {
          report(platform, e);
          throw e;
        }
        report(platform, null);
        return applyVideo(w, id, r, Js.nowIso()) ? w : null;
      } catch (RuntimeException e) {
        synchronized (store) {
          if (store.getWatch(id) == w) noteError(w, e);
        }
        throw e;
      }
    });
  }

  /** Under the store's lock. */
  private void noteError(Map<String, Object> item, RuntimeException e) {
    item.put("lastError", Js.obj("message", Health.message(e), "at", Js.nowIso()));
    saveQuietly(batching);
  }

  /** Light reading = counters only, when the videos were read less than 30 min ago. */
  private static boolean wantsLight(Object account, boolean full) {
    return !full && Js.now() - ms(Js.get(account, "lastVideoRefresh")) < VIDEO_REFRESH_MS;
  }

  private Map<String, Object> readAccount(String id, boolean full) {
    return single(id, () -> {
      Map<String, Object> account;
      String platform;
      Object ref;
      boolean light;
      boolean avatar;
      synchronized (store) {
        account = store.getAccount(id);
        if (account == null) throw new Errors.UserError("Compte inconnu.", 404);
        platform = Js.string(Js.get(account, "platform"));
        ref = Js.clone(Js.get(account, "ref"));
        light = !Metrics.followersOnly(platform) && wantsLight(account, full);
        // The picture is one more request: once a day is enough.
        avatar = platform.equals("twitch") && !(Js.now() - ms(Js.get(account, "avatarAt")) < DAY);
      }
      try {
        Map<String, Object> r;
        try {
          r = fetchFor(platform, ref, light, avatar);
        } catch (RuntimeException e) {
          report(platform, e);
          throw e;
        }
        report(platform, null);
        synchronized (store) {
          if (avatar && Js.truthy(Js.get(r, "live"))) account.put("avatarAt", Js.nowIso());
          if (!Js.string(Js.get(r, "key")).equals(Js.string(Js.get(account, "key")))) {
            throw new Errors.UserError("Le pseudo " + Js.string(Js.get(account, "handle")) + " appartient maintenant à un autre compte. Supprime et rajoute le compte.", 409);
          }
          if (store.getAccount(id) != account) return null; // deleted/replaced while fetching
        }
        return applyResult(account, id, platform, r, Js.nowIso(), light) ? account : null;
      } catch (RuntimeException e) {
        synchronized (store) {
          if (store.getAccount(id) == account) noteError(account, e);
        }
        throw e;
      }
    });
  }

  // ---------- all of them ----------

  /** A new run over all the accounts, registered as the one in progress (to be run by the caller); null when there is one already. */
  private FutureTask<Map<String, Object>> register(boolean onlyDue, boolean full) {
    synchronized (state) {
      if (running != null) return null;
      batching = true;
      running = new FutureTask<>(() -> {
        try {
          return pass(onlyDue, full);
        } finally {
          runEnded();
        }
      });
      return running;
    }
  }

  private void runEnded() {
    synchronized (state) {
      running = null;
      batching = false;
    }
  }

  private Map<String, Object> readAll(boolean onlyDue, boolean full) {
    mustNotHold(store);
    FutureTask<Map<String, Object>> current;
    FutureTask<Map<String, Object>> mine;
    synchronized (state) {
      current = running;
      mine = register(onlyDue, full);
    }
    if (mine == null) return result(current);
    mine.run();
    return result(mine);
  }

  private void failed(List<Object> errors, String id, RuntimeException e) {
    errors.add(Js.obj("id", id, "message", Health.message(e)));
    log.warn("[refresh] " + id + " : " + Health.message(e));
  }

  private Map<String, Object> pass(boolean onlyDue, boolean full) {
    List<String> ids = new ArrayList<>();
    synchronized (store) {
      Object hours = store.settings().get("autoRefreshHours");
      List<Object> list = new ArrayList<>();
      for (Object a : store.listAccounts()) if (!onlyDue || !Js.truthy(hours) || isDue(a, Js.toNumber(hours), Js.now())) list.add(a);
      for (Object a : withTwitchCap(list)) ids.add(Js.string(Js.get(a, "id")));
    }
    long ok = 0;
    List<Object> errors = new ArrayList<>();
    for (int i = 0; i < ids.size(); i++) {
      String id = ids.get(i);
      if (i > 0) sleep(betweenAccountsMs);
      boolean twitch;
      synchronized (store) {
        twitch = "twitch".equals(Js.get(store.getAccount(id), "platform"));
      }
      if (twitch) {
        synchronized (state) {
          twitchReads.add((double) Js.now());
        }
      }
      try {
        if (readAccount(id, full) != null) ok++;
      } catch (RuntimeException e) {
        failed(errors, id, e);
      }
    }
    // Followed videos: all of them on a manual run, only those due on an automatic one.
    List<String> videos = new ArrayList<>();
    double now = Js.now();
    synchronized (store) {
      for (Object w : store.watchList()) if (!onlyDue || watchDueAt(w, now) <= now + 60000) videos.add(Js.string(Js.get(w, "id")));
    }
    for (int i = 0; i < videos.size(); i++) {
      if (!ids.isEmpty() || i > 0) sleep(betweenAccountsMs);
      try {
        readVideo(videos.get(i));
      } catch (RuntimeException e) {
        failed(errors, videos.get(i), e);
      }
    }
    synchronized (store) {
      store.meta().put("lastAutoRun", Js.nowIso());
      save(onlyDue);
    }
    return Js.obj("ok", ok, "failed", (long) errors.size(), "errors", errors);
  }

  // ---------- once a minute ----------

  /** Once a day, delete the thumbnails nothing refers to any more. Never during a reading. */
  private void sweepThumbs(double now) {
    if (media == null) return;
    int started;
    synchronized (state) {
      if (now - sweptAt < DAY || running != null || !inflight.isEmpty()) return;
      started = readings;
    }
    Set<Object> keep = new HashSet<>();
    List<String> watched = new ArrayList<>();
    int revision;
    synchronized (store) {
      // An empty list may mean a lost database that a backup will restore: keep everything.
      if (store.listAccounts().isEmpty() && store.watchList().isEmpty()) return;
      for (Object a : store.listAccounts()) {
        keep.add(Js.get(a, "avatar"));
        for (Object v : store.videos(Js.get(a, "id"))) keepImages(keep, v);
      }
      for (Object w : store.watchList()) {
        keepImages(keep, w);
        watched.add("watch_" + Js.string(Js.get(w, "id")));
      }
      revision = store.revision();
    }
    synchronized (state) {
      sweptAt = now;
    }
    media.removeOrphans(keep, watched, () -> {
      synchronized (store) {
        if (store.revision() != revision) return true;
      }
      synchronized (state) {
        return readings != started;
      }
    });
  }

  private static void keepImages(Set<Object> keep, Object item) {
    keep.add(Js.get(item, "thumb"));
    List<Object> changes = Js.arr(Js.get(item, "changes"));
    if (changes == null) return;
    for (Object c : changes) {
      if (!"thumb".equals(Js.get(c, "kind"))) continue;
      keep.add(Js.get(c, "from"));
      keep.add(Js.get(c, "to"));
    }
  }

  public List<Object> checkDaily() {
    return checkDaily(Js.now());
  }

  /**
   * Time-based alerts: the evening recap, ideas planned for today, late publishing goals.
   * @return the alerts raised (copies)
   */
  public List<Object> checkDaily(double now) {
    List<Object> items = new ArrayList<>();
    List<List<Object>> videos = new ArrayList<>();
    List<Object> ideas;
    Object recapHour;
    synchronized (store) {
      for (Object a : store.listAccounts()) {
        Object id = Js.get(a, "id");
        items.add(Js.obj("account", new LinkedHashMap<>(Js.map(a)), "snaps", new ArrayList<>(store.snapshots(id))));
        List<Object> list = new ArrayList<>();
        // only the goal needs them: nothing to copy without one
        if (Js.truthy(Js.get(a, "postGoal"))) for (Object v : store.videos(id)) list.add(Js.obj("published", Js.get(v, "published"), "updatedAt", Js.get(v, "updatedAt")));
        videos.add(list);
      }
      ideas = Js.arr(Js.clone(store.ideas()));
      recapHour = store.settings().get("recapHour");
    }
    List<Object> due = new ArrayList<>();
    Object recap = Alerts.dailyRecap(items, now, recapHour);
    if (recap != null) due.add(recap);
    due.addAll(Alerts.ideaReminders(ideas, now));
    for (int i = 0; i < items.size(); i++) {
      Object late = Alerts.goalReminder(Js.get(items.get(i), "account"), videos.get(i), now);
      if (late != null) due.add(late);
    }
    List<Object> raised;
    synchronized (store) {
      due.removeIf(a -> Js.get(a, "accountId") != null && store.getAccount(Js.get(a, "accountId")) == null); // deleted just now
      raised = copy(store.addAlerts(due, Js.iso(now)));
    }
    if (!raised.isEmpty()) {
      emit(raised);
      save(false);
    }
    try {
      sweepThumbs(now);
    } catch (RuntimeException e) {
      log.error("[media]", e);
    }
    return raised;
  }

  // ---------- timers ----------

  /** Start the automatic readings (and the once-a-minute checks), or plan the next one again. */
  public void schedule() {
    synchronized (timerLock) {
      active = true;
    }
    plan();
  }

  /** Recompute the next run after accounts/settings change (no-op until schedule() was started). */
  public void reschedule() {
    synchronized (state) {
      if (running != null) return; // planned again at its end
    }
    plan();
  }

  private void plan() {
    synchronized (store) {
      double now = Js.now();
      double hours = Js.toNumber(store.settings().get("autoRefreshHours"));
      double next = Double.POSITIVE_INFINITY;
      if (hours > 0) {
        // Twitch accounts waiting for the request window must not wake the timer every 15 s.
        double free = twitchFreeAt(now);
        for (Object a : store.listAccounts()) next = Math.min(next, Math.max(accountDueAt(a, hours), "twitch".equals(Js.get(a, "platform")) ? free : 0));
        for (Object w : store.watchList()) next = Math.min(next, watchDueAt(w, now));
      }
      synchronized (timerLock) {
        if (!active) return;
        if (timers == null) {
          // two threads: the once-a-minute checks go on during a long run
          timers = daemon("stats-readings", 2);
          timers.scheduleWithFixedDelay(() -> {
            try {
              checkDaily();
            } catch (Throwable e) {
              log.error("[daily]", e); // an escaping error would cancel the next checks
            }
          }, MIN, MIN, TimeUnit.MILLISECONDS);
        }
        if (nextRun != null) nextRun.cancel(false);
        nextRun = null;
        nextRunAt = null;
        if (Double.isInfinite(next)) return;
        double delay = Math.max(15000, next - now);
        nextRunAt = Js.iso(now + delay);
        // Wake up at least every 15 min and re-check the clock: a long timer can drift
        // by hours if the device goes to sleep.
        nextRun = timers.schedule(this::wake, (long) Math.min(delay, MAX_TIMER_MS), TimeUnit.MILLISECONDS);
      }
    }
  }

  private void wake() {
    try {
      boolean due = false;
      synchronized (store) {
        double hours = Js.toNumber(store.settings().get("autoRefreshHours"));
        double now = Js.now();
        if (hours > 0) {
          for (Object a : store.listAccounts()) if (dueNow(a, hours, now)) due = true;
          for (Object w : store.watchList()) if (watchDueAt(w, now) <= now + 60000) due = true;
        }
      }
      if (due) readAll(true, false);
    } catch (Throwable e) {
      log.error("[auto-refresh]", e);
    }
    plan();
  }

  /** Cancel the timers. A reading in progress ends by itself. */
  public void stop() {
    synchronized (timerLock) {
      active = false;
      if (timers != null) timers.shutdown();
      timers = null;
      nextRun = null;
      nextRunAt = null;
    }
  }

  // ---------- public readings: blocking, each plans the next automatic one again at its end ----------

  /** Follow a new account. @return the live account of the store */
  public Map<String, Object> addAccount(Object platform, Object input) {
    try {
      return add(platform, input);
    } finally {
      reschedule();
    }
  }

  public Map<String, Object> refreshAccount(Object id) {
    return refreshAccount(id, false);
  }

  /**
   * @param full also re-read the recent videos now (manual refresh)
   * @return the live account, or null when it was deleted/replaced meanwhile
   */
  public Map<String, Object> refreshAccount(Object id, boolean full) {
    try {
      return readAccount(Js.string(id), full);
    } finally {
      reschedule();
    }
  }

  /**
   * Read every account and followed video, or wait for the run in progress.
   * @param onlyDue automatic run: skip accounts refreshed recently
   * @param full also re-read the recent videos
   * @return {ok, failed, errors: [{id, message}]}
   */
  public Map<String, Object> refreshAll(boolean onlyDue, boolean full) {
    try {
      return readAll(onlyDue, full);
    } finally {
      reschedule();
    }
  }

  /**
   * refreshAll() on a thread of its own: returns at once, with status().refreshingAll already true.
   * Does not block, so it may be called while holding the store's lock. Errors go to the log.
   * @return false when a run is already in progress
   */
  public boolean startRefreshAll(boolean full) {
    FutureTask<Map<String, Object>> run = register(false, full);
    if (run == null) return false;
    Thread t = new Thread(() -> {
      try {
        mustNotHold(store);
        run.run();
        result(run);
      } catch (Throwable e) {
        log.error("[refresh]", e);
      } finally {
        reschedule();
      }
    }, "stats-refresh");
    t.setDaemon(true);
    try {
      t.start();
    } catch (Error e) { // no thread left: do not stay "refreshing" forever
      runEnded();
      throw e;
    }
    return true;
  }

  /** Follow a video. @return the live followed video of the store */
  public Map<String, Object> addVideo(Object input) {
    try {
      return follow(input);
    } finally {
      reschedule();
    }
  }

  /** @return the live followed video, or null when it was deleted/replaced meanwhile */
  public Map<String, Object> refreshVideo(Object id) {
    try {
      return readVideo(Js.string(id));
    } finally {
      reschedule();
    }
  }

  /** @param id account id, or "video:" + followed video id */
  public boolean isRefreshing(Object id) {
    synchronized (state) {
      return inflight.containsKey(Js.string(id));
    }
  }

  /** The state polled by the page every 30 s. */
  public Map<String, Object> status() {
    synchronized (store) {
      boolean all;
      List<Object> refreshing;
      synchronized (state) {
        all = running != null;
        refreshing = new ArrayList<Object>(inflight.keySet());
      }
      return Js.obj(
          "refreshingAll", all,
          "refreshing", refreshing,
          "nextRunAt", nextRunAt,
          "lastAutoRun", Js.get(store.meta(), "lastAutoRun"),
          "autoRefreshHours", Js.get(store.settings(), "autoRefreshHours"),
          "revision", (long) store.revision(),
          "unreadAlerts", (long) store.unreadAlerts(),
          "lastAlertId", store.lastAlertId(),
          "accounts", (long) store.listAccounts().size(),
          "readers", health == null ? null : health.summary());
    }
  }
}
