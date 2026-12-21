package fr.statsprivees.app.engine;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

/**
 * Port of public/lib/growth.js: growth analyses built only on readings already stored (effect of a note,
 * old videos still growing, speed at the same age, publishing pauses, followers around each publication).
 * Pure functions on the same dynamic values as Metrics. `opts` maps hold the JS options; null = defaults.
 */
public final class Growth {
  private Growth() {}

  private static final double DAY = Metrics.DAY;

  private static boolean nn(Object v) {
    return v != null && v != Js.UNDEFINED;
  }

  private static double ms(Object t) {
    return t instanceof String ? Js.parseDate(t) : Double.NaN;
  }

  private static double time(Object o) {
    return ms(Js.get(o, "t"));
  }

  private static double num(Object o, String k) {
    return Js.toNumber(Js.get(o, k));
  }

  private static double opt(Map<String, Object> opts, String k, double dflt) {
    Object v = Js.get(opts, k);
    return v == Js.UNDEFINED ? dflt : Js.toNumber(v);
  }

  /** A JS comparator result for b - a; NaN behaves as 0. */
  private static int sign(double r) {
    return r < 0 ? -1 : r > 0 ? 1 : 0;
  }

  private static List<Object> withField(List<Object> list, String field) {
    List<Object> out = new ArrayList<>();
    if (list != null) for (Object p : list) if (nn(Js.get(p, field))) out.add(p);
    return out;
  }

  /** arr.slice(0, limit) */
  private static List<Object> head(List<Object> l, double limit) {
    int n = (int) limit;
    int end = n < 0 ? Math.max(l.size() + n, 0) : Math.min(n, l.size());
    return new ArrayList<>(l.subList(0, end));
  }

  /** Gain of `field` between two instants, or null when either end was not observed. */
  private static Object gainBetween(List<Object> snaps, String field, double from, double to) {
    Object a = Metrics.interpolateAt(snaps, field, from);
    Object b = Metrics.interpolateAt(snaps, field, to);
    return a == null || b == null ? null : Js.number(Js.round(Js.toNumber(b) - Js.toNumber(a)));
  }

  /**
   * Followers and reach (views/likes) gained the 7 days before and after a note.
   * `waitDays` > 0 = the 7 days after are not over yet.
   * @param opts {reach = 'views', now, days = 7}
   */
  public static Map<String, Object> noteEffect(List<Object> snaps, Object note, Map<String, Object> opts) {
    Object r = Js.get(opts, "reach");
    String reach = r == Js.UNDEFINED ? "views" : Js.string(r);
    double now = opt(opts, "now", Js.now());
    double t = time(note);
    double span = opt(opts, "days", 7) * DAY;
    double waitDays = t + span > now ? Math.ceil((t + span - now) / DAY) : 0;
    return Js.obj("before", around(snaps, reach, t - span, t), "after", waitDays != 0 ? null : around(snaps, reach, t, t + span), "waitDays", Js.number(waitDays));
  }

  private static Map<String, Object> around(List<Object> snaps, String reach, double from, double to) {
    return Js.obj("followers", gainBetween(snaps, "followers", from, to), "reach", gainBetween(snaps, reach, from, to));
  }

  /**
   * Videos older than 30 days that still gained views over the last 7 days, biggest gain first.
   * @param opts {now, minAgeDays = 30, windowDays = 7, limit = 5}
   * @return {list: [{video, gain, since, share}], total}
   */
  public static Map<String, Object> evergreenVideos(List<Object> videos, Map<String, Object> opts) {
    double now = opt(opts, "now", Js.now());
    double minAgeDays = opt(opts, "minAgeDays", 30);
    double windowDays = opt(opts, "windowDays", 7);
    List<Object> gains = new ArrayList<>();
    double total = 0;
    for (Object v : videos) {
      List<Object> h = withField(Js.arr(Js.get(v, "history")), "views");
      if (h.size() < 2) continue;
      Object last = h.get(h.size() - 1);
      if (now - time(last) > 7 * DAY) continue;
      double since = Math.max(now - windowDays * DAY, time(h.get(0)));
      Object base = Metrics.interpolateAt(h, "views", since);
      double gain = num(last, "views") - (base != null ? Js.toNumber(base) : num(h.get(0), "views"));
      if (!(gain > 0)) continue;
      double rounded = Js.round(gain);
      total += rounded;
      gains.add(Js.obj("video", v, "gain", Js.number(rounded), "since", Js.number(since)));
    }
    List<Object> list = new ArrayList<>();
    for (Object g : gains) if (now - ms(Js.get(Js.get(g, "video"), "published")) >= minAgeDays * DAY) list.add(g);
    list.sort((a, b) -> sign(num(b, "gain") - num(a, "gain")));
    list = head(list, opt(opts, "limit", 5));
    for (Object g : list) Js.map(g).put("share", Js.number(total != 0 ? num(g, "gain") / total : 0));
    return Js.obj("list", list, "total", Js.number(total));
  }

