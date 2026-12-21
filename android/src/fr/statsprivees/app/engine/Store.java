package fr.statsprivees.app.engine;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.Timer;
import java.util.TimerTask;
import java.util.regex.Pattern;

/**
 * Port of src/store.js: the local JSON database (db.json). Single process, atomic writes.
 *
 * Works on the same dynamic values as the JS (LinkedHashMap / ArrayList / String / Long / Double /
 * Boolean / null), so that Json.stringify of a result is byte-identical to JSON.stringify in JS for the
 * same input and the same clock (Js.now()).
 *
 * NOT THREAD-SAFE BY ITSELF: the caller serializes every call with one lock, and that lock must be the
 * Store instance itself (synchronized (store) { ... }), because the delayed write of saveLater() runs on
 * a Timer thread and takes that same lock.
 */
public final class Store {
  public static final Map<String, Object> DEFAULT_SETTINGS =
      Collections.unmodifiableMap(Js.obj("autoRefreshHours", 6L, "tiktokDetailed", true, "keepDays", 0L, "recapHour", 20L, "checkUpdates", true));
  /** Hour of the evening recap; 0 = no recap. */
  public static final List<Long> RECAP_HOURS = Collections.unmodifiableList(Arrays.asList(0L, 18L, 19L, 20L, 21L, 22L));
  public static final int MAX_IDEAS = 300;
  public static final int IDEA_MAX_LEN = 500;
  /** How long readings are kept, in days; 0 = forever. */
  public static final List<Long> KEEP_DAYS = Collections.unmodifiableList(Arrays.asList(0L, 7L, 30L, 365L));
  public static final List<String> STAT_KEYS = Collections.unmodifiableList(Arrays.asList("views", "likes", "comments", "shares", "saves"));
  private static final String[] SNAPSHOT_FIELDS = {"followers", "views", "likes", "videos", "following"};
  private static final int MAX_SNAPSHOTS = 20000;
  private static final int MAX_VIDEO_HISTORY = 240;
  private static final int MAX_VIDEOS = 300;
  private static final long MIN = 60000L;
  private static final long HOUR = 60 * MIN;
  private static final long DAY = 24 * HOUR;
  /** Fastest automatic refresh: 30 seconds. */
  public static final double MIN_REFRESH_HOURS = 30.0 / 3600;
  /** An unchanged automatic reading within this delay is not stored again. */
  private static final long DEDUPE_MS = 15 * MIN;
  private static final int MAX_ALERTS = 300;
  private static final int MAX_WATCH = 50;
  private static final int MAX_WATCH_POINTS = 3000;
  public static final int MAX_NOTES = 200;
  public static final int NOTE_MAX_LEN = 140;

