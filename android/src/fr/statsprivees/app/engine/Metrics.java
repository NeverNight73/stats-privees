package fr.statsprivees.app.engine;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.function.Function;
import java.util.function.UnaryOperator;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Port of public/lib/metrics.js (pure statistics helpers), plus recentViewRate from src/alerts.js.
 * Works on the same dynamic values as the JS (see Json): snapshots, videos and accounts are
 * Map&lt;String,Object&gt;, lists are List&lt;Object&gt;, numbers come out through Js.number.
 * For the same input and the same `now`, Json.stringify of a result equals JSON.stringify in JS.
 *
 * <p>Snapshots are { t: ISO string, followers, views, likes, videos, following } sorted by t.
 *
 * <p>JS Maps (the `scores` of videoScores, the `scores` argument of periodStats, titleInsights and
 * topVideos) are LinkedHashMap&lt;Object,Object&gt; keyed by the video id, in insertion order.
 *
 * <p>Labels are the French texts (the JS keys of i18n.js); set {@link #translate} to translate them.
 */
public final class Metrics {
  private Metrics() {}

  public static final long HOUR = 3600000L;
  public static final long DAY = 24 * HOUR;

  /** i18n t(): French text in, displayed text out. Identity by default (French, as under Node). */
  public static volatile UnaryOperator<String> translate = s -> s;

  private static String tr(String french) {
    return translate.apply(french);
  }

  // ---------- small JS helpers ----------

  private static double ms(Object t) {
    return t instanceof String ? Js.parseDate(t) : Double.NaN;
  }

  /** v != null in JS (null and undefined). */
  private static boolean nn(Object v) {
    return v != null && v != Js.UNDEFINED;
  }

  private static double num(Object v) {
    return Js.toNumber(v);
  }

  private static Number N(double d) {
    return Js.number(d);
  }

  private static Object g(Object o, String k) {
    return Js.get(o, k);
  }

  /** o ?? fallback */
  private static Object or(Object o, Object fallback) {
    return nn(o) ? o : fallback;
  }

  /** A JS comparator result: NaN behaves as 0. */
  private static int sign(double r) {
    return r < 0 ? -1 : r > 0 ? 1 : 0;
  }

  /** opts?.[k], or the default when missing or undefined (JS destructuring default). */
  private static Object opt(Map<String, Object> opts, String k, Object dflt) {
    if (opts == null) return dflt;
    Object v = opts.containsKey(k) ? opts.get(k) : Js.UNDEFINED;
    return v == Js.UNDEFINED ? dflt : v;
  }

  private static List<Object> list(Object v) {
    List<Object> l = Js.arr(v);
    return l == null ? new ArrayList<Object>() : l;
  }

  @SuppressWarnings("unchecked")
  private static Map<String, Object> m(Object v) {
    return v instanceof Map ? (Map<String, Object>) v : null;
  }

  /** arr.slice(0, n) */
  private static <T> List<T> head(List<T> l, int n) {
    int end = n < 0 ? Math.max(l.size() + n, 0) : Math.min(n, l.size());
    return new ArrayList<T>(l.subList(0, end));
  }

  // ---------- local time (like JS Date getters / constructor) ----------

  /** [year, month 0-11, date, hours, minutes, seconds, ms, weekday] in local time; null when NaN. */
  private static long[] local(double t) {
    if (Double.isNaN(t) || Math.abs(t) > Js.MAX_TIME) return null;
    long u = (long) t;
    long l = u + TimeZone.getDefault().getOffset(u);
    long days = Math.floorDiv(l, 86400000L);
    long rest = Math.floorMod(l, 86400000L);
    long[] ymd = Js.civilFromDays(days);
    return new long[] {ymd[0], ymd[1] - 1, ymd[2], rest / 3600000L, rest / 60000L % 60, rest / 1000L % 60, rest % 1000L, Math.floorMod(days + 4, 7L)};
  }

  /** MakeDate(MakeDay(y, mon, d), MakeTime(...)) as a local wall time in ms (not yet UTC). */
  private static double makeLocalWall(double y, double mon, double d, double h, double mi, double s, double msx) {
    if (Double.isNaN(y) || Double.isNaN(mon) || Double.isNaN(d) || Double.isNaN(h) || Double.isNaN(mi) || Double.isNaN(s) || Double.isNaN(msx)) return Double.NaN;
    double ym = y + Math.floor(mon / 12);
    double mn = mon - Math.floor(mon / 12) * 12;
    if (Math.abs(ym) > 400000) return Double.NaN;
    double day = Js.daysFromCivil((long) ym, (int) mn + 1, 1) + d - 1;
    return day * 86400000.0 + (h * 3600000.0 + mi * 60000.0 + s * 1000.0 + msx);
  }

  /**
   * UTC(local wall time), as V8 does: a skipped or repeated wall time uses the offset that was in
   * force before the change (ICU "former").
   */
  private static double utc(double wall) {
    if (Double.isNaN(wall) || Math.abs(wall) > Js.MAX_TIME + 2 * 86400000.0) return Double.NaN;
    TimeZone tz = TimeZone.getDefault();
    long w = (long) wall;
    int before = tz.getOffset(w - 86400000L);
    int after = tz.getOffset(w + 86400000L);
    double t;
    if (tz.getOffset(w - before) == before) t = wall - before;
    else if (tz.getOffset(w - after) == after) t = wall - after;
    else t = wall - before; // skipped wall time
    if (Math.abs(t) > Js.MAX_TIME) return Double.NaN;
    return t;
  }

  /** new Date(y, mon, d, h, mi, s).getTime() (local time; years 0-99 mean 19xx, as in JS). */
  private static double newDate(double y, double mon, double d, double h, double mi, double s) {
    if (!Double.isNaN(y)) {
      double yi = y < 0 ? Math.ceil(y) : Math.floor(y);
      if (yi >= 0 && yi <= 99) y = 1900 + yi;
    }
    return utc(makeLocalWall(y, mon, d, h, mi, s, 0));
  }

  private static double newDate(double y, double mon, double d) {
    return newDate(y, mon, d, 0, 0, 0);
  }

  // ---------- snapshots ----------

  public static Map<String, Object> lastWith(List<Object> snaps, String field) {
    for (int i = snaps.size() - 1; i >= 0; i--) if (nn(g(snaps.get(i), field))) return m(snaps.get(i));
    return null;
  }

  public static Map<String, Object> firstWith(List<Object> snaps, String field) {
    for (Object s : snaps) if (nn(g(s, field))) return m(s);
    return null;
  }

  /** Latest snapshot with a value for `field` taken at or before `at` (ms). */
  public static Map<String, Object> valueAt(List<Object> snaps, String field, double at) {
    Map<String, Object> found = null;
    for (Object s : snaps) {
      if (ms(g(s, "t")) > at) break;
      if (nn(g(s, field))) found = m(s);
    }
    return found;
  }

  /**
   * Change of `field` over the last `periodMs`, measured from the latest value.
   * partial = history is shorter than the period (change measured since the first point).
   * @return {abs, pct (or null), from, to, partial} or null
   */
  public static Map<String, Object> delta(List<Object> snaps, String field, double periodMs) {
    Map<String, Object> last = lastWith(snaps, field);
    if (last == null) return null;
    Map<String, Object> base = valueAt(snaps, field, ms(g(last, "t")) - periodMs);
    boolean partial = false;
    if (base == null) {
      base = firstWith(snaps, field);
      partial = true;
    }
    if (base == null || base == last || ms(g(base, "t")) >= ms(g(last, "t"))) return null;
    double abs = num(g(last, field)) - num(g(base, field));
    Object bf = g(base, field);
    return Js.obj("abs", N(abs), "pct", Js.truthy(bf) ? N(abs / num(bf)) : null, "from", g(base, "t"), "to", g(last, "t"), "partial", partial);
  }

  private static String pad2(long n) {
    return n < 10 && n >= 0 ? "0" + n : Long.toString(n);
  }

  /** YYYY-MM-DD of `t` (ISO string or ms) in local time, as the JS. */
  public static String dayKey(Object t) {
    double tm;
    if (t == null) tm = 0; // new Date(null) is 1970
    else if (t instanceof Boolean) tm = ((Boolean) t) ? 1 : 0;
    else tm = Js.parseDate(t);
    long[] d = local(tm);
    if (d == null) return "NaN-NaN-NaN";
    return d[0] + "-" + pad2(d[1] + 1) + "-" + pad2(d[2]);
  }

  /** Midday of the local day of `t`: whole days added to it stay on the right date when the clocks change. */
  static double noon(double t) {
    long[] d = local(t);
    return t - (d[3] * 3600 + d[4] * 60 + d[5]) * 1000.0 + DAY / 2.0;
  }

  /** Last value of each calendar day (local time): [{day, t, value}]. */
  public static List<Object> dailySeries(List<Object> snaps, String field) {
    Map<String, Object> map = new LinkedHashMap<>();
    for (Object s : snaps) {
      if (nn(g(s, field))) {
        String k = dayKey(g(s, "t"));
        map.put(k, Js.obj("day", k, "t", g(s, "t"), "value", g(s, field)));
      }
    }
    return new ArrayList<Object>(map.values());
  }

  /** Gain between consecutive days of a daily series: [{day, t, gain}]. */
  public static List<Object> dailyGains(List<Object> series) {
    List<Object> out = new ArrayList<>();
    for (int i = 1; i < series.size(); i++) {
      Object s = series.get(i);
      out.add(Js.obj("day", g(s, "day"), "t", g(s, "t"), "gain", N(num(g(s, "value")) - num(g(series.get(i - 1), "value")))));
    }
    return out;
  }

  /**
   * Least-squares trend on the last `windowDays` days; projects `aheadDays` forward.
   * @param opts {windowDays = 14, aheadDays = 30}; null = defaults
   * @return {perDay, value, aheadDays} or null
   */
  public static Map<String, Object> forecast(List<Object> snaps, String field, Map<String, Object> opts) {
    Object windowDays = opt(opts, "windowDays", 14L);
    Object aheadDays = opt(opts, "aheadDays", 30L);
    Map<String, Object> last = lastWith(snaps, field);
    if (last == null) return null;
    double end = ms(g(last, "t"));
    List<double[]> pts = new ArrayList<>();
    for (Object s : snaps) {
      if (nn(g(s, field)) && ms(g(s, "t")) >= end - num(windowDays) * DAY) pts.add(new double[] {ms(g(s, "t")), num(g(s, field))});
    }
    if (pts.size() < 2) return null;
    double span = pts.get(pts.size() - 1)[0] - pts.get(0)[0];
    if (span < 12 * HOUR) return null;
    int n = pts.size();
    double sx = 0;
    for (double[] p : pts) sx = sx + p[0];
    double mx = sx / n;
    double sy = 0;
    for (double[] p : pts) sy = sy + p[1];
    double my = sy / n;
    double sxy = 0;
    double sxx = 0;
    for (double[] p : pts) {
      sxy += (p[0] - mx) * (p[1] - my);
      sxx += Math.pow(p[0] - mx, 2);
    }
    if (sxx == 0 || Double.isNaN(sxx)) return null;
    double slope = sxy / sxx;
    return Js.obj("perDay", N(slope * DAY), "value", N(Js.round(num(g(last, field)) + slope * num(aheadDays) * DAY)), "aheadDays", aheadDays);
  }

  public static Map<String, Object> forecast(List<Object> snaps, String field) {
    return forecast(snaps, field, null);
  }

  // ---------- videos ----------

  /** (likes + comments + shares) / views, or null when not measurable. */
  public static Number engagementRate(Object stats) {
    if (!Js.truthy(stats) || !Js.truthy(g(stats, "views"))) return null;
    double sum = 0;
    int n = 0;
    for (String k : new String[] {"likes", "comments", "shares"}) {
      Object v = g(stats, k);
      if (nn(v)) {
        sum = sum + num(v);
        n++;
      }
    }
    if (n == 0) return null;
    return N(sum / num(g(stats, "views")));
  }

  public static Number viewsPerDay(Object video, double now) {
    if (!Js.truthy(g(video, "published")) || !nn(g(g(video, "stats"), "views"))) return null;
    double age = (now - ms(g(video, "published"))) / DAY;
    if (Double.isNaN(age) || Double.isInfinite(age)) return null;
    return N(num(g(g(video, "stats"), "views")) / Math.max(age, 1));
  }

  public static Number viewsPerDay(Object video) {
    return viewsPerDay(video, Js.now());
  }

  /** Views gained by a video over the last `periodMs` according to its history. */
  public static Map<String, Object> videoGain(Object video, double periodMs, String field) {
    return delta(list(or(g(video, "history"), null)), field, periodMs);
  }

  public static Map<String, Object> videoGain(Object video, double periodMs) {
    return videoGain(video, periodMs, "views");
  }

  /** Median of the finite numbers of `values` (an element of the list, or the mean of two); null when none. */
  public static Object median(List<Object> values) {
    List<Object> v = new ArrayList<>();
    for (Object x : values) if (Js.isFinite(x)) v.add(x);
    v.sort((a, b) -> sign(Js.d(a) - Js.d(b)));
    if (v.isEmpty()) return null;
    int mid = v.size() / 2;
    return v.size() % 2 != 0 ? v.get(mid) : N((Js.d(v.get(mid - 1)) + Js.d(v.get(mid))) / 2);
  }

  private static Object views(Object v) {
    return g(g(v, "stats"), "views");
  }

  /** {count, totalViews, avgViews, medianViews, avgEngagement, best (the video), postsPerWeek, lastPostAt, daysSinceLastPost} */
  public static Map<String, Object> summarizeVideos(List<Object> videos, double now) {
    List<Object> withViews = new ArrayList<>();
    for (Object v : videos) if (nn(views(v))) withViews.add(v);
    List<Number> rates = new ArrayList<>();
    for (Object v : videos) {
      Number r = engagementRate(g(v, "stats"));
      if (r != null) rates.add(r);
    }
    Object best = null;
    for (Object v : withViews) if (best == null || num(views(v)) > num(views(best))) best = v;
    List<Double> dated = new ArrayList<>();
    for (Object v : videos) {
      double t = ms(g(v, "published"));
      if (!Double.isNaN(t) && !Double.isInfinite(t)) dated.add(t);
    }
    dated.sort((a, b) -> sign(b - a));
    Object postsPerWeek = null;
    if (dated.size() >= 2) {
      double spanDays = (dated.get(0) - dated.get(dated.size() - 1)) / DAY;
      if (spanDays >= 1) postsPerWeek = N(((dated.size() - 1) / spanDays) * 7);
    }
    double total = 0;
    for (Object v : withViews) total = total + num(views(v));
    List<Object> viewList = new ArrayList<>();
    for (Object v : withViews) viewList.add(views(v));
    double rateSum = 0;
    for (Number r : rates) rateSum = rateSum + r.doubleValue();
    return Js.obj(
        "count", (long) videos.size(),
        "totalViews", N(total),
        "avgViews", withViews.isEmpty() ? null : N(total / withViews.size()),
        "medianViews", median(viewList),
        "avgEngagement", rates.isEmpty() ? null : N(rateSum / rates.size()),
        "best", best,
        "postsPerWeek", postsPerWeek,
        "lastPostAt", dated.isEmpty() ? null : Js.iso(dated.get(0)),
        "daysSinceLastPost", dated.isEmpty() ? null : N((now - dated.get(0)) / DAY));
  }

  public static Map<String, Object> summarizeVideos(List<Object> videos) {
    return summarizeVideos(videos, Js.now());
  }

  /** Platforms read for their followers only: no videos, no views, no likes. */
  public static final List<String> FOLLOWERS_ONLY = Collections.unmodifiableList(Arrays.asList("twitch", "bluesky", "mastodon", "telegram"));

  public static boolean followersOnly(Object platform) {
    for (String p : FOLLOWERS_ONLY) if (Js.same(p, platform)) return true;
    return false;
  }

  /** Main "reach" metric: total views on YouTube, total likes on TikTok; followers-only platforms have none (null). */
  public static String reachField(Object platform) {
    if (followersOnly(platform)) return null;
    return Js.same(platform, "youtube") ? "views" : "likes";
  }

  /**
   * Latest known value of every field. A partial (manual) snapshot must not hide
   * the other counters, so each field comes from the last snapshot that has it.
   */
  public static Map<String, Object> latestValues(List<Object> snaps) {
    if (snaps.isEmpty()) return null;
    Map<String, Object> out = Js.obj("t", g(snaps.get(snaps.size() - 1), "t"));
    for (String f : new String[] {"followers", "views", "likes", "videos", "following"}) {
      Map<String, Object> s = lastWith(snaps, f);
      out.put(f, s != null ? s.get(f) : null);
      if (f.equals("followers")) out.put("followersApprox", Js.truthy(g(s, "followersApprox")));
    }
    return out;
  }

  /**
   * Videos seen in the latest refresh. Older ones (dropped from the public feed) keep frozen
   * numbers and would skew averages, so they are archived. Falls back to all when unknown.
   * @return {current, archived}
   */
  public static Map<String, Object> splitVideos(Object account, List<Object> videos) {
    // Counter-only readings (every 30 s) do not touch videos: compare with the last video reading.
    Object ref = or(g(account, "lastVideoRefresh"), g(account, "lastRefresh"));
    List<Object> current = new ArrayList<>();
    if (Js.truthy(ref)) for (Object v : videos) if (Js.same(g(v, "updatedAt"), ref)) current.add(v);
    if (current.isEmpty()) return Js.obj("current", videos, "archived", new ArrayList<Object>());
    List<Object> archived = new ArrayList<>();
    for (Object v : videos) if (!Js.same(g(v, "updatedAt"), ref)) archived.add(v);
    return Js.obj("current", current, "archived", archived);
  }

  /** Summary of an account. `now` is the JS Date.now() used by summarizeVideos and goalProgress. */
  public static Map<String, Object> accountSummary(Object account, List<Object> snaps, List<Object> videos, double now) {
    String reach = reachField(g(account, "platform"));
    String[] pk = {"d1", "d7", "d30"};
    long[] pv = {DAY, 7 * DAY, 30 * DAY};
    Map<String, Object> deltas = new LinkedHashMap<>();
    for (String field : new String[] {"followers", reach, "videos"}) {
      if (field == null) continue;
      Map<String, Object> d = new LinkedHashMap<>();
      deltas.put(field, d);
      for (int i = 0; i < pk.length; i++) d.put(pk[i], delta(snaps, field, pv[i]));
    }
    List<Object> series = dailySeries(snaps, "followers");
    List<Object> spark = new ArrayList<>();
    for (Object p : series.subList(Math.max(0, series.size() - 30), series.size())) spark.add(g(p, "value"));
    Map<String, Object> vids = summarizeVideos(list(splitVideos(account, videos).get("current")), now);
    Map<String, Object> latest = latestValues(snaps);
    Map<String, Object> fc = forecast(snaps, "followers");
    Object best = vids.get("best");
    Map<String, Object> v2 = new LinkedHashMap<>(vids);
    v2.put("best", best != null ? Js.obj("id", g(best, "id"), "title", g(best, "title"), "views", views(best)) : null);
    return Js.obj(
        "latest", latest,
        "snapshotCount", (long) snaps.size(),
        "reachField", reach,
        "deltas", deltas,
        "spark", spark,
        "forecast", fc,
        "goal", goalProgress(g(account, "goal"), latest == null ? Js.UNDEFINED : latest.get("followers"), fc == null ? Js.UNDEFINED : fc.get("perDay"), now),
        "videos", v2);
  }

  public static Map<String, Object> accountSummary(Object account, List<Object> snaps, List<Object> videos) {
    return accountSummary(account, snaps, videos, Js.now());
  }

  // ---------- weekly report ----------

  /** Change of `field` between two moments; partial when history starts inside the window. */
  private static Map<String, Object> gainBetween(List<Object> snaps, String field, double from, double to) {
    Map<String, Object> end = valueAt(snaps, field, to);
    if (end == null) return null;
    Map<String, Object> start = valueAt(snaps, field, from);
    boolean partial = false;
    if (start == null) {
      for (Object s : snaps) {
        if (nn(g(s, field)) && ms(g(s, "t")) >= from && ms(g(s, "t")) <= to) {
          start = m(s);
          break;
        }
      }
      partial = true;
    }
    if (start == null || ms(g(start, "t")) > ms(g(end, "t"))) return null;
    return Js.obj("abs", N(num(g(end, field)) - num(g(start, field))), "partial", partial);
  }

  private static String key(String field) {
    return field == null ? "null" : field; // s[null] reads the "null" property in JS
  }

  /**
   * Last 7 days vs the 7 before, per account and in total.
   * @param items [{account, snaps, videos}]
   */
  public static Map<String, Object> weeklyReport(List<Object> items, double now) {
    final double from = now - 7 * DAY;
    final double prevFrom = now - 14 * DAY;
    List<Map<String, Object>> rows = new ArrayList<>();
    for (Object it : items) {
      Object account = g(it, "account");
      List<Object> snaps = list(g(it, "snaps"));
      List<Object> videos = list(g(it, "videos"));
      String reach = reachField(g(account, "platform"));
      List<Object> posted = new ArrayList<>();
      for (Object v : videos) {
        Object p = g(v, "published");
        if (Js.truthy(p) && ms(p) >= from && ms(p) <= now) posted.add(v);
      }
      List<Object> withViews = new ArrayList<>();
      for (Object v : posted) if (nn(views(v))) withViews.add(v);
      withViews.sort((a, b) -> sign(num(views(b)) - num(views(a))));
      Object best = withViews.isEmpty() ? null : withViews.get(0);
      Map<String, Object> lv = latestValues(snaps);
      rows.add(Js.obj(
          "id", g(account, "id"),
          "name", g(account, "name"),
          "platform", g(account, "platform"),
          "avatar", or(g(account, "avatar"), null),
          "lastRefresh", or(g(account, "lastRefresh"), null),
          "followers", lv == null ? null : or(lv.get("followers"), null),
          "gain", gainBetween(snaps, "followers", from, now),
          "prevGain", gainBetween(snaps, "followers", prevFrom, from),
          "reachField", reach,
          "reachGain", gainBetween(snaps, key(reach), from, now),
          "posted", (long) posted.size(),
          "best", best != null
              ? Js.obj("id", g(best, "id"), "title", g(best, "title"), "url", g(best, "url"), "views", views(best), "thumb", or(g(best, "thumb"), null))
              : null));
    }
    rows.sort((a, b) -> sign(gainAbs(b) - gainAbs(a)));
    List<Map<String, Object>> withBest = new ArrayList<>();
    for (Map<String, Object> r : rows) if (Js.truthy(r.get("best"))) withBest.add(r);
    withBest.sort((a, b) -> sign(num(g(b.get("best"), "views")) - num(g(a.get("best"), "views"))));
    Map<String, Object> wb = withBest.isEmpty() ? null : withBest.get(0);
    double postedTotal = 0;
    long growing = 0;
    for (Map<String, Object> r : rows) {
      postedTotal = postedTotal + num(r.get("posted"));
      Object gn = r.get("gain");
      if (Js.truthy(gn) && num(g(gn, "abs")) > 0) growing++;
    }
    Map<String, Object> bestTotal = null;
    if (wb != null) {
      bestTotal = new LinkedHashMap<>(m(wb.get("best")));
      bestTotal.put("account", wb.get("name"));
    }
    return Js.obj(
        "from", Js.iso(from),
        "to", Js.iso(now),
        "rows", new ArrayList<Object>(rows),
        "totals", Js.obj(
            "gain", sumAbs(rows, "gain"),
            "prevGain", sumAbs(rows, "prevGain"),
            "posted", N(postedTotal),
            "growing", growing,
            "best", bestTotal));
  }

  public static Map<String, Object> weeklyReport(List<Object> items) {
    return weeklyReport(items, Js.now());
  }

  private static double gainAbs(Map<String, Object> row) {
    Object gn = row.get("gain");
    Object abs = g(gn, "abs");
    return nn(abs) ? num(abs) : Double.NEGATIVE_INFINITY;
  }

  private static Number sumAbs(List<Map<String, Object>> rows, String k) {
    double s = 0;
    int n = 0;
    for (Map<String, Object> r : rows) {
      Object x = r.get(k);
      if (Js.truthy(x)) {
        s = s + num(g(x, "abs"));
        n++;
      }
    }
    return n == 0 ? null : N(s);
  }

  // ---------- goals ----------

  /**
   * Progress toward a followers goal and, at the current pace (14-day trend), when it should be reached.
   * @param current followers now (null/Js.UNDEFINED = unknown)
   * @param perDay  trend (null/Js.UNDEFINED = unknown)
   * @return {target, pct, remaining, reached, reachedAt, eta} or null
   */
  public static Map<String, Object> goalProgress(Object goal, Object current, Object perDay, double now) {
    Object target = g(goal, "target");
    if (!Js.truthy(target) || !nn(current)) return null;
    double cur = num(current);
    double span = num(target) - num(g(goal, "start"));
    boolean reached = cur >= num(target) || Js.truthy(g(goal, "reachedAt"));
    double pct = reached ? 1 : span > 0 ? Math.min(1, Math.max(0, (cur - num(g(goal, "start"))) / span)) : 0;
    double remaining = Math.max(0, num(target) - cur);
    String eta = !reached && num(perDay) > 0 ? Js.iso(now + (remaining / num(perDay)) * DAY) : null;
    return Js.obj("target", target, "pct", N(pct), "remaining", N(remaining), "reached", reached, "reachedAt", or(g(goal, "reachedAt"), null), "eta", eta);
  }

  public static Map<String, Object> goalProgress(Object goal, Object current, Object perDay) {
    return goalProgress(goal, current, perDay, Js.now());
  }

  // ---------- when to post ----------

  private static final String[] WEEKDAYS = {"Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"};
  private static final double[][] SLOTS = {{0, 6}, {6, 12}, {12, 18}, {18, 24}};
  private static final String[] SLOT_LABELS = {"Nuit, 0 h – 6 h", "Matin, 6 h – 12 h", "Après-midi, 12 h – 18 h", "Soir, 18 h – 24 h"};
  private static final double[][] DURATIONS = {{0, 15}, {15, 30}, {30, 60}, {60, 180}, {180, Double.POSITIVE_INFINITY}};
  private static final String[] DURATION_LABELS = {"Moins de 15 s", "15 à 30 s", "30 s à 1 min", "1 à 3 min", "Plus de 3 min"};

  /** A group needs this many videos before it can be called "best". */
  public static final int INSIGHT_MIN_VIDEOS = 3;

  private interface KeyOf {
    double key(Object v);
  }

  private interface Label {
    String label(int k);
  }

  private static int findIndex(double[][] ranges, double x) {
    for (int i = 0; i < ranges.length; i++) if (x >= ranges[i][0] && x < ranges[i][1]) return i;
    return -1;
  }

  /**
   * Compares published videos by weekday, time slot and format/duration (local time).
   * Each group's median views is divided by the account's median, so a "×1,8" means
   * "these videos usually get 1.8 times the usual views". Videos under 48 h are left out.
   * @param opts {platform, now = Js.now()}; null = defaults
   */
  public static Map<String, Object> postingInsights(List<Object> videos, Map<String, Object> opts) {
    final Object platform = opt(opts, "platform", Js.UNDEFINED);
    Object nowV = opt(opts, "now", Js.UNDEFINED);
    final double now = nowV == Js.UNDEFINED ? Js.now() : num(nowV);
    List<Object> pool = new ArrayList<>();
    for (Object v : videos) {
      Object p = g(v, "published");
      if (nn(views(v)) && Js.truthy(p) && now - ms(p) >= 2 * DAY) pool.add(v);
    }
    List<Object> pv = new ArrayList<>();
    for (Object v : pool) pv.add(views(v));
    Object base = median(pv);
    List<Object> dims = new ArrayList<>();
    if (!pool.isEmpty() && Js.truthy(base)) {
      List<Object[]> defs = new ArrayList<>();
      defs.add(new Object[] {"day", tr("Jour de publication"), (KeyOf) v -> local(ms(g(v, "published")))[7], new int[] {1, 2, 3, 4, 5, 6, 0}, (Label) k -> tr(WEEKDAYS[k])});
      defs.add(new Object[] {"slot", tr("Heure de publication"), (KeyOf) v -> findIndex(SLOTS, local(ms(g(v, "published")))[3]), new int[] {0, 1, 2, 3}, (Label) k -> tr(SLOT_LABELS[k])});
      if (Js.same(platform, "youtube")) {
        defs.add(new Object[] {"format", "Format", (KeyOf) v -> Js.truthy(g(v, "isShort")) ? 0 : 1, new int[] {0, 1}, (Label) k -> k == 0 ? "Shorts" : tr("Vidéos longues")});
      } else {
        defs.add(new Object[] {"format", tr("Durée"), (KeyOf) v -> !nn(g(v, "duration")) ? -1 : findIndex(DURATIONS, num(g(v, "duration"))), new int[] {0, 1, 2, 3, 4}, (Label) k -> tr(DURATION_LABELS[k])});
      }
      for (Object[] d : defs) {
        KeyOf keyOf = (KeyOf) d[2];
        Label label = (Label) d[4];
        List<Map<String, Object>> rows = new ArrayList<>();
        for (int k : (int[]) d[3]) {
          List<Object> vs = new ArrayList<>();
          for (Object v : pool) if (keyOf.key(v) == k) vs.add(views(v));
          Object med = median(vs);
          if (vs.isEmpty()) continue;
          rows.add(Js.obj("key", (long) k, "label", label.label(k), "n", (long) vs.size(), "median", med, "ratio", med != null ? N(num(med) / num(base)) : null));
        }
        Map<String, Object> best = null;
        if (rows.size() > 1) {
          for (Map<String, Object> r : rows) {
            if (num(r.get("n")) < INSIGHT_MIN_VIDEOS) continue;
            if (best == null || num(r.get("ratio")) > num(best.get("ratio"))) best = r;
          }
        }
        dims.add(Js.obj("id", d[0], "title", d[1], "rows", new ArrayList<Object>(rows), "best", best));
      }
    }
    List<Map<String, Object>> tips = new ArrayList<>();
    for (Object d : dims) {
      Object b = g(d, "best");
      if (Js.truthy(b) && num(g(b, "ratio")) >= 1.2) tips.add(Js.obj("dim", g(d, "id"), "label", g(b, "label"), "ratio", g(b, "ratio"), "n", g(b, "n")));
    }
    tips.sort((a, b) -> sign(num(b.get("ratio")) - num(a.get("ratio"))));
    return Js.obj("sample", (long) pool.size(), "baseMedian", base, "dims", dims, "tips", new ArrayList<Object>(tips));
  }

  /** postingInsights(videos, { platform, now }) */
  public static Map<String, Object> postingInsights(List<Object> videos, Object platform, double now) {
    return postingInsights(videos, Js.obj("platform", platform, "now", now));
  }

  // ---------- compare two periods ----------

  public static final List<String> PERIOD_KINDS = Collections.unmodifiableList(Arrays.asList("week", "month", "30d", "year"));

  private static Map<String, Object> range(double start, double end) {
    return Js.obj("start", N(start), "end", N(end));
  }

  /** x.setFullYear(x.getFullYear() - 1) on new Date(t), in local time. */
  private static double yearAgo(double t) {
    long[] x = local(t);
    if (x == null) return Double.NaN;
    return utc(makeLocalWall(x[0] - 1, x[1], x[2], x[3], x[4], x[5], x[6]));
  }

  /**
   * Local-time boundaries of the two periods to compare. The current one ends now, and the
   * previous one has the same length ("à date"), so a half-finished week is compared with
   * the same half of last week.
   * @return {kind, current: {start, end}, previous: {start, end}}
   */
  public static Map<String, Object> comparePeriods(Object kind, double now) {
    long[] d = local(now);
    double nan = Double.NaN;
    if (Js.same(kind, "week")) {
      double s = d == null ? nan : newDate(d[0], d[1], d[2] - ((d[7] + 6) % 7)); // Monday 00:00
      long[] sl = local(s);
      double ps = sl == null ? nan : newDate(sl[0], sl[1], sl[2] - 7);
      return Js.obj("kind", kind, "current", range(s, now), "previous", range(ps, ps + (now - s)));
    }
    if (Js.same(kind, "month")) {
      double s = d == null ? nan : newDate(d[0], d[1], 1);
      double ps = d == null ? nan : newDate(d[0], d[1] - 1, 1);
      long[] lastDayL = d == null ? null : local(newDate(d[0], d[1], 0));
      double lastDay = lastDayL == null ? nan : lastDayL[2];
      long[] psl = local(ps);
      double pe = psl == null ? nan : newDate(psl[0], psl[1], Math.min(d[2], lastDay), d[3], d[4], d[5]);
      return Js.obj("kind", kind, "current", range(s, now), "previous", range(ps, Math.min(pe, s)));
    }
    if (Js.same(kind, "year")) {
      double start = now - 30 * DAY;
      return Js.obj("kind", kind, "current", range(start, now), "previous", range(yearAgo(start), yearAgo(now)));
    }
    return Js.obj("kind", "30d", "current", range(now - 30 * DAY, now), "previous", range(now - 60 * DAY, now - 30 * DAY));
  }

  public static Map<String, Object> comparePeriods(Object kind) {
    return comparePeriods(kind, Js.now());
  }

  /**
   * Value of `field` at time t, read between the two surrounding readings (linear).
   * null before the first reading, or more than a week after the last one.
   */
  public static Object interpolateAt(List<Object> snaps, String field, double t) {
    List<Object> pts = new ArrayList<>();
    for (Object s : snaps) if (nn(g(s, field))) pts.add(s);
    if (pts.isEmpty() || t < ms(g(pts.get(0), "t"))) return null;
    Object last = pts.get(pts.size() - 1);
    if (t >= ms(g(last, "t"))) return t - ms(g(last, "t")) <= 7 * DAY ? g(last, field) : null;
    for (int i = 0; i < pts.size() - 1; i++) {
      double a = ms(g(pts.get(i), "t"));
      double b = ms(g(pts.get(i + 1), "t"));
      if (t >= a && t < b) {
        double x = num(g(pts.get(i), field));
        double y = num(g(pts.get(i + 1), field));
        return N(x + ((y - x) * (t - a)) / (b - a));
      }
    }
    return null;
  }

  /**
   * Gains of one period: followers, reach (views or likes) and published videos (from the
   * account's video counter), plus the best video published in it. When tracking started
   * during the period, the gain counts from the first reading and `since` says when.
   * @param period {start, end} in ms
   * @param opts   {reach = 'views', scores = empty LinkedHashMap (video id to {score, ...})}; null = defaults
   * @return {start, end, gains, best, bestScore}
   */
  public static Map<String, Object> periodStats(List<Object> snaps, List<Object> videos, Map<String, Object> period, Map<String, Object> opts) {
    Object startV = g(period, "start");
    Object endV = g(period, "end");
    double start = num(startV);
    double end = num(endV);
    Object reach = opt(opts, "reach", "views");
    Object scoresV = opt(opts, "scores", null);
    Map<Object, Object> scores = scoresV instanceof Map ? castMap(scoresV) : new LinkedHashMap<Object, Object>();
    Map<String, Object> gains = new LinkedHashMap<>();
    for (String field : new String[] {"followers", Js.string(reach), "videos"}) {
      Map<String, Object> first = firstWith(snaps, field);
      double from = start;
      Object a = interpolateAt(snaps, field, start);
      // Tracking started during the period: count from the first reading, but only when that
      // still covers at least half of it (one day of a month would make a meaningless "+20 000 %").
      if (a == null && first != null && ms(g(first, "t")) > start && end - ms(g(first, "t")) >= (end - start) / 2) {
        a = g(first, field);
        from = ms(g(first, "t"));
      }
      Object b = interpolateAt(snaps, field, end);
      gains.put(field, a == null || b == null || end <= from ? null : Js.obj("value", N(Js.round(num(b) - num(a))), "since", from > start ? N(from) : null));
    }
    List<Object> posted = new ArrayList<>();
    for (Object v : videos) {
      Object p = g(v, "published");
      if (Js.truthy(p) && ms(p) >= start && ms(p) < end) posted.add(v);
    }
    List<Object> top = topVideos(posted, scores, 1);
    Object best = top.isEmpty() ? null : top.get(0);
    return Js.obj("start", startV, "end", endV, "gains", gains, "best", best, "bestScore", best != null ? g(scores.get(g(best, "id")), "score") : null);
  }

  @SuppressWarnings("unchecked")
  private static Map<Object, Object> castMap(Object v) {
    return (Map<Object, Object>) v;
  }

  public static final int SCORE_MIN_VIDEOS = 5;
  public static final long SCORE_MIN_AGE = 2 * DAY;

  /**
   * Score of each video: its views divided by the views of a usual video of the account
   * (median of the videos published more than 48 h ago). ×1 = a usual video, ×3 = three times more.
   * On YouTube, Shorts are compared with Shorts and long videos with long videos when each
   * format has at least 3 mature videos. Videos under 48 h are still climbing: no score yet.
   * @param pool videos that set the baseline (the account's current videos)
   * @param opts {platform, now = Js.now(), targets = pool (videos to score; archived videos use the same baseline)}; null = defaults
   * @return {ready, sample, median, scores}; scores is a LinkedHashMap&lt;Object,Object&gt; (JS Map) from video id to {score, ref, kind} or {score: null, young: true}
   */
  public static Map<String, Object> videoScores(List<Object> pool, Map<String, Object> opts) {
    Object platform = opt(opts, "platform", Js.UNDEFINED);
    Object nowV = opt(opts, "now", Js.UNDEFINED);
    final double now = nowV == Js.UNDEFINED ? Js.now() : num(nowV);
    List<Object> targets = list(opt(opts, "targets", pool));
    List<Object> base = new ArrayList<>();
    for (Object v : pool) if (isMature(v, now)) base.add(v);
    Map<Object, Object> scores = new LinkedHashMap<>();
    if (base.size() < SCORE_MIN_VIDEOS) return Js.obj("ready", false, "sample", (long) base.size(), "median", null, "scores", scores);
    List<Object> bv = new ArrayList<>();
    for (Object v : base) bv.add(views(v));
    Object all = median(bv);
    Map<String, Object> byKind = new LinkedHashMap<>();
    boolean yt = Js.same(platform, "youtube");
    if (yt) {
      for (String kind : new String[] {"short", "long"}) {
        List<Object> l = new ArrayList<>();
        for (Object v : base) if (kind.equals("short") == Js.truthy(g(v, "isShort"))) l.add(views(v));
        byKind.put(kind, l.size() >= 3 ? median(l) : null);
      }
    }
    for (Object v : targets) {
      if (!nn(views(v))) continue;
      if (!isMature(v, now)) {
        scores.put(g(v, "id"), Js.obj("score", null, "young", true));
        continue;
      }
      String kind = yt ? (Js.truthy(g(v, "isShort")) ? "short" : "long") : null;
      Object ref = kind != null && Js.truthy(byKind.get(kind)) ? byKind.get(kind) : all;
      if (!Js.truthy(ref)) continue;
      scores.put(g(v, "id"), Js.obj("score", N(num(views(v)) / num(ref)), "ref", ref, "kind", kind != null && Js.truthy(byKind.get(kind)) ? kind : "all"));
    }
    return Js.obj("ready", true, "sample", (long) base.size(), "median", all, "scores", scores);
  }

  /** videoScores(pool, { platform, now }) with targets = pool */
  public static Map<String, Object> videoScores(List<Object> pool, Object platform, double now) {
    return videoScores(pool, Js.obj("platform", platform, "now", now));
  }

  private static boolean isMature(Object v, double now) {
    Object p = g(v, "published");
    return nn(views(v)) && Js.truthy(p) && now - ms(p) >= SCORE_MIN_AGE;
  }

  public static final int TITLE_MIN_VIDEOS = 8;
  public static final int TITLE_MIN_GROUP = 3;

  private static final Pattern HASHTAG = Pattern.compile("#([\\p{L}\\p{N}_]+)");

  /** Hashtags of a title, lowercase, without the format tags (#shorts says nothing about the subject). */
  public static List<String> hashtagsOf(Object title) {
    String s = nn(title) ? Js.string(title) : "";
    LinkedHashSet<String> tags = new LinkedHashSet<>();
    Matcher mt = HASHTAG.matcher(s);
    while (mt.find()) tags.add(lowerCase(mt.group(1)));
    List<String> out = new ArrayList<>();
    for (String t : tags) if (!t.equals("shorts") && !t.equals("short")) out.add(t);
    return out;
  }

  /**
   * String.prototype.toLowerCase. Java's own misreads the final sigma before a digit ("ΣΑΣ3"), so
   * capital sigma is decided here with the Unicode Final_Sigma rule.
   */
  static String lowerCase(String s) {
    if (s.indexOf('\u03a3') < 0) return s.toLowerCase(java.util.Locale.ROOT);
    StringBuilder b = new StringBuilder(s.length());
    for (int i = 0; i < s.length(); ) {
      int c = s.codePointAt(i);
      int n = Character.charCount(c);
      if (c == 0x3a3) b.append(finalSigma(s, i) ? '\u03c2' : '\u03c3');
      else b.append(new String(Character.toChars(c)).toLowerCase(java.util.Locale.ROOT));
      i += n;
    }
    return b.toString();
  }

  private static boolean cased(int c) {
    return Character.isUpperCase(c) || Character.isLowerCase(c) || Character.isTitleCase(c);
  }

  private static boolean caseIgnorable(int c) {
    switch (Character.getType(c)) {
      case Character.NON_SPACING_MARK:
      case Character.ENCLOSING_MARK:
      case Character.FORMAT:
      case Character.MODIFIER_LETTER:
      case Character.MODIFIER_SYMBOL:
        return true;
      default:
        return "'.:\u00b7\u0387\u05f4\u2018\u2019\u2024\u2027\ufe13\ufe52\ufe55\uff07\uff0e\uff1a".indexOf(c) >= 0;
    }
  }

  /** Final_Sigma: a cased letter before (skipping case-ignorables) and none after. */
  private static boolean finalSigma(String s, int i) {
    boolean before = false;
    for (int k = i; k > 0; ) {
      int c = s.codePointBefore(k);
      k -= Character.charCount(c);
      if (caseIgnorable(c)) continue;
      before = cased(c);
      break;
    }
    if (!before) return false;
    for (int k = i + 1; k < s.length(); ) {
      int c = s.codePointAt(k);
      k += Character.charCount(c);
      if (caseIgnorable(c)) continue;
      return !cased(c);
    }
    return true;
  }

  /** \p{Extended_Pictographic} (Unicode 16, as Node 24): ranges of code points. Java 8 regex has no such property. */
  private static final int[] PICTO = {
    0xa9, 0xa9, 0xae, 0xae, 0x203c, 0x203c, 0x2049, 0x2049, 0x2122, 0x2122, 0x2139, 0x2139, 0x2194, 0x2199, 0x21a9, 0x21aa, 0x231a, 0x231b,
    0x2328, 0x2328, 0x23cf, 0x23cf, 0x23e9, 0x23f3, 0x23f8, 0x23fa, 0x24c2, 0x24c2, 0x25aa, 0x25ab, 0x25b6, 0x25b6, 0x25c0, 0x25c0, 0x25fb, 0x25fe,
    0x2600, 0x2604, 0x260e, 0x260e, 0x2611, 0x2611, 0x2614, 0x2615, 0x2618, 0x2618, 0x261d, 0x261d, 0x2620, 0x2620, 0x2622, 0x2623, 0x2626, 0x2626,
    0x262a, 0x262a, 0x262e, 0x262f, 0x2638, 0x263a, 0x2640, 0x2640, 0x2642, 0x2642, 0x2648, 0x2653, 0x265f, 0x2660, 0x2663, 0x2663, 0x2665, 0x2666,
    0x2668, 0x2668, 0x267b, 0x267b, 0x267e, 0x267f, 0x2692, 0x2697, 0x2699, 0x2699, 0x269b, 0x269c, 0x26a0, 0x26a1, 0x26a7, 0x26a7, 0x26aa, 0x26ab,
    0x26b0, 0x26b1, 0x26bd, 0x26be, 0x26c4, 0x26c5, 0x26c8, 0x26c8, 0x26ce, 0x26cf, 0x26d1, 0x26d1, 0x26d3, 0x26d4, 0x26e9, 0x26ea, 0x26f0, 0x26f5,
    0x26f7, 0x26fa, 0x26fd, 0x26fd, 0x2702, 0x2702, 0x2705, 0x2705, 0x2708, 0x270d, 0x270f, 0x270f, 0x2712, 0x2712, 0x2714, 0x2714, 0x2716, 0x2716,
    0x271d, 0x271d, 0x2721, 0x2721, 0x2728, 0x2728, 0x2733, 0x2734, 0x2744, 0x2744, 0x2747, 0x2747, 0x274c, 0x274c, 0x274e, 0x274e, 0x2753, 0x2755,
    0x2757, 0x2757, 0x2763, 0x2764, 0x2795, 0x2797, 0x27a1, 0x27a1, 0x27b0, 0x27b0, 0x27bf, 0x27bf, 0x2934, 0x2935, 0x2b05, 0x2b07, 0x2b1b, 0x2b1c,
    0x2b50, 0x2b50, 0x2b55, 0x2b55, 0x3030, 0x3030, 0x303d, 0x303d, 0x3297, 0x3297, 0x3299, 0x3299, 0x1f004, 0x1f004, 0x1f02c, 0x1f02f, 0x1f094, 0x1f09f,
    0x1f0af, 0x1f0b0, 0x1f0c0, 0x1f0c0, 0x1f0cf, 0x1f0d0, 0x1f0f6, 0x1f0ff, 0x1f170, 0x1f171, 0x1f17e, 0x1f17f, 0x1f18e, 0x1f18e, 0x1f191, 0x1f19a,
    0x1f1ae, 0x1f1e5, 0x1f201, 0x1f20f, 0x1f21a, 0x1f21a, 0x1f22f, 0x1f22f, 0x1f232, 0x1f23a, 0x1f23c, 0x1f23f, 0x1f249, 0x1f25f, 0x1f266, 0x1f321,
    0x1f324, 0x1f393, 0x1f396, 0x1f397, 0x1f399, 0x1f39b, 0x1f39e, 0x1f3f0, 0x1f3f3, 0x1f3f5, 0x1f3f7, 0x1f3fa, 0x1f400, 0x1f4fd, 0x1f4ff, 0x1f53d,
    0x1f549, 0x1f54e, 0x1f550, 0x1f567, 0x1f56f, 0x1f570, 0x1f573, 0x1f57a, 0x1f587, 0x1f587, 0x1f58a, 0x1f58d, 0x1f590, 0x1f590, 0x1f595, 0x1f596,
    0x1f5a4, 0x1f5a5, 0x1f5a8, 0x1f5a8, 0x1f5b1, 0x1f5b2, 0x1f5bc, 0x1f5bc, 0x1f5c2, 0x1f5c4, 0x1f5d1, 0x1f5d3, 0x1f5dc, 0x1f5de, 0x1f5e1, 0x1f5e1,
    0x1f5e3, 0x1f5e3, 0x1f5e8, 0x1f5e8, 0x1f5ef, 0x1f5ef, 0x1f5f3, 0x1f5f3, 0x1f5fa, 0x1f64f, 0x1f680, 0x1f6c5, 0x1f6cb, 0x1f6d2, 0x1f6d5, 0x1f6e5,
    0x1f6e9, 0x1f6e9, 0x1f6eb, 0x1f6f0, 0x1f6f3, 0x1f6ff, 0x1f7da, 0x1f7ff, 0x1f80c, 0x1f80f, 0x1f848, 0x1f84f, 0x1f85a, 0x1f85f, 0x1f888, 0x1f88f,
    0x1f8ae, 0x1f8af, 0x1f8bc, 0x1f8bf, 0x1f8c2, 0x1f8cf, 0x1f8d9, 0x1f8ff, 0x1f90c, 0x1f93a, 0x1f93c, 0x1f945, 0x1f947, 0x1f9ff, 0x1fa58, 0x1fa5f,
    0x1fa6e, 0x1faff, 0x1fc00, 0x1fffd,
  };

  private static boolean hasPictographic(String t) {
    for (int i = 0; i < t.length(); ) {
      int c = t.codePointAt(i);
      for (int k = 0; k < PICTO.length; k += 2) {
        if (c < PICTO[k]) break;
        if (c <= PICTO[k + 1]) return true;
      }
      i += Character.charCount(c);
    }
    return false;
  }

  /** /(?<![\p{L}#])\p{Lu}{3,}(?!\p{L})/u: a word of 3+ capitals, not inside a word or a hashtag. */
  private static boolean hasCapsWord(String t) {
    int i = 0;
    while (i < t.length()) {
      int c = t.codePointAt(i);
      if (Character.getType(c) != Character.UPPERCASE_LETTER) {
        i += Character.charCount(c);
        continue;
      }
      int start = i;
      int count = 0;
      int j = i;
      while (j < t.length()) {
        int x = t.codePointAt(j);
        if (Character.getType(x) != Character.UPPERCASE_LETTER) break;
        count++;
        j += Character.charCount(x);
      }
      boolean prevOk = true;
      if (start > 0) {
        int p = t.codePointBefore(start);
        prevOk = !Character.isLetter(p) && p != '#';
      }
      boolean nextOk = j >= t.length() || !Character.isLetter(t.codePointAt(j));
      if (prevOk && nextOk && count >= 3) return true;
      i = j;
    }
    return false;
  }

  /** Character p matched case-insensitively as by /iu (simple case folding: ſ folds to s). */
  private static boolean ci(char c, char p) {
    if (Character.toLowerCase(c) == p && c < 128) return true;
    return p == 's' && c == '\u017f';
  }

  private static boolean ciAt(String t, int i, String word) {
    if (i + word.length() > t.length()) return false;
    for (int k = 0; k < word.length(); k++) if (!ci(t.charAt(i + k), word.charAt(k))) return false;
    return true;
  }

  private static final String[] PERSONAL_WORDS = {"je", "mon", "ma", "mes", "moi"};

  /** /(?<!\p{L})(?:j['’]|(?:je|mon|ma|mes|moi)(?!\p{L}))/iu */
  private static boolean hasPersonal(String t) {
    for (int i = 0; i < t.length(); i++) {
      if (i > 0 && Character.isLetter(t.codePointBefore(i))) continue;
      if (Character.isLowSurrogate(t.charAt(i)) && i > 0 && Character.isHighSurrogate(t.charAt(i - 1))) continue;
      if (ci(t.charAt(i), 'j') && i + 1 < t.length() && (t.charAt(i + 1) == '\'' || t.charAt(i + 1) == '\u2019')) return true;
      for (String w : PERSONAL_WORDS) {
        if (ciAt(t, i, w)) {
          int e = i + w.length();
          if (e >= t.length() || !Character.isLetter(t.codePointAt(e))) return true;
        }
      }
    }
    return false;
  }

  private static final Pattern HASHTAG_ALL = Pattern.compile("#[\\p{L}\\p{N}_]+");

  private interface Test {
    boolean test(String t);
  }

  private static final Object[][] TITLE_FEATURES = {
    {"question", "Une question", (Test) t -> t.contains("?")},
    {"number", "Un chiffre", (Test) t -> HASHTAG_ALL.matcher(t).replaceAll("").matches("(?s).*[0-9].*")},
    {"caps", "Un mot en MAJUSCULES", (Test) Metrics::hasCapsWord},
    {"emoji", "Un emoji", (Test) Metrics::hasPictographic},
    {"exclaim", "Un point d’exclamation", (Test) t -> t.contains("!")},
    {"brackets", "Des parenthèses ou crochets", (Test) t -> t.contains("(") || t.contains("[")},
    {"personal", "« Je », « j’ », « mon », « ma »…", (Test) Metrics::hasPersonal},
    {"hashtag", "Un hashtag", (Test) t -> hashtagsOf(t).size() > 0},
  };

  private static final double[][] TITLE_LENGTHS = {{0, 30}, {30, 60}, {60, Double.POSITIVE_INFINITY}};
  private static final String[] TITLE_LENGTH_LABELS = {"Court (moins de 30 caractères)", "Moyen (30 à 60 caractères)", "Long (plus de 60 caractères)"};

  private static Object scoreOf(Map<Object, Object> scores, Object v) {
    return g(scores.get(g(v, "id")), "score");
  }

  /**
   * What the titles of the best videos have in common. Works on video scores (views ÷ a usual
   * video, see videoScores) so Shorts and long videos, old and recent, compare fairly.
   * A feature is compared only when at least 3 videos have it and 3 do not:
   * ratio = median score with it ÷ median score without it.
   * @param scores the JS Map of videoScores (LinkedHashMap from video id to {score, ...})
   */
  public static Map<String, Object> titleInsights(List<Object> videos, final Map<Object, Object> scores) {
    List<Object> pool = new ArrayList<>();
    for (Object v : videos) {
      Object t = g(v, "title");
      if (nn(scoreOf(scores, v)) && t instanceof String && !Js.trim((String) t).isEmpty()) pool.add(v);
    }
    if (pool.size() < TITLE_MIN_VIDEOS) {
      return Js.obj("ready", false, "sample", (long) pool.size(), "features", new ArrayList<Object>(), "lengths", new ArrayList<Object>(), "bestLength", null,
          "hashtags", new ArrayList<Object>(), "tips", new ArrayList<Object>());
    }
    List<Map<String, Object>> features = new ArrayList<>();
    for (Object[] f : TITLE_FEATURES) {
      Test test = (Test) f[2];
      List<Object> yes = new ArrayList<>();
      List<Object> no = new ArrayList<>();
      for (Object v : pool) if (test.test((String) g(v, "title"))) yes.add(scoreOf(scores, v));
      for (Object v : pool) if (!test.test((String) g(v, "title"))) no.add(scoreOf(scores, v));
      Object withMedian = median(yes);
      Object withoutMedian = median(no);
      boolean enough = yes.size() >= TITLE_MIN_GROUP && no.size() >= TITLE_MIN_GROUP;
      if (yes.isEmpty()) continue;
      features.add(Js.obj("id", f[0], "label", tr((String) f[1]), "n", (long) yes.size(), "nWithout", (long) no.size(), "withMedian", withMedian, "withoutMedian", withoutMedian,
          "ratio", enough && Js.truthy(withoutMedian) ? N(num(withMedian) / num(withoutMedian)) : null));
    }
    List<Map<String, Object>> lengths = new ArrayList<>();
    for (int i = 0; i < TITLE_LENGTHS.length; i++) {
      List<Object> l = new ArrayList<>();
      for (Object v : pool) {
        String s = Js.trim((String) g(v, "title"));
        int n = s.codePointCount(0, s.length());
        if (n >= TITLE_LENGTHS[i][0] && n < TITLE_LENGTHS[i][1]) l.add(scoreOf(scores, v));
      }
      if (l.isEmpty()) continue;
      lengths.add(Js.obj("label", tr(TITLE_LENGTH_LABELS[i]), "n", (long) l.size(), "median", median(l)));
    }
    List<Map<String, Object>> eligible = new ArrayList<>();
    for (Map<String, Object> l : lengths) if (num(l.get("n")) >= TITLE_MIN_GROUP) eligible.add(l);
    Map<String, Object> bestLength = null;
    if (eligible.size() > 1) {
      bestLength = eligible.get(0);
      for (int i = 1; i < eligible.size(); i++) if (num(eligible.get(i).get("median")) > num(bestLength.get("median"))) bestLength = eligible.get(i);
    }
    Map<String, List<Object>> byTag = new LinkedHashMap<>();
    for (Object v : pool) {
      for (String tag : hashtagsOf(g(v, "title"))) {
        List<Object> l = byTag.get(tag);
        if (l == null) byTag.put(tag, l = new ArrayList<>());
        l.add(v);
      }
    }
    List<Map<String, Object>> hashtags = new ArrayList<>();
    for (Map.Entry<String, List<Object>> e : byTag.entrySet()) {
      if (e.getValue().size() < TITLE_MIN_GROUP) continue;
      List<Object> sc = new ArrayList<>();
      for (Object v : e.getValue()) sc.add(scoreOf(scores, v));
      hashtags.add(Js.obj("tag", e.getKey(), "n", (long) e.getValue().size(), "median", median(sc)));
    }
    hashtags.sort((x, y) -> sign(num(y.get("median")) - num(x.get("median"))));
    List<Map<String, Object>> tips = new ArrayList<>();
    for (Map<String, Object> f : features) {
      Object r = f.get("ratio");
      if (r == null) continue;
      double rv = num(r);
      if (rv >= 1.2 || rv <= 0.8) tips.add(Js.obj("id", f.get("id"), "label", f.get("label"), "ratio", r, "n", f.get("n"), "good", rv >= 1.2));
    }
    tips.sort((x, y) -> sign(Math.abs(StrictMath.log(num(y.get("ratio")))) - Math.abs(StrictMath.log(num(x.get("ratio"))))));
    return Js.obj("ready", true, "sample", (long) pool.size(), "features", new ArrayList<Object>(features), "lengths", new ArrayList<Object>(lengths), "bestLength", bestLength,
        "hashtags", new ArrayList<Object>(head(hashtags, 6)), "tips", new ArrayList<Object>(tips));
  }

  /** The best videos by score, best first (videos without a score are left out). */
  public static List<Object> topVideos(List<Object> videos, final Map<Object, Object> scores, int n) {
    List<Object> l = new ArrayList<>();
    for (Object v : videos) if (nn(scoreOf(scores, v))) l.add(v);
    l.sort((a, b) -> sign(num(scoreOf(scores, b)) - num(scoreOf(scores, a))));
    return head(l, n);
  }

  public static List<Object> topVideos(List<Object> videos, Map<Object, Object> scores) {
    return topVideos(videos, scores, 5);
  }

  private static final Pattern CSV_FORMULA = Pattern.compile("^[=+\\-@\\t\\r]");

  private static String csvCell(Object v) {
    if (!nn(v)) return "";
    String s = Js.string(v);
    // Video titles come from strangers: "=HYPERLINK(…)" must stay text in Excel (CSV injection).
    if (v instanceof String && CSV_FORMULA.matcher(s).find()) s = "'" + s;
    boolean quote = s.indexOf('"') >= 0 || s.indexOf(';') >= 0 || s.indexOf('\n') >= 0 || s.indexOf('\r') >= 0;
    return quote ? "\"" + s.replace("\"", "\"\"") + "\"" : s;
  }

  /**
   * CSV with ";" separator and BOM: opens cleanly in French Excel.
   * @param columns [{label, get}] where get is a java.util.function.Function&lt;Object,Object&gt; applied to each row
   */
  @SuppressWarnings("unchecked")
  public static String toCsv(List<Object> rows, List<Map<String, Object>> columns) {
    StringBuilder b = new StringBuilder("\uFEFF");
    for (int i = 0; i < columns.size(); i++) {
      if (i > 0) b.append(';');
      b.append(csvCell(columns.get(i).get("label")));
    }
    for (Object r : rows) {
      b.append("\r\n");
      for (int i = 0; i < columns.size(); i++) {
        if (i > 0) b.append(';');
        b.append(csvCell(((Function<Object, Object>) columns.get(i).get("get")).apply(r)));
      }
    }
    return b.append("\r\n").toString();
  }

  // ---------- from src/alerts.js ----------

  /** Views per hour of a video over its recent history (points ≥ 30 min apart, within the last 6 h). */
  public static Map<String, Object> recentViewRate(Object video, double now) {
    List<Object> h = new ArrayList<>();
    for (Object p : list(or(g(video, "history"), null))) if (nn(g(p, "views"))) h.add(p);
    if (h.size() < 2) return null;
    Object last = h.get(h.size() - 1);
    double tl = ms(g(last, "t"));
    if (now - tl > 6 * HOUR) return null;
    Object base = null;
    for (int i = h.size() - 2; i >= 0; i--) {
      if (tl - ms(g(h.get(i), "t")) >= 30 * 60000) {
        base = h.get(i);
        break;
      }
    }
    if (base == null || tl - ms(g(base, "t")) > 6 * HOUR) return null;
    double hours = (tl - ms(g(base, "t"))) / HOUR;
    double gain = num(g(last, "views")) - num(g(base, "views"));
    return Js.obj("gain", N(gain), "perHour", N(gain / hours), "hours", N(hours));
  }

  public static Map<String, Object> recentViewRate(Object video) {
    return recentViewRate(video, Js.now());
  }
}