  /**
   * Views of a video when it was `age` old, from the readings taken around that age.
   * null when no reading is close enough (the app was closed, or tracking started later).
   */
  public static Object viewsAtAge(Object video, double age) {
    double published = ms(Js.get(video, "published"));
    if (Double.isNaN(published)) return null;
    double target = published + age;
    double tolerance = Math.max(age * 0.25, 20 * 60000);
    Object before = null;
    Object after = null;
    double tb = 0;
    double ta = 0;
    for (Object p : withField(Js.arr(Js.get(video, "history")), "views")) {
      double t = time(p);
      if (t <= target) {
        before = p;
        tb = t;
      }
      if (after == null && t >= target) {
        after = p;
        ta = t;
      }
    }
    if (before != null && after != null && ta - tb <= 2 * tolerance) {
      double span = ta - tb;
      double vb = num(before, "views");
      return Js.number(Js.round(span != 0 ? vb + ((num(after, "views") - vb) * (target - tb)) / span : vb));
    }
    boolean okBefore = before != null && Math.abs(tb - target) <= tolerance;
    boolean okAfter = after != null && Math.abs(ta - target) <= tolerance;
    Object best = okBefore && okAfter ? (Math.abs(ta - target) < Math.abs(tb - target) ? after : before) : okBefore ? before : okAfter ? after : null;
    return best == null ? null : Js.get(best, "views");
  }

  public static final List<Long> SPEED_AGES = Collections.unmodifiableList(Arrays.asList(Metrics.HOUR, Metrics.DAY));
  /** A ratio needs at least this many other videos observed at the same age. */
  public static final int SPEED_MIN_OTHERS = 2;

  /** For each video, views at 1 h and 24 h compared with the median of the others at that age. */
  public static List<Object> speedAtAge(List<Object> videos) {
    int ages = SPEED_AGES.size();
    List<Object[]> rows = new ArrayList<>();
    for (Object v : videos) {
      Object[] at = new Object[ages];
      for (int i = 0; i < ages; i++) at[i] = viewsAtAge(v, SPEED_AGES.get(i));
      rows.add(at);
    }
    List<Object> out = new ArrayList<>();
    for (int r = 0; r < rows.size(); r++) {
      Object[] at = rows.get(r);
      boolean any = false;
      for (Object v : at) if (v != null) any = true;
      if (!any) continue;
      List<Object> cells = new ArrayList<>();
      for (int i = 0; i < ages; i++) {
        List<Object> others = new ArrayList<>();
        for (int x = 0; x < rows.size(); x++) if (x != r && rows.get(x)[i] != null) others.add(rows.get(x)[i]);
        Object usual = others.size() >= SPEED_MIN_OTHERS ? Metrics.median(others) : null;
        cells.add(Js.obj("views", at[i], "ratio", at[i] != null && Js.truthy(usual) ? Js.number(Js.toNumber(at[i]) / Js.toNumber(usual)) : null));
      }
      out.add(Js.obj("video", videos.get(r), "ages", cells));
    }
    return out;
  }

  /**
   * Publishing pauses, and followers gained in weeks with a new video vs without
   * (7-day blocks counted back from the latest reading).
   * @param opts {now}
   */
  public static Map<String, Object> publishingRhythm(List<Object> snaps, List<Object> videos, Map<String, Object> opts) {
    double now = opt(opts, "now", Js.now());
    TreeSet<Double> set = new TreeSet<>();
    for (Object v : videos) {
      double t = ms(Js.get(v, "published"));
      if (!Double.isNaN(t)) set.add(t);
    }
    List<Double> dates = new ArrayList<>(set);
    double longest = Double.NaN;
    for (int i = 1; i < dates.size(); i++) {
      double gap = dates.get(i) - dates.get(i - 1);
      if (Double.isNaN(longest) || gap > longest) longest = gap;
    }
    List<Object> followers = withField(snaps, "followers");
    List<Double> with = new ArrayList<>();
    List<Double> without = new ArrayList<>();
    if (!followers.isEmpty() && !dates.isEmpty()) {
      // Before the oldest known video, a week "without" cannot be told from an unknown one.
      double first = Math.max(time(followers.get(0)), dates.get(0));
      for (double end = time(followers.get(followers.size() - 1)); end - 7 * DAY >= first; end -= 7 * DAY) {
        Object gain = gainBetween(followers, "followers", end - 7 * DAY, end);
        if (gain == null) continue;
        boolean published = false;
        for (double d : dates) if (d > end - 7 * DAY && d <= end) published = true;
        (published ? with : without).add(Js.toNumber(gain));
      }
    }
    return Js.obj(
        "longestPauseDays", Double.isNaN(longest) ? null : Js.number(Js.round(longest / DAY)),
        "currentPauseDays", dates.isEmpty() ? null : Js.number(Math.floor((now - dates.get(dates.size() - 1)) / DAY)),
        "withVideo", Js.obj("weeks", (long) with.size(), "gain", average(with)),
        "without", Js.obj("weeks", (long) without.size(), "gain", average(without)));
  }

  private static Object average(List<Double> list) {
    if (list.isEmpty()) return null;
    double sum = 0;
    for (double x : list) sum += x;
    return Js.number(Js.round(sum / list.size()));
  }

  /**
   * Followers gained in the 48 h after each publication (videos published close together share it).
   * @param opts {limit = 5}
   */
  public static List<Object> followersPerVideo(List<Object> snaps, List<Object> videos, Map<String, Object> opts) {
    double span = 2 * DAY;
    double last = snaps.isEmpty() ? 0 : time(snaps.get(snaps.size() - 1));
    List<Object> out = new ArrayList<>();
    for (Object v : videos) {
      double t = ms(Js.get(v, "published"));
      if (Double.isNaN(t) || last < t + span) continue;
      Object gain = gainBetween(snaps, "followers", t, t + span);
      if (gain == null) continue;
      boolean shared = false;
      for (Object x : videos) if (x != v && Math.abs(ms(Js.get(x, "published")) - t) < span) shared = true;
      out.add(Js.obj("video", v, "gain", gain, "shared", shared));
    }
    out.sort((a, b) -> sign(num(b, "gain") - num(a, "gain")));
    return head(out, opt(opts, "limit", 5));
  }
}