  private static final Pattern MEDIA_RE = Pattern.compile("[A-Za-z0-9_-]{1,140}\\.img");
  private static final Pattern HASH_RE = Pattern.compile("[0-9a-f]{64}");
  private static final Pattern WATCH_ID_RE = Pattern.compile("(youtube|tiktok)-[A-Za-z0-9_-]{5,40}");
  private static final Pattern ITEM_ID_RE = Pattern.compile("[A-Za-z0-9_-]{1,40}");
  private static final Pattern ACCOUNT_ID_RE = Pattern.compile("[A-Za-z0-9_-]{3,140}");
  private static final Pattern DAY_RE = Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}");
  private static final List<String> ALERT_TYPE_LIST =
      Arrays.asList("milestone", "viral", "drop", "reader", "record", "recap", "idea", "update", "live", "goal");
  private static final List<String> PLATFORMS = Arrays.asList("youtube", "tiktok", "twitch", "bluesky", "mastodon", "telegram");
  private static final List<String> READER_STATUSES = Arrays.asList("unknown", "ok", "reader", "blocked", "offline", "site");
  private static final String EPOCH = "1970-01-01T00:00:00.000Z";

  // ---------- what two devices share (see src/backup.js) ----------
  /** A deletion is remembered this long, so that another device's copy cannot bring it back. */
  public static final long DELETED_MS = 90 * DAY;
  private static final int MAX_SEEN_ALERTS = 2000;
  /** Alerts about this device itself: each device raises its own. */
  private static final List<String> LOCAL_ALERTS = Arrays.asList("update", "reader");

  // ---------- JS helpers ----------

  private static boolean nullish(Object v) {
    return Changes.nullish(v);
  }

  /** a ?? b */
  private static Object or(Object a, Object b) {
    return nullish(a) ? b : a;
  }

  private static Object get(Object o, String k) {
    return Js.get(o, k);
  }

  private static double dp(Object v) {
    return Changes.date(v);
  }

  /** Date.parse(v) || 0 */
  private static double dp0(Object v) {
    double t = dp(v);
    return Double.isNaN(t) ? 0 : t;
  }

  /** new Date(v): a number is a time, anything else is parsed. */
  private static double newDate(Object v) {
    return v instanceof Number ? Js.parseDate(v) : dp(v);
  }

  private static List<Object> listOr(Object v) {
    return Changes.listOr(v);
  }

  @SuppressWarnings("unchecked")
  private static Map<String, Object> m(Object v) {
    return (Map<String, Object>) v;
  }

  @SuppressWarnings("unchecked")
  private static List<Object> l(Object v) {
    return (List<Object>) v;
  }

  private static String str(Object v, int max) {
    return v instanceof String ? Js.slice((String) v, max) : null;
  }

  private static String isoOrNull(Object v) {
    return Js.isoOrNull(v);
  }

  private static Object num(Object v) {
    if (v == null || v == Js.UNDEFINED || "".equals(v)) return null;
    double d = Js.toNumber(v);
    if (Double.isNaN(d) || Double.isInfinite(d)) return null;
    return Js.number(Js.round(d));
  }

  /** String(key) of a property access. */
  private static String key(Object v) {
    return Js.string(v);
  }

  /** Value as a Set / Map key with SameValueZero (numbers by value). */
  private static Object sv(Object v) {
    if (v instanceof Number) {
      double d = Js.d(v);
      return d == 0 ? 0.0 : d;
    }
    return v;
  }

  private static boolean matches(Pattern p, Object v) {
    return v instanceof String && p.matcher((String) v).matches();
  }

  private static Object last(List<Object> list) {
    return list.isEmpty() ? Js.UNDEFINED : list.get(list.size() - 1);
  }

  /** list.slice(-n) */
  private static List<Object> sliceLast(List<Object> list, int n) {
    return list.size() <= n ? list : new ArrayList<>(list.subList(list.size() - n, list.size()));
  }

  private static List<Object> sliceFirst(List<Object> list, int n) {
    return list.size() <= n ? list : new ArrayList<>(list.subList(0, n));
  }

  private static final Comparator<Object> BY_TIME = (a, b) -> Changes.sign(dp(get(a, "t")) - dp(get(b, "t")));
  private static final Comparator<Object> BY_PUBLISHED_DESC = (a, b) -> Changes.sign(dp0(get(b, "published")) - dp0(get(a, "published")));

  private static boolean isArrayIndex(String k) {
    if (k.isEmpty() || k.length() > 10) return false;
    if (k.equals("0")) return true;
    if (k.charAt(0) < '1' || k.charAt(0) > '9') return false;
    for (int i = 1; i < k.length(); i++) if (k.charAt(i) < '0' || k.charAt(i) > '9') return false;
    return Long.parseLong(k) < 4294967295L;
  }

  /** obj[k] = v on an object keyed by ids: JS lists integer-like keys first, in ascending order. */
  private static void put(Map<String, Object> obj, String k, Object v) {
    boolean fresh = !obj.containsKey(k);
    obj.put(k, v);
    if (!fresh || !isArrayIndex(k)) return;
    List<Map.Entry<String, Object>> all = new ArrayList<>(obj.entrySet());
    List<Map.Entry<String, Object>> index = new ArrayList<>();
    List<Map.Entry<String, Object>> rest = new ArrayList<>();
    for (Map.Entry<String, Object> e : all) (isArrayIndex(e.getKey()) ? index : rest).add(new java.util.AbstractMap.SimpleEntry<>(e));
    index.sort((a, b) -> Long.compare(Long.parseLong(a.getKey()), Long.parseLong(b.getKey())));
    obj.clear();
    for (Map.Entry<String, Object> e : index) obj.put(e.getKey(), e.getValue());
    for (Map.Entry<String, Object> e : rest) obj.put(e.getKey(), e.getValue());
  }

  /** obj[k] ??= [] */
  private static List<Object> listAt(Map<String, Object> obj, String k) {
    Object v = obj.get(k);
    if (nullish(v)) {
      List<Object> fresh = new ArrayList<>();
      put(obj, k, fresh);
      return fresh;
    }
    return l(v);
  }

  // ---------- history thinning ----------

  public static List<Object> thinSnapshots(List<Object> list) {
    return thinSnapshots(list, Js.now());
  }

  /**
   * Keep history light when readings come every 30 s:
   * every point for 6 h, then the last point of each 10 min up to 7 days, then one per hour.
   * Manual readings are always kept.
   */
  public static List<Object> thinSnapshots(List<Object> list, double now) {
    List<Object> out = new ArrayList<>();
    String lastKey = null;
    for (Object s : list) {
      double t = dp(get(s, "t"));
      double age = now - t;
      long size = age < 6 * HOUR ? 0 : age < 7 * DAY ? 10 * MIN : HOUR;
      String key = size != 0 && !"manual".equals(get(s, "source")) ? size + ":" + Js.string(Js.number(Math.floor(t / size))) : null;
      if (key != null && key.equals(lastKey)) out.set(out.size() - 1, s);
      else out.add(s);
      lastKey = key;
    }
    return out;
  }

  private static final String[] SAME_FIELDS = {"followers", "views", "likes", "videos", "following"};

  private static boolean sameValues(Object a, Object b) {
    for (String f : SAME_FIELDS) if (!Js.same(get(a, f), get(b, f))) return false;
    return Js.same(get(a, "followersApprox"), get(b, "followersApprox"));
  }

  private static Map<String, Object> emptyDb() {
    return Js.obj("version", 1L, "accounts", new ArrayList<>(), "snapshots", new LinkedHashMap<>(), "videos", new LinkedHashMap<>(), "watch",
        new ArrayList<>(), "alerts", new ArrayList<>(), "ideas", new ArrayList<>(), "deleted", new ArrayList<>(), "seen", new ArrayList<>(), "settings",
        sanitizeSettings(DEFAULT_SETTINGS), "meta", Js.obj("lastAutoRun", null, "alertSeq", 0L), "health", normalizeHealth(null));
  }

  private static Map<String, Object> statsOf(Object o) {
    Map<String, Object> out = new LinkedHashMap<>();
    for (String k : STAT_KEYS) out.put(k, num(get(o, k)));
    return out;
  }

  /** Title/thumbnail changes: oldest first, capped. Absent in old backups = none. */
  private static List<Object> normalizeChanges(Object list) {
    List<Object> out = new ArrayList<>();
    for (Object c : listOr(list)) {
      String t = isoOrNull(get(c, "t"));
      Object kind = get(c, "kind");
      if (t == null || (!"title".equals(kind) && !"thumb".equals(kind))) continue;
      boolean title = "title".equals(kind);
      Object from = title ? str(get(c, "from"), 300) : matches(MEDIA_RE, get(c, "from")) ? get(c, "from") : null;
      Object to = title ? str(get(c, "to"), 300) : matches(MEDIA_RE, get(c, "to")) ? get(c, "to") : null;
      out.add(Js.obj("t", t, "kind", kind, "from", from, "to", to, "views", num(get(c, "views")), "before", num(get(c, "before"))));
    }
    Changes.sort(out, BY_TIME);
    return sliceLast(out, Changes.MAX_CHANGES);
  }

  /** What the daily thumbnail comparison needs to remember (see src/tracker.js). */
  private static Map<String, Object> thumbState(Object v) {
    Map<String, Object> out = new LinkedHashMap<>();
    Object hash = get(v, "thumbHash");
    if (matches(HASH_RE, hash)) out.put("thumbHash", hash);
    String at = isoOrNull(get(v, "thumbAt"));
    if (at != null) out.put("thumbAt", at);
    Object src = get(v, "thumbSrc");
    if ("y".equals(src) || "d".equals(src) || "e".equals(src)) out.put("thumbSrc", src);
    return out;
  }

  /**
   * Apply the title and thumbnail just read to a video, noting what changed.
   * Call before the new reading joins the history.
   * raw = { title?, thumb?, thumbHash?, thumbAt?, thumbSrc?, thumbChange?: {from, to}, stats? }
   */
  private static void applyMedia(final Map<String, Object> item, Object raw, final Object t) {
    final Object views = or(or(num(get(get(raw, "stats"), "views")), get(get(item, "stats"), "views")), null);
    Map<String, Object> cmp = Changes.compareTitles(get(item, "title"), get(raw, "title"));
    Object title = cmp.get("title");
    if (Boolean.TRUE.equals(cmp.get("changed"))) note(item, "title", get(item, "title"), title, views, t);
    item.put("title", title);
    Object change = get(raw, "thumbChange");
    if (Js.truthy(change)) note(item, "thumb", get(change, "from"), get(change, "to"), views, t);
    item.put("thumb", or(or(get(raw, "thumb"), get(item, "thumb")), null));
    item.putAll(thumbState(raw));
    if (nullish(item.get("changes"))) item.put("changes", new ArrayList<>());
  }

  private static void note(Map<String, Object> item, String kind, Object from, Object to, Object views, Object t) {
    Map<String, Object> change = Js.obj("t", t, "kind", kind, "from", from, "to", to, "views", views, "before", Changes.rateBefore(item.get("history"), t));
    List<Object> all = new ArrayList<>(listOr(item.get("changes")));
    all.add(change);
    item.put("changes", normalizeChanges(all));
  }

  private static Map<String, Object> lastError(Object e) {
    if (!Js.truthy(e) || !(get(e, "message") instanceof String)) return null;
    return Js.obj("message", Js.slice((String) get(e, "message"), 500), "at", or(isoOrNull(get(e, "at")), EPOCH));
  }

  private static List<Object> statHistory(Object raw) {
    List<Object> out = new ArrayList<>();
    for (Object h : listOr(raw)) {
      if (!Js.truthy(h) || Double.isNaN(dp(get(h, "t")))) continue;
      Map<String, Object> p = Js.obj("t", Js.iso(newDate(get(h, "t"))));
      for (String k : STAT_KEYS) p.put(k, num(get(h, k)));
      out.add(p);
    }
    Changes.sort(out, BY_TIME);
    return out;
  }

  private static Map<String, Object> normalizeWatch(Object w) {
    if (!Js.truthy(w) || !matches(WATCH_ID_RE, get(w, "id"))) return null;
    Object platform = get(w, "platform");
    if (!"youtube".equals(platform) && !"tiktok".equals(platform)) return null;
    Object ref = get(w, "ref");
    if (!Js.truthy(ref) || !(get(ref, "videoId") instanceof String)) return null;
    Map<String, Object> out = Js.obj(
        "id", get(w, "id"),
        "platform", platform,
        "ref", Js.obj("platform", platform, "videoId", get(ref, "videoId"), "user", str(get(ref, "user"), 60), "short", Js.truthy(get(ref, "short"))),
        "url", or(str(get(w, "url"), 500), ""),
        "title", or(str(get(w, "title"), 300), ""),
        "author", or(str(get(w, "author"), 200), ""),
        "accountKey", str(get(w, "accountKey"), 80),
        "published", isoOrNull(get(w, "published")),
        "duration", num(get(w, "duration")),
        "isShort", Js.truthy(get(w, "isShort")),
        "thumb", matches(MEDIA_RE, get(w, "thumb")) ? get(w, "thumb") : null,
        "addedAt", or(isoOrNull(get(w, "addedAt")), Js.nowIso()),
        "lastRefresh", isoOrNull(get(w, "lastRefresh")),
        "lastError", lastError(get(w, "lastError")),
        "commentsApprox", Js.truthy(get(w, "commentsApprox")),
        "stats", statsOf(get(w, "stats")),
        "history", statHistory(get(w, "history")),
        "changes", normalizeChanges(get(w, "changes")));
    out.putAll(thumbState(w));
    String restored = isoOrNull(get(w, "restoredAt"));
    if (restored != null) out.put("restoredAt", restored);
    return out;
  }

  // ---------- deletion list ----------

  /** Deletion list [{id, at}]: one entry per id (the latest), old ones forgotten, never in the future. */
  private static List<Object> normalizeDeleted(Object list, double now) {
    Map<String, Double> out = new LinkedHashMap<>();
    for (Object d : listOr(list)) {
      Object id = get(d, "id");
      if (!(id instanceof String) || ((String) id).isEmpty() || ((String) id).length() > 250 || isoOrNull(get(d, "at")) == null) continue;
      double at = Math.min(dp(get(d, "at")), now);
      Double had = out.get(id);
      if (now - at <= DELETED_MS && at > (had != null ? had : Double.NEGATIVE_INFINITY)) out.put((String) id, at);
    }
    return deletedList(out);
  }

  private static List<Object> deletedList(Map<String, Double> map) {
    List<Object> res = new ArrayList<>();
    for (Map.Entry<String, Double> e : map.entrySet()) res.add(Js.obj("id", e.getKey(), "at", Js.iso(e.getValue())));
    return res;
  }

  private static Map<String, Double> deletedMap(Object list) {
    Map<String, Double> out = new LinkedHashMap<>();
    for (Object d : listOr(list)) out.put(key(get(d, "id")), dp(get(d, "at")));
    return out;
  }

  /** `{ updatedAt, restoredAt }` of an item, only those it has. */
  private static Map<String, Object> stamps(Object x) {
    Map<String, Object> out = new LinkedHashMap<>();
    for (String k : new String[] {"updatedAt", "restoredAt"}) {
      String v = isoOrNull(get(x, k));
      if (v != null) out.put(k, v);
    }
    return out;
  }

  /** When an item was last created, edited or restored: an earlier deletion does not concern it. */
  private static double born(Object x) {
    double out = 0;
    for (String k : new String[] {"addedAt", "updatedAt", "restoredAt"}) {
      double t = dp(get(x, k));
      if (!Double.isNaN(t) && !Double.isInfinite(t)) out = Math.max(out, t);
    }
    return out;
  }

  private static boolean isDead(Map<String, Double> deleted, String key, Object item) {
    return deleted.containsKey(key) && born(item) <= deleted.get(key);
  }

  /** A time of restoring that is after the deletion, even within the same millisecond. */
  private static String after(double deletedAt) {
    return Js.iso(Math.max(Js.now(), deletedAt + 1));
  }

  /** Every item of a database that the deletion list can name: [key, item]. */
  private static List<Object[]> deletable(Map<String, Object> db) {
    List<Object[]> out = new ArrayList<>();
    Map<String, Object> snapshots = m(db.get("snapshots"));
    for (Object a : l(db.get("accounts"))) {
      String id = key(get(a, "id"));
      out.add(new Object[] {id, a});
      for (Object n : listOr(get(a, "notes"))) out.add(new Object[] {"note:" + id + ":" + key(get(n, "id")), n});
      for (Object s : listOr(snapshots.get(id))) out.add(new Object[] {"snap:" + id + ":" + key(get(s, "t")), s});
    }
    for (Object i : l(db.get("ideas"))) out.add(new Object[] {"idea:" + key(get(i, "id")), i});
    for (Object w : l(db.get("watch"))) out.add(new Object[] {"watch:" + key(get(w, "id")), w});
    return out;
  }

  private interface SizeOf {
    double size(double age);
  }

  private static double bucketSize(double age) {
    return age < 6 * HOUR ? 0 : age < 7 * DAY ? 10 * MIN : HOUR;
  }

  private static final SizeOf BUCKET = Store::bucketSize;

  private static String slot(Object p, SizeOf sizeOf, double now) {
    double t = dp(get(p, "t"));
    double size = "manual".equals(get(p, "source")) ? 0 : sizeOf.size(now - t);
    return size != 0 && !Double.isNaN(size) ? Js.string(Js.number(size)) + ":" + Js.string(Js.number(Math.floor(t / size))) : null;
  }

  /**
   * Adds the readings of `incoming` missing from `local` (same `t` = same reading). `sizeOf(age)` > 0:
   * an automatic reading is skipped when its time slot already has one, so that points thinned here are
   * not brought back again and again. A full history takes nothing older than its first point.
   */
  private static int addPoints(List<Object> local, List<Object> incoming, SizeOf sizeOf, int max) {
    double now = Js.now();
    Set<Double> times = new HashSet<>();
    for (Object p : local) times.add(dp(get(p, "t")));
    Set<String> slots = new HashSet<>();
    for (Object p : local) {
      if ("manual".equals(get(p, "source"))) continue;
      String s = slot(p, sizeOf, now);
      if (s != null) slots.add(s);
    }
    List<Object> added = new ArrayList<>();
    for (Object p : incoming) {
      String k = slot(p, sizeOf, now);
      double t = dp(get(p, "t"));
      if (times.contains(t) || (k != null && slots.contains(k))) continue;
      if (local.size() >= max && t < dp(get(local.get(0), "t"))) continue;
      times.add(t);
      if (k != null) slots.add(k);
      added.add(p);
    }
    if (added.isEmpty()) return 0;
    local.addAll(added);
    Changes.sort(local, BY_TIME);
    if (local.size() > max) local.subList(0, local.size() - max).clear();
    Map<Object, Boolean> kept = new IdentityHashMap<>();
    for (Object p : local) kept.put(p, true);
    int n = 0;
    for (Object p : added) if (kept.containsKey(p)) n++;
    return n;
  }

  private static String changeKey(Object c) {
    return key(get(c, "t")) + "|" + key(get(c, "kind"));
  }

  /** Title/thumbnail changes of both sides. @return how many are new here. */
  private static int addChanges(Map<String, Object> cur, Object incoming) {
    List<Object> theirs = Js.arr(get(incoming, "changes"));
    if (theirs == null || theirs.isEmpty()) return 0;
    Set<String> before = new HashSet<>();
    List<Object> mine = listOr(cur.get("changes"));
    for (Object c : mine) before.add(changeKey(c));
    Map<String, Object> all = new LinkedHashMap<>();
    for (Object c : theirs) all.put(changeKey(c), c);
    for (Object c : mine) all.put(changeKey(c), c);
    List<Object> merged = normalizeChanges(new ArrayList<>(all.values()));
    cur.put("changes", merged);
    int n = 0;
    for (Object c : merged) if (!before.contains(changeKey(c))) n++;
    return n;
  }

  /** Items with an id (ideas, notes): missing ones are added, a newer `updatedAt` wins. */
  private static int addItems(List<Object> local, List<Object> incoming, int max) {
    int n = 0;
    for (Object item : incoming) {
      int at = -1;
      for (int i = 0; i < local.size(); i++) {
        if (Js.same(get(local.get(i), "id"), get(item, "id"))) {
          at = i;
          break;
        }
      }
      if (at < 0) {
        if (local.size() >= max) continue;
        local.add(item);
        n++;
      } else if (dp0(get(item, "updatedAt")) > dp0(get(local.get(at), "updatedAt"))) {
        local.set(at, item);
        n++;
      }
    }
    return n;
  }

  private interface Remove {
    void removed(Object x);
  }

  private interface KeyOf {
    String key(Object x);
  }

  /**
   * Merge `incoming` into `target`. It only adds (or takes a newer version of an item); the one thing that
   * removes is the deletion list, and only when `sync` (another device's file). A backup imported by hand
   * (`sync` false) restores what was deleted here instead. Settings are never touched.
   * @return how many things changed; 0 = nothing to save.
   */
  private static int mergeInto(final Map<String, Object> target, Map<String, Object> incoming, boolean sync, final Map<String, Object> removed) {
    final int[] n = {0};
    final Map<String, Double> deleted = deletedMap(target.get("deleted"));
    if (!sync) {
      for (Object[] e : deletable(incoming)) if (isDead(deleted, (String) e[0], e[1])) m(e[1]).put("restoredAt", after(deleted.get(e[0])));
    } else {
      for (Object d : l(incoming.get("deleted"))) {
        double at = dp(get(d, "at"));
        String id = key(get(d, "id"));
        Double had = deleted.get(id);
        if (at <= (had != null ? had : Double.NEGATIVE_INFINITY)) continue;
        deleted.put(id, at);
        n[0]++;
      }
      target.put("deleted", deletedList(deleted));
    }

    // An item restored or re-added on the other side keeps this one's copy, history included.
    Map<String, Object> theirs = new LinkedHashMap<>();
    for (Object[] e : deletable(incoming)) theirs.put((String) e[0], e[1]);
    for (Object[] e : deletable(target)) {
      String k = (String) e[0];
      Object other = theirs.get(k);
      if (other == null || !deleted.containsKey(k) || born(other) <= deleted.get(k) || born(other) <= born(e[1])) continue;
      m(e[1]).put("restoredAt", Js.iso(born(other)));
      n[0]++;
    }

    final Map<String, Object> tSnaps = m(target.get("snapshots"));
    final Map<String, Object> tVideos = m(target.get("videos"));
    if (sync) {
      final List<Object> removedAccounts = l(removed.get("accounts"));
      final List<Object> removedWatch = l(removed.get("watch"));
      target.put("accounts", keep(l(target.get("accounts")), deleted, n, x -> key(get(x, "id")), a -> {
        String id = key(get(a, "id"));
        removedAccounts.add(get(a, "id"));
        tSnaps.remove(id);
        tVideos.remove(id);
        List<Object> alerts = new ArrayList<>();
        for (Object x : l(target.get("alerts"))) if (!Js.same(get(x, "accountId"), get(a, "id"))) alerts.add(x);
        target.put("alerts", alerts);
      }));
      for (Object a : l(target.get("accounts"))) {
        final String id = key(get(a, "id"));
        m(a).put("notes", keep(listOr(get(a, "notes")), deleted, n, x -> "note:" + id + ":" + key(get(x, "id")), null));
        put(tSnaps, id, keep(listOr(tSnaps.get(id)), deleted, n, x -> "snap:" + id + ":" + key(get(x, "t")), null));
      }
      target.put("ideas", keep(l(target.get("ideas")), deleted, n, x -> "idea:" + key(get(x, "id")), null));
      target.put("watch", keep(l(target.get("watch")), deleted, n, x -> "watch:" + key(get(x, "id")), w -> removedWatch.add(get(w, "id"))));
      // Do not bring back what this device's history limit would delete right away.
      pruneHistory(Js.obj("settings", target.get("settings"), "snapshots", incoming.get("snapshots"), "videos", incoming.get("videos"), "watch",
          incoming.get("watch")));
    }

    List<Object> tWatch = l(target.get("watch"));
    for (Object w : l(incoming.get("watch"))) {
      if (isDead(deleted, "watch:" + key(get(w, "id")), w)) continue;
      Map<String, Object> cur = null;
      for (Object x : tWatch) {
        if (Js.same(get(x, "id"), get(w, "id"))) {
          cur = m(x);
          break;
        }
      }
      if (cur != null) {
        n[0] += addPoints(l(cur.get("history")), l(get(w, "history")), BUCKET, MAX_WATCH_POINTS);
        n[0] += addChanges(cur, w);
      } else if (tWatch.size() < MAX_WATCH) {
        tWatch.add(w);
        n[0]++;
      }
    }

    List<Object> ideas = new ArrayList<>();
    for (Object i : l(incoming.get("ideas"))) if (!isDead(deleted, "idea:" + key(get(i, "id")), i)) ideas.add(i);
    n[0] += addItems(l(target.get("ideas")), ideas, MAX_IDEAS);

    Map<String, Object> iSnaps = m(incoming.get("snapshots"));
    Map<String, Object> iVideos = m(incoming.get("videos"));
    for (Object acc : l(incoming.get("accounts"))) {
      String id = key(get(acc, "id"));
      if (isDead(deleted, id, acc)) continue;
      List<Object> snaps = new ArrayList<>();
      for (Object s : l(iSnaps.get(id))) if (!isDead(deleted, "snap:" + id + ":" + key(get(s, "t")), s)) snaps.add(s);
      List<Object> notes = new ArrayList<>();
      for (Object x : l(get(acc, "notes"))) if (!isDead(deleted, "note:" + id + ":" + key(get(x, "id")), x)) notes.add(x);
      Map<String, Object> existing = null;
      for (Object a : l(target.get("accounts"))) {
        if (Js.same(get(a, "id"), get(acc, "id"))) {
          existing = m(a);
          break;
        }
      }
      if (existing == null) {
        Map<String, Object> copy = new LinkedHashMap<>(m(acc));
        copy.put("notes", notes);
        l(target.get("accounts")).add(copy);
        put(tSnaps, id, snaps);
        put(tVideos, id, iVideos.get(id));
        n[0]++;
        continue;
      }
      n[0] += addPoints(listAt(tSnaps, id), snaps, sync ? BUCKET : age -> 0, MAX_SNAPSHOTS);

      List<Object> videos = listAt(tVideos, id);
      Map<Object, Map<String, Object>> byId = new LinkedHashMap<>();
      for (Object v : videos) byId.put(sv(get(v, "id")), m(v));
      boolean pushed = false;
      for (Object v : l(iVideos.get(id))) {
        Map<String, Object> cur = byId.get(sv(get(v, "id")));
        if (cur == null) {
          if (videos.size() >= MAX_VIDEOS) continue;
          videos.add(v);
          pushed = true;
          n[0]++;
          continue;
        }
        n[0] += addChanges(cur, v);
        if (nullish(cur.get("history"))) cur.put("history", new ArrayList<>());
        n[0] += addPoints(l(cur.get("history")), l(get(v, "history")), age -> HOUR, MAX_VIDEO_HISTORY);
        if (dp0(get(v, "updatedAt")) > dp0(cur.get("updatedAt"))) {
          Map<String, Object> vStats = m(get(v, "stats"));
          Map<String, Object> cStats = m(cur.get("stats"));
          for (String k : STAT_KEYS) {
            Object x = get(vStats, k);
            if (x == null || Js.same(get(cStats, k), x)) continue;
            cStats.put(k, x);
            n[0]++;
          }
          cur.put("updatedAt", get(v, "updatedAt"));
        }
      }
      if (pushed) Changes.sort(videos, BY_PUBLISHED_DESC);

      if (nullish(existing.get("notes"))) existing.put("notes", new ArrayList<>());
      n[0] += addItems(l(existing.get("notes")), notes, MAX_NOTES);
      Changes.sort(l(existing.get("notes")), BY_TIME);

      Object goal = get(acc, "postGoal");
      Object mineGoal = existing.get("postGoal");
      if (Js.truthy(goal) && (!Js.truthy(mineGoal) || dp0(get(goal, "at")) > dp0(get(mineGoal, "at")))) {
        existing.put("postGoal", goal);
        n[0]++;
      }
    }

    // Alerts already raised on another device: remembered so they are not raised here as new ones.
    if (sync) n[0] += mergeSeen(target, incoming);
    return n[0];
  }

  private static List<Object> keep(List<Object> list, Map<String, Double> deleted, int[] n, KeyOf keyOf, Remove onRemove) {
    List<Object> out = new ArrayList<>();
    for (Object x : list) {
      if (!isDead(deleted, keyOf.key(x), x)) {
        out.add(x);
        continue;
      }
      n[0]++;
      if (onRemove != null) onRemove.removed(x);
    }
    return out;
  }

  /** @return how many of the other device's alert keys were added. */
  public static int mergeSeen(Map<String, Object> target, Map<String, Object> incoming) {
    Set<Object> raised = new HashSet<>();
    for (Object a : l(target.get("alerts"))) raised.add(sv(get(a, "key")));
    Set<Object> had = new HashSet<>();
    for (Object e : l(target.get("seen"))) had.add(sv(get(e, "k")));
    List<Object> all = new ArrayList<>(l(target.get("seen")));
    List<Object> others = new ArrayList<>(l(incoming.get("seen")));
    for (Object a : l(incoming.get("alerts"))) {
      if (LOCAL_ALERTS.contains(get(a, "type"))) continue;
      others.add(Js.obj("k", get(a, "key"), "at", get(a, "at")));
    }
    for (Object e : others) if (!raised.contains(sv(get(e, "k")))) all.add(e);
    List<Object> seen = normalizeSeen(all);
    target.put("seen", seen);
    // only what stayed counts: a key dropped by the cap must not be "new" again at every exchange
    int n = 0;
    for (Object e : seen) if (!had.contains(sv(get(e, "k")))) n++;
    return n;
  }

  /**
   * Keys of the alerts raised elsewhere, `{k, at}`, oldest first. One order and one cap for every
   * device, so that they drop the same ones and stop exchanging them.
   */
  private static List<Object> normalizeSeen(Object list) {
    Map<String, String> byKey = new LinkedHashMap<>();
    for (Object e : listOr(list)) {
      Object k0 = get(e, "k");
      if (!(k0 instanceof String) || ((String) k0).isEmpty()) continue;
      String k = Js.slice((String) k0, 200);
      String at = isoOrNull(get(e, "at"));
      if (at == null) at = EPOCH;
      if (!byKey.containsKey(k) || at.compareTo(byKey.get(k)) < 0) byKey.put(k, at);
    }
    List<Object> out = new ArrayList<>();
    for (Map.Entry<String, String> e : byKey.entrySet()) out.add(Js.obj("k", e.getKey(), "at", e.getValue()));
    Changes.sort(out, (a, b) -> {
      String aa = (String) get(a, "at");
      String ba = (String) get(b, "at");
      int c = aa.compareTo(ba);
      if (c != 0) return c < 0 ? -1 : 1;
      int d = ((String) get(a, "k")).compareTo((String) get(b, "k"));
      return d < 0 ? -1 : d > 0 ? 1 : 0;
    });
    return sliceLast(out, MAX_SEEN_ALERTS);
  }

  /** Video ideas: text, planned day (YYYY-MM-DD or null), done. */
  private static List<Object> normalizeIdeas(Object list) {
    List<Object> src = Js.arr(list);
    if (src == null) return new ArrayList<>();
    Set<String> seen = new HashSet<>();
    List<Object> out = new ArrayList<>();
    for (Object i : src) {
      Object t = get(i, "text");
      String text = t instanceof String ? Js.slice(Js.trim((String) t), IDEA_MAX_LEN) : "";
      Object id = get(i, "id");
      if (text.isEmpty() || !matches(ITEM_ID_RE, id) || seen.contains(id)) continue;
      seen.add((String) id);
      Object d = get(i, "date");
      Object date = matches(DAY_RE, d) && !Double.isNaN(dp(d)) ? d : null;
      Map<String, Object> idea = Js.obj("id", id, "text", text, "date", date, "done", Boolean.TRUE.equals(get(i, "done")));
      idea.putAll(stamps(i));
      out.add(idea);
    }
    return sliceFirst(out, MAX_IDEAS);
  }

  // ---------- reader health (see src/health.js) ----------

  private static Map<String, Object> blankReader() {
    return Js.obj("status", "unknown", "failStreak", 0L, "lastOkAt", null, "lastFailAt", null, "brokenSince", null, "message", null, "checkedAt", null,
        "checkOk", null);
  }

  public static Map<String, Object> normalizeHealth(Object raw) {
    Map<String, Object> out = Js.obj("lastCheckAt", isoOrNull(get(raw, "lastCheckAt")));
    for (String p : new String[] {"youtube", "tiktok"}) {
      Object h = or(get(raw, p), new LinkedHashMap<>());
      Map<String, Object> r = blankReader();
      Object status = get(h, "status");
      r.put("status", READER_STATUSES.contains(status) ? status : "unknown");
      Object fs = get(h, "failStreak");
      r.put("failStreak", Js.isInteger(fs) && Js.d(fs) > 0 ? Js.number(Math.min(Js.d(fs), 1000)) : 0L);
      r.put("lastOkAt", isoOrNull(get(h, "lastOkAt")));
      r.put("lastFailAt", isoOrNull(get(h, "lastFailAt")));
      r.put("brokenSince", isoOrNull(get(h, "brokenSince")));
      r.put("message", str(get(h, "message"), 300));
      r.put("checkedAt", isoOrNull(get(h, "checkedAt")));
      Object ok = get(h, "checkOk");
      r.put("checkOk", ok instanceof Boolean ? ok : null);
      out.put(p, r);
    }
    return out;
  }

  private static Map<String, Object> normalizeAlert(Object a) {
    if (!Js.truthy(a) || !(get(a, "key") instanceof String) || !ALERT_TYPE_LIST.contains(get(a, "type")) || !Js.isInteger(get(a, "id"))) return null;
    Object accountId = get(a, "accountId");
    Object videoId = get(a, "videoId");
    return Js.obj(
        "id", Js.number(Js.d(get(a, "id"))),
        "key", Js.slice((String) get(a, "key"), 200),
        "type", get(a, "type"),
        "accountId", accountId instanceof String ? accountId : null,
        "videoId", videoId instanceof String ? videoId : null,
        "title", Js.slice(Js.string(or(get(a, "title"), "")), 200),
        "body", Js.slice(Js.string(or(get(a, "body"), "")), 500),
        "at", or(isoOrNull(get(a, "at")), EPOCH),
        "read", Js.truthy(get(a, "read")));
  }

  public static Map<String, Object> sanitizeSettings() {
    return sanitizeSettings(new LinkedHashMap<String, Object>());
  }

  public static Map<String, Object> sanitizeSettings(Object s) {
    double h = Js.toNumber(get(s, "autoRefreshHours"));
    if (Double.isNaN(h) || Double.isInfinite(h) || h < 0) h = 6;
    if (h > 0 && h < MIN_REFRESH_HOURS) h = MIN_REFRESH_HOURS;
    Object al = get(s, "alerts");
    Map<String, Object> alerts = Js.obj(
        "milestone", !Boolean.FALSE.equals(get(al, "milestone")),
        "viral", !Boolean.FALSE.equals(get(al, "viral")),
        "drop", !Boolean.FALSE.equals(get(al, "drop")),
        "record", !Boolean.FALSE.equals(get(al, "record")));
    if (Boolean.FALSE.equals(get(al, "live"))) alerts.put("live", false);
    double recap = Js.toNumber(get(s, "recapHour"));
    double keep = Js.toNumber(get(s, "keepDays"));
    return Js.obj(
        "autoRefreshHours", Js.number(Math.min(h, 168)),
        "tiktokDetailed", !Boolean.FALSE.equals(get(s, "tiktokDetailed")),
        "checkUpdates", !Boolean.FALSE.equals(get(s, "checkUpdates")),
        "alerts", alerts,
        "recapHour", inList(RECAP_HOURS, recap) ? Js.number(recap) : 20L,
        "keepDays", inList(KEEP_DAYS, keep) ? Js.number(keep) : 0L);
  }

  private static boolean inList(List<Long> list, double v) {
    for (Long x : list) if (x == v) return true;
    return false;
  }

  public static void pruneHistory(Map<String, Object> db) {
    pruneHistory(db, Js.now());
  }

  /**
   * Deletes readings older than settings.keepDays (accounts, videos, followed videos).
   * The latest reading of each is always kept, so nothing turns empty. Notes, alerts and
   * accounts are not readings: they stay.
   */
  public static void pruneHistory(Map<String, Object> db, double now) {
    Object days = get(db.get("settings"), "keepDays");
    if (!Js.truthy(days)) return;
    double span = Js.toNumber(days) * 24 * 3600000;
    Map<String, Object> snapshots = m(db.get("snapshots"));
    for (Map.Entry<String, Object> e : snapshots.entrySet()) e.setValue(trim(e.getValue(), now, span));
    for (Object videos : m(db.get("videos")).values()) {
      for (Object v : l(videos)) m(v).put("history", trim(get(v, "history"), now, span));
    }
    for (Object w : l(db.get("watch"))) m(w).put("history", trim(get(w, "history"), now, span));
  }

  private static Object trim(Object raw, double now, double span) {
    List<Object> list = Js.arr(raw);
    if (list == null || list.isEmpty()) return raw;
    // Counted back from the latest reading, not only from the PC clock: a date jumping
    // ahead does not wipe a history that has no new reading.
    double limit = Math.min(now, dp(get(last(list), "t"))) - span;
    // Figures typed by hand are the user's own: never deleted.
    List<Object> kept = new ArrayList<>();
    for (Object p : list) if ("manual".equals(get(p, "source")) || dp(get(p, "t")) >= limit) kept.add(p);
    if (kept.size() == list.size()) return list;
    return kept.isEmpty() ? Js.list(last(list)) : kept;
  }

  public static Map<String, Object> normalizeSnapshot(Object s) {
    if (!Js.truthy(s) || Double.isNaN(dp(get(s, "t")))) return null;
    Map<String, Object> out = Js.obj("t", Js.iso(newDate(get(s, "t"))));
    for (String f : SNAPSHOT_FIELDS) out.put(f, num(get(s, f)));
    out.put("followersApprox", Js.truthy(get(s, "followersApprox")));
    out.put("source", "manual".equals(get(s, "source")) ? "manual" : "auto");
    String restored = isoOrNull(get(s, "restoredAt"));
    if (restored != null) out.put("restoredAt", restored);
    return out;
  }

  private static Map<String, Object> normalizeVideo(Object v) {
    Object id = get(v, "id");
    if (!Js.truthy(v) || !(id instanceof String) || ((String) id).isEmpty()) return null;
    Map<String, Object> stats = statsOf(get(v, "stats"));
    Object published = get(v, "published");
    Map<String, Object> out = Js.obj(
        "id", id,
        "title", Js.string(or(get(v, "title"), "")),
        "url", Js.string(or(get(v, "url"), "")),
        "isShort", Js.truthy(get(v, "isShort")),
        "published", Js.truthy(published) && !Double.isNaN(dp(published)) ? published : null,
        "duration", num(get(v, "duration")),
        "thumb", matches(MEDIA_RE, get(v, "thumb")) ? get(v, "thumb") : null,
        "stats", stats,
        "history", statHistory(get(v, "history")),
        "updatedAt", isoOrNull(get(v, "updatedAt")),
        "changes", normalizeChanges(get(v, "changes")));
    out.putAll(thumbState(v));
    return out;
  }

  /** Notes pinned on the curves ("collab avec X", "vidéo sponsorisée"): oldest first, capped. */
  private static List<Object> normalizeNotes(Object list) {
    List<Object> src = Js.arr(list);
    if (src == null) return new ArrayList<>();
    Set<String> seen = new HashSet<>();
    List<Object> out = new ArrayList<>();
    for (Object n : src) {
      String t = isoOrNull(get(n, "t"));
      Object tx = get(n, "text");
      String text = tx instanceof String ? Js.slice(Js.trim((String) tx), NOTE_MAX_LEN) : "";
      Object id = get(n, "id");
      if (t == null || text.isEmpty() || !matches(ITEM_ID_RE, id) || seen.contains(id)) continue;
      seen.add((String) id);
      Map<String, Object> note = Js.obj("id", id, "t", t, "text", text);
      note.putAll(stamps(n));
      out.add(note);
    }
    Changes.sort(out, BY_TIME);
    return sliceLast(out, MAX_NOTES);
  }

  /** Twitch: live or not at the last reading; null = unknown. */
  private static Map<String, Object> normalizeLive(Object lv) {
    String at = isoOrNull(get(lv, "at"));
    Object online = get(lv, "online");
    if (at == null || !(online instanceof Boolean)) return null;
    if (!(Boolean) online) return Js.obj("online", false, "at", at);
    return Js.obj("online", true, "at", at, "since", isoOrNull(get(lv, "since")), "viewers", num(get(lv, "viewers")), "title", str(get(lv, "title"), 300),
        "category", str(get(lv, "category"), 300));
  }

  /** Publishing goal: videos per week (0 = none). `at` lets the newest one win between two devices. */
  public static Map<String, Object> normalizePostGoal(Object g) {
    Object n = get(g, "perWeek");
    if (!Js.isInteger(n) || Js.d(n) < 0 || Js.d(n) > 50) return null;
    String at = isoOrNull(get(g, "at"));
    Number perWeek = Js.number(Js.d(n));
    return at != null ? Js.obj("perWeek", perWeek, "at", at) : Js.obj("perWeek", perWeek);
  }

  /** Keep only known fields with the right types (protects the UI from odd/old backup files). */
  private static Map<String, Object> normalizeAccount(Object a) {
    if (!Js.truthy(a) || !matches(ACCOUNT_ID_RE, get(a, "id"))) return null;
    Object platform = get(a, "platform");
    if (!PLATFORMS.contains(platform)) return null;
    Object ref = get(a, "ref");
    if (!Js.truthy(ref) || !(get(ref, "kind") instanceof String) || !(get(ref, "value") instanceof String) || ((String) get(ref, "value")).isEmpty())
      return null;
    Object value = get(ref, "value");
    Object meta0 = get(a, "meta");
    Object meta = Js.truthy(meta0) && (meta0 instanceof Map || meta0 instanceof List) ? meta0 : new LinkedHashMap<>();
    String name = str(get(a, "name"), 300);
    Object goal = get(a, "goal");
    Map<String, Object> goalOut = null;
    if (Js.truthy(goal)) {
      double target = Js.toNumber(get(goal, "target"));
      if (!Double.isNaN(target) && !Double.isInfinite(target) && target > 0) {
        double start = Js.toNumber(get(goal, "start"));
        if (Double.isNaN(start) || start == 0) start = 0;
        goalOut = Js.obj("metric", "followers", "target", Js.number(Js.round(target)), "start", Js.number(Math.max(0, Js.round(start))), "setAt",
            or(isoOrNull(get(goal, "setAt")), Js.nowIso()), "reachedAt", isoOrNull(get(goal, "reachedAt")));
      }
    }
    Object group = get(a, "group");
    Map<String, Object> out = Js.obj(
        "id", get(a, "id"),
        "platform", platform,
        "key", Js.string(or(get(a, "key"), value)),
        "ref", Js.obj("kind", get(ref, "kind"), "value", value),
        "name", name != null && !name.isEmpty() ? name : value,
        "handle", str(get(a, "handle"), 200),
        "url", or(str(get(a, "url"), 500), ""),
        "avatar", matches(MEDIA_RE, get(a, "avatar")) ? get(a, "avatar") : null,
        "meta", Js.obj(
            "country", str(get(meta, "country"), 100),
            "joined", str(get(meta, "joined"), 40),
            "description", or(str(get(meta, "description"), 5000), ""),
            "verified", Js.truthy(get(meta, "verified")),
            "privateAccount", Js.truthy(get(meta, "privateAccount"))),
        "addedAt", or(isoOrNull(get(a, "addedAt")), Js.nowIso()),
        "lastRefresh", isoOrNull(get(a, "lastRefresh")),
        "lastError", lastError(get(a, "lastError")),
        "lastWarning", str(get(a, "lastWarning"), 500),
        "lastVideoRefresh", isoOrNull(get(a, "lastVideoRefresh")),
        "group", "mine".equals(group) || "rival".equals(group) ? group : null,
        "goal", goalOut,
        "notes", normalizeNotes(get(a, "notes")),
        "postGoal", normalizePostGoal(get(a, "postGoal")));
    String restored = isoOrNull(get(a, "restoredAt"));
    if (restored != null) out.put("restoredAt", restored);
    if ("twitch".equals(platform)) {
      out.put("live", normalizeLive(get(a, "live")));
      out.put("avatarAt", isoOrNull(get(a, "avatarAt")));
    }
    return out;
  }

  /** Validate/clean any object into a well-formed database (used on load and import). */
  public static Map<String, Object> normalizeDb(Object raw) {
    Map<String, Object> db = emptyDb();
    if (!(raw instanceof Map) && !(raw instanceof List)) return db;
    Set<String> seen = new HashSet<>();
    Map<String, Object> snapshots = m(db.get("snapshots"));
    Map<String, Object> videos = m(db.get("videos"));
    for (Object rawAccount : listOr(get(raw, "accounts"))) {
      Map<String, Object> a = normalizeAccount(rawAccount);
      if (a == null || seen.contains((String) a.get("id"))) continue;
      String id = (String) a.get("id");
      seen.add(id);
      l(db.get("accounts")).add(a);
      List<Object> snaps = new ArrayList<>();
      for (Object s : listOr(get(get(raw, "snapshots"), id))) {
        Map<String, Object> n = normalizeSnapshot(s);
        if (n != null) snaps.add(n);
      }
      Changes.sort(snaps, BY_TIME);
      put(snapshots, id, snaps);
      List<Object> vids = new ArrayList<>();
      for (Object v : listOr(get(get(raw, "videos"), id))) {
        Map<String, Object> n = normalizeVideo(v);
        if (n != null) vids.add(n);
      }
      put(videos, id, vids);
    }
    Map<String, Object> settings = new LinkedHashMap<>(DEFAULT_SETTINGS);
    Object rs = get(raw, "settings");
    if (rs instanceof Map) settings.putAll(m(rs));
    db.put("settings", sanitizeSettings(settings));
    List<Object> alerts = new ArrayList<>();
    for (Object a : listOr(get(raw, "alerts"))) {
      Map<String, Object> n = normalizeAlert(a);
      if (n != null) alerts.add(n);
    }
    db.put("alerts", sliceLast(alerts, MAX_ALERTS));
    db.put("ideas", normalizeIdeas(get(raw, "ideas")));
    db.put("deleted", normalizeDeleted(get(raw, "deleted"), Js.now()));
    db.put("seen", normalizeSeen(get(raw, "seen")));
    Set<Object> watchIds = new HashSet<>();
    List<Object> watch = new ArrayList<>();
    for (Object w : listOr(get(raw, "watch"))) {
      Map<String, Object> n = normalizeWatch(w);
      if (n == null || watchIds.contains(n.get("id"))) continue;
      watchIds.add(n.get("id"));
      watch.add(n);
    }
    db.put("watch", sliceFirst(watch, MAX_WATCH));
    double maxId = 0;
    for (Object a : l(db.get("alerts"))) maxId = Math.max(maxId, Js.d(get(a, "id")));
    Object rawMeta = get(raw, "meta");
    Object seq = get(rawMeta, "alertSeq");
    db.put("meta", Js.obj("lastAutoRun", or(get(rawMeta, "lastAutoRun"), null), "alertSeq", Js.number(Math.max(maxId, Js.isInteger(seq) ? Js.d(seq) : 0))));
    db.put("health", normalizeHealth(get(raw, "health")));
    return db;
  }

  // ---------- the store ----------

  private final File dir;
  private final File file;
  private Map<String, Object> db;
  private int revision;
  private Timer timer;
  private TimerTask pending;

  private Store(File dir, File file, Map<String, Object> db) {
    this.dir = dir;
    this.file = file;
    this.db = db;
  }

  /**
   * Text of db.json, or null when there is none yet. A read error (antivirus or indexer holding
   * the file) is retried, then thrown: starting empty would overwrite the user's data.
   */
  private static String readDbText(File file, long retryMs) {
    for (int attempt = 0;; attempt++) {
      if (!file.exists()) return null;
      try {
        return new String(readAll(file), StandardCharsets.UTF_8);
      } catch (IOException err) {
        if (!file.exists()) return null;
        if (attempt >= 5) {
          String code = err.getMessage() != null ? err.getMessage() : err.getClass().getSimpleName();
          throw new IllegalStateException("Base de données illisible (" + code + ") : " + file.getPath() + ". Rien n\u2019a été modifié.", err);
        }
        sleep(retryMs * (attempt + 1));
      }
    }
  }

  private static byte[] readAll(File f) throws IOException {
    InputStream in = new FileInputStream(f);
    try {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] buf = new byte[65536];
      int n;
      while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
      return out.toByteArray();
    } finally {
      in.close();
    }
  }

  private static void writeAll(File f, byte[] data) throws IOException {
    OutputStream out = new FileOutputStream(f);
    try {
      out.write(data);
    } finally {
      out.close();
    }
  }

  private static void sleep(long ms) {
    try {
      Thread.sleep(ms);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
    }
  }

  public static Store open(File dir) {
    dir.mkdirs();
    if (!dir.isDirectory()) throw new UncheckedIOException(new IOException("Dossier impossible à créer : " + dir.getPath()));
    File file = new File(dir, "db.json");
    Map<String, Object> db = emptyDb();
    String text = readDbText(file, 200);
    if (text != null) {
      try {
        db = normalizeDb(Json.parse(text));
      } catch (RuntimeException | StackOverflowError e) {
        // Damaged content: keep it aside before anything overwrites it. If even the copy
        // fails, this throws and the app does not start.
        try {
          writeAll(new File(dir, "db.corrupt-" + Js.now() + ".json"), readAll(file));
        } catch (IOException copyErr) {
          throw new UncheckedIOException(copyErr);
        }
      }
    }
    return new Store(dir, file, db);
  }

  private static void writeAtomic(File file, String data) {
    File tmp = new File(file.getPath() + ".tmp");
    try {
      writeAll(tmp, data.getBytes(StandardCharsets.UTF_8));
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
    // Windows: rename can fail briefly if an antivirus/indexer holds the file; renaming over an
    // existing file can also fail there (File.renameTo does not replace): then delete and rename.
    for (int attempt = 0;; attempt++) {
      if (tmp.renameTo(file)) return;
      if (file.exists() && file.delete() && tmp.renameTo(file)) return;
      if (attempt >= 5) {
        tmp.delete();
        throw new UncheckedIOException(new IOException("Écriture impossible : " + file.getPath()));
      }
      sleep(50L * (attempt + 1));
    }
  }

  private void persist() {
    if (pending != null) pending.cancel();
    pending = null;
    pruneHistory(db, Js.now()); // every write goes through here
    db.put("deleted", normalizeDeleted(db.get("deleted"), Js.now()));
    writeAtomic(file, Json.stringify(db));
  }

  /** Write now. Every change bumps `revision`, which the dashboard watches to refresh itself. */
  public void save() {
    revision++;
    persist();
  }

  public void saveLater() {
    saveLater(10000);
  }

  /**
   * Frequent background readings (every 30 s): write at most every `ms`, not on each one.
   * No untilQuiet() here (unlike the JS): this engine runs on its own thread, so a write does not
   * stop a finger that is scrolling. The write takes the store's lock (see the class comment).
   */
  public void saveLater(long ms) {
    revision++;
    if (pending != null) return;
    final TimerTask mine = new TimerTask() {
      @Override
      public void run() {
        synchronized (Store.this) {
          if (pending != this) return; // flush() may have written it meanwhile
          try {
            persist();
          } catch (RuntimeException ignored) {
            // as in JS: a failed background write is dropped; the next save tries again
          }
        }
      }
    };
    pending = mine;
    if (timer == null) timer = new Timer("store-save", true);
    timer.schedule(mine, Math.max(0, ms));
  }

  /** Write any pending change (used when the app stops). */
  public void flush() {
    if (pending != null) persist();
  }

  /** Note a deletion made here, so that it is not undone by another device's copy. */
  private void forget(String id) {
    List<Object> list = new ArrayList<>(l(db.get("deleted")));
    list.add(Js.obj("id", id, "at", Js.nowIso()));
    db.put("deleted", normalizeDeleted(list, Js.now()));
  }

  private Map<String, Object> snapsMap() {
    return m(db.get("snapshots"));
  }

  private Map<String, Object> videosMap() {
    return m(db.get("videos"));
  }

  private List<Object> accounts() {
    return l(db.get("accounts"));
  }

  public File file() {
    return file;
  }

  public Map<String, Object> settings() {
    return m(db.get("settings"));
  }

  public Map<String, Object> meta() {
    return m(db.get("meta"));
  }

  public Map<String, Object> health() {
    return m(db.get("health"));
  }

  public int revision() {
    return revision;
  }

  public List<Object> listAccounts() {
    return accounts();
  }

  public Map<String, Object> getAccount(Object id) {
    for (Object a : accounts()) if (Js.same(get(a, "id"), id)) return m(a);
    return null;
  }

  public void addAccount(Map<String, Object> account) {
    accounts().add(account);
    String id = key(or(account.get("id"), Js.UNDEFINED));
    put(snapsMap(), id, new ArrayList<>());
    put(videosMap(), id, new ArrayList<>());
  }

  public boolean removeAccount(Object id) {
    int before = accounts().size();
    List<Object> kept = new ArrayList<>();
    for (Object a : accounts()) if (!Js.same(get(a, "id"), id)) kept.add(a);
    db.put("accounts", kept);
    snapsMap().remove(key(id));
    videosMap().remove(key(id));
    List<Object> alerts = new ArrayList<>();
    for (Object a : l(db.get("alerts"))) if (!Js.same(get(a, "accountId"), id)) alerts.add(a);
    db.put("alerts", alerts);
    if (kept.size() != before) forget(key(id));
    return kept.size() != before;
  }

  public List<Object> snapshots(Object id) {
    Object v = snapsMap().get(key(id));
    return nullish(v) ? new ArrayList<>() : l(v);
  }

  public Map<String, Object> addSnapshot(Object id, Object snap) {
    Map<String, Object> s = normalizeSnapshot(snap);
    if (s == null) throw new IllegalArgumentException("Snapshot invalide");
    // typed again after having been deleted
    String goneId = "snap:" + key(id) + ":" + s.get("t");
    for (Object d : l(db.get("deleted"))) {
      if (goneId.equals(get(d, "id"))) {
        s.put("restoredAt", after(dp(get(d, "at"))));
        break;
      }
    }
    List<Object> list = listAt(snapsMap(), key(id));
    Object prev = last(list);
    double gap = prev != Js.UNDEFINED ? dp(s.get("t")) - dp(get(prev, "t")) : Double.POSITIVE_INFINITY;
    // Nothing changed since a recent automatic reading: no new point (the account's lastRefresh still moves).
    if ("auto".equals(s.get("source")) && "auto".equals(get(prev, "source")) && gap >= 0 && gap < DEDUPE_MS && sameValues(prev, s)) return m(prev);
    list.add(s);
    if (list.size() > 1 && BY_TIME.compare(list.get(list.size() - 2), s) > 0) Changes.sort(list, BY_TIME);
    list = thinSnapshots(list, Math.max(Js.now(), dp(s.get("t"))));
    put(snapsMap(), key(id), list);
    if (list.size() > MAX_SNAPSHOTS) list.subList(0, list.size() - MAX_SNAPSHOTS).clear();
    return s;
  }

  public boolean removeSnapshot(Object id, Object t) {
    List<Object> list = snapshots(id);
    double ms = dp(t);
    int idx = -1;
    for (int i = 0; i < list.size(); i++) {
      if (dp(get(list.get(i), "t")) == ms) {
        idx = i;
        break;
      }
    }
    if (idx == -1) return false;
    Object gone = list.remove(idx);
    forget("snap:" + key(id) + ":" + key(get(gone, "t")));
    return true;
  }

  public List<Object> videos(Object id) {
    Object v = videosMap().get(key(id));
    return nullish(v) ? new ArrayList<>() : l(v);
  }

  public void upsertVideos(Object id, List<Object> incoming, Object t) {
    List<Object> list = listAt(videosMap(), key(id));
    Map<Object, Map<String, Object>> byId = new LinkedHashMap<>();
    for (Object v : list) byId.put(sv(get(v, "id")), m(v));
    for (Object raw : incoming) {
      Object rid = get(raw, "id");
      if (!Js.truthy(rid)) continue;
      Map<String, Object> cur = byId.get(sv(rid));
      if (cur == null) {
        cur = Js.obj("id", rid, "stats", new LinkedHashMap<>(), "history", new ArrayList<>());
        byId.put(sv(rid), cur);
        list.add(cur);
      }
      applyMedia(cur, raw, t);
      cur.put("url", or(or(get(raw, "url"), get(cur, "url")), ""));
      cur.put("isShort", Js.truthy(get(raw, "isShort")));
      cur.put("published", or(or(get(raw, "published"), get(cur, "published")), null));
      cur.put("duration", or(or(num(get(raw, "duration")), get(cur, "duration")), null));
      Map<String, Object> point = Js.obj("t", t);
      boolean any = false;
      Map<String, Object> stats = m(cur.get("stats"));
      for (String k : STAT_KEYS) {
        Object v = num(get(get(raw, "stats"), k));
        point.put(k, v);
        if (v != null) {
          stats.put(k, v);
          any = true;
        } else if (get(stats, k) == Js.UNDEFINED) stats.put(k, null);
      }
      if (any) {
        // Unchanged figures: slide the last point forward instead of adding one, keeping
        // at least one point per hour (the "video taking off" alert needs recent points).
        List<Object> history = l(cur.get("history"));
        Object a = history.size() >= 2 ? history.get(history.size() - 2) : history.size() == 1 ? history.get(0) : Js.UNDEFINED;
        Object b = history.size() >= 2 ? history.get(history.size() - 1) : Js.UNDEFINED;
        boolean flat = Js.truthy(b);
        if (flat) {
          for (String k : STAT_KEYS) {
            if (!Js.same(or(get(a, k), null), point.get(k)) || !Js.same(or(get(b, k), null), point.get(k))) {
              flat = false;
              break;
            }
          }
        }
        if (flat && dp(t) - dp(get(a, "t")) <= 60 * MIN) history.remove(history.size() - 1);
        history.add(point);
        if (history.size() > MAX_VIDEO_HISTORY) history.subList(0, history.size() - MAX_VIDEO_HISTORY).clear();
      }
      cur.put("updatedAt", t);
    }
    Changes.sort(list, BY_PUBLISHED_DESC);
    if (list.size() > MAX_VIDEOS) list.subList(MAX_VIDEOS, list.size()).clear();
  }

  public Map<String, Object> updateSettings(Object patch) {
    Map<String, Object> current = settings();
    Object pa = get(patch, "alerts");
    Object alerts;
    if (Js.truthy(pa) && (pa instanceof Map || pa instanceof List)) {
      Map<String, Object> merged = new LinkedHashMap<>(m(current.get("alerts")));
      if (pa instanceof Map) merged.putAll(m(pa));
      alerts = merged;
    } else alerts = current.get("alerts");
    Map<String, Object> all = new LinkedHashMap<>(current);
    if (patch instanceof Map) all.putAll(m(patch));
    all.put("alerts", alerts);
    db.put("settings", sanitizeSettings(all));
    return settings();
  }

  public List<Object> addAlerts(List<Object> list) {
    return addAlerts(list, Js.nowIso());
  }

  /** Store new alerts, skipping any key already raised. @return the alerts actually added. */
  public List<Object> addAlerts(List<Object> list, Object at) {
    Set<Object> known = new HashSet<>();
    for (Object a : l(db.get("alerts"))) known.add(sv(get(a, "key")));
    for (Object e : l(db.get("seen"))) known.add(sv(get(e, "k")));
    List<Object> added = new ArrayList<>();
    Map<String, Object> meta = meta();
    for (Object a : list) {
      Object k = get(a, "key");
      if (!Js.truthy(k) || known.contains(sv(k))) continue;
      known.add(sv(k));
      Number id = Js.number(Js.toNumber(meta.get("alertSeq")) + 1);
      meta.put("alertSeq", id);
      Map<String, Object> copy = a instanceof Map ? new LinkedHashMap<>(m(a)) : new LinkedHashMap<String, Object>();
      copy.put("id", id);
      copy.put("at", at);
      copy.put("read", false);
      Map<String, Object> alert = normalizeAlert(copy);
      if (alert != null) added.add(alert);
    }
    if (!added.isEmpty()) {
      List<Object> alerts = l(db.get("alerts"));
      alerts.addAll(added);
      if (alerts.size() > MAX_ALERTS) alerts.subList(0, alerts.size() - MAX_ALERTS).clear();
    }
    return added;
  }

  public List<Object> ideas() {
    return l(db.get("ideas"));
  }

  public Map<String, Object> addIdea(Object idea) {
    Map<String, Object> copy = idea instanceof Map ? new LinkedHashMap<>(m(idea)) : new LinkedHashMap<String, Object>();
    copy.put("updatedAt", Js.nowIso());
    List<Object> n = normalizeIdeas(Js.list(copy));
    if (n.isEmpty()) return null;
    ideas().add(n.get(0));
    return m(n.get(0));
  }

  public Map<String, Object> updateIdea(Object id, Object patch) {
    List<Object> ideas = ideas();
    int at = -1;
    for (int i = 0; i < ideas.size(); i++) {
      if (Js.same(get(ideas.get(i), "id"), id)) {
        at = i;
        break;
      }
    }
    if (at < 0) return null;
    Map<String, Object> copy = new LinkedHashMap<>(m(ideas.get(at)));
    if (patch instanceof Map) copy.putAll(m(patch));
    copy.put("id", id);
    copy.put("updatedAt", Js.nowIso());
    List<Object> n = normalizeIdeas(Js.list(copy));
    if (n.isEmpty()) return null;
    ideas.set(at, n.get(0));
    return m(n.get(0));
  }

  public boolean removeIdea(Object id) {
    int before = ideas().size();
    List<Object> kept = new ArrayList<>();
    for (Object i : ideas()) if (!Js.same(get(i, "id"), id)) kept.add(i);
    db.put("ideas", kept);
    if (kept.size() != before) forget("idea:" + key(id));
    return kept.size() != before;
  }

  public boolean removeNote(Object accountId, Object noteId) {
    Map<String, Object> a = getAccount(accountId);
    List<Object> notes = a == null ? null : Js.arr(a.get("notes"));
    boolean has = false;
    if (notes != null) for (Object n : notes) if (Js.same(get(n, "id"), noteId)) has = true;
    if (!has) return false;
    List<Object> kept = new ArrayList<>();
    for (Object n : notes) if (!Js.same(get(n, "id"), noteId)) kept.add(n);
    a.put("notes", kept);
    forget("note:" + key(accountId) + ":" + key(noteId));
    return true;
  }

  public List<Object> watchList() {
    return l(db.get("watch"));
  }

  public Map<String, Object> getWatch(Object id) {
    for (Object w : watchList()) if (Js.same(get(w, "id"), id)) return m(w);
    return null;
  }

  public boolean canWatchMore() {
    return watchList().size() < MAX_WATCH;
  }

  public Map<String, Object> addWatch(Object w) {
    Map<String, Object> n = normalizeWatch(w);
    if (n == null) throw new IllegalArgumentException("Vidéo invalide");
    watchList().add(0, n);
    return n;
  }

  public boolean removeWatch(Object id) {
    int before = watchList().size();
    List<Object> kept = new ArrayList<>();
    for (Object w : watchList()) if (!Js.same(get(w, "id"), id)) kept.add(w);
    db.put("watch", kept);
    if (kept.size() != before) forget("watch:" + key(id));
    return kept.size() != before;
  }

  /** Title and thumbnail of a followed video; call before addWatchPoint. */
  public void applyWatchMedia(Object id, Object raw, Object t) {
    Map<String, Object> w = getWatch(id);
    if (w != null) applyMedia(w, raw, t);
  }

  /** New reading of a followed video; identical readings within 15 min are not stored twice. */
  public Map<String, Object> addWatchPoint(Object id, Object t, Object stats) {
    Map<String, Object> w = getWatch(id);
    if (w == null) return null;
    double time = newDate(t);
    if (Double.isNaN(time)) throw new IllegalArgumentException("Invalid time value");
    Map<String, Object> point = Js.obj("t", Js.iso(time));
    point.putAll(statsOf(stats));
    Map<String, Object> wStats = m(w.get("stats"));
    boolean any = false;
    for (String k : STAT_KEYS) {
      if (point.get(k) != null) {
        wStats.put(k, point.get(k));
        any = true;
      }
    }
    if (!any) return null;
    List<Object> history = l(w.get("history"));
    Object prev = last(history);
    double gap = prev != Js.UNDEFINED ? dp(point.get("t")) - dp(get(prev, "t")) : Double.POSITIVE_INFINITY;
    if (prev != Js.UNDEFINED && gap >= 0 && gap < DEDUPE_MS) {
      boolean same = true;
      for (String k : STAT_KEYS) if (!Js.same(get(prev, k), point.get(k))) same = false;
      if (same) return m(prev);
    }
    history.add(point);
    history = thinSnapshots(history, Math.max(Js.now(), dp(point.get("t"))));
    w.put("history", history);
    if (history.size() > MAX_WATCH_POINTS) history.subList(0, history.size() - MAX_WATCH_POINTS).clear();
    return point;
  }

  public List<Object> alerts() {
    return l(db.get("alerts"));
  }

  public int unreadAlerts() {
    int n = 0;
    for (Object a : alerts()) if (!Js.truthy(get(a, "read"))) n++;
    return n;
  }

  public Object lastAlertId() {
    return meta().get("alertSeq");
  }

  public int markAlertsRead() {
    int n = 0;
    for (Object a : alerts()) {
      if (!Js.truthy(get(a, "read"))) {
        m(a).put("read", true);
        n++;
      }
    }
    return n;
  }

  @SuppressWarnings("unchecked")
  public Map<String, Object> exportData() {
    return (Map<String, Object>) Js.clone(db);
  }

  public Map<String, Object> importData(Object raw) {
    return importData(raw, "merge");
  }

  /** mode "merge" keeps current data and adds what is missing; "replace" swaps everything. */
  public Map<String, Object> importData(Object raw, Object mode) {
    Map<String, Object> incoming = normalizeDb(raw);
    if ("replace".equals(mode)) {
      Object health = db.get("health"); // the state of the readers on this PC, not the backup's
      // Deleting history needs the user's confirmation: a backup cannot switch it on.
      m(incoming.get("settings")).put("keepDays", settings().get("keepDays"));
      // Deletions stay known; what the chosen backup holds is restored despite them.
      List<Object> all = new ArrayList<>(l(db.get("deleted")));
      all.addAll(l(incoming.get("deleted")));
      incoming.put("deleted", normalizeDeleted(all, Js.now()));
      Map<String, Double> gone = deletedMap(incoming.get("deleted"));
      for (Object[] e : deletable(incoming)) if (isDead(gone, (String) e[0], e[1])) m(e[1]).put("restoredAt", after(gone.get(e[0])));
      db = incoming;
      db.put("health", health);
    } else mergeInto(db, incoming, false, Js.obj("accounts", new ArrayList<>(), "watch", new ArrayList<>()));
    return Js.obj("accounts", (long) l(incoming.get("accounts")).size());
  }

  /** What this device shares: everything but its settings, reader health and timers. */
  @SuppressWarnings("unchecked")
  public Map<String, Object> syncData() {
    Map<String, Object> out = new LinkedHashMap<>();
    for (String k : new String[] {"version", "accounts", "snapshots", "videos", "watch", "alerts", "ideas", "deleted", "seen"}) out.put(k, db.get(k));
    return (Map<String, Object>) Js.clone(out);
  }

  /** Would merging this file delete accounts here? Asked first, to keep a copy. */
  public boolean wouldRemove(Object raw) {
    Map<String, Double> gone = deletedMap(normalizeDeleted(get(raw, "deleted"), Js.now()));
    Map<String, Double> back = new LinkedHashMap<>();
    for (Object a : l(normalizeDb(raw).get("accounts"))) back.put(key(get(a, "id")), born(a));
    for (Object a : accounts()) {
      String id = key(get(a, "id"));
      Double b = back.get(id);
      if (isDead(gone, id, a) && !((b != null ? b : 0) > gone.get(id))) return true;
    }
    return false;
  }

  /** Merge another device's file. @return how many things changed, and what was deleted. */
  public Map<String, Object> mergeSync(Object raw) {
    Map<String, Object> removed = Js.obj("accounts", new ArrayList<>(), "watch", new ArrayList<>());
    int added = mergeInto(db, normalizeDb(raw), true, removed);
    return Js.obj("added", (long) added, "removed", removed);
  }
}
