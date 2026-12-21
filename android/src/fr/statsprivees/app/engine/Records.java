package fr.statsprivees.app.engine;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

/**
 * Port of public/lib/records.js: personal records of one account (best day, best 7 days, most seen
 * and fastest video). Same dynamic values as Metrics.
 */
public final class Records {
  private Records() {}

  private static final double DAY = Metrics.DAY;

  private static boolean nn(Object v) {
    return v != null && v != Js.UNDEFINED;
  }

  /** dayKey of the calendar day before `t`, in local time. */
  private static String dayBefore(Object t) {
    double ms = Js.parseDate(t);
    if (Double.isNaN(ms)) return "NaN-NaN-NaN";
    long u = (long) ms;
    long days = Math.floorDiv(u + TimeZone.getDefault().getOffset(u), 86400000L) - 1;
    long[] d = Js.civilFromDays(days);
    return d[0] + "-" + (d[1] < 10 ? "0" : "") + d[1] + "-" + (d[2] < 10 ? "0" : "") + d[2];
  }

  /** Followers gained each day that directly follows a day with a reading: [{day, t, gain}]. */
  public static List<Object> dayGains(List<Object> snaps) {
    List<Object> series = Metrics.dailySeries(snaps, "followers");
    List<Object> out = new ArrayList<>();
    for (int i = 1; i < series.size(); i++) {
      Object prev = series.get(i - 1);
      Object cur = series.get(i);
      if (!Js.get(prev, "day").equals(dayBefore(Js.get(cur, "t")))) continue;
      double gain = Js.toNumber(Js.get(cur, "value")) - Js.toNumber(Js.get(prev, "value"));
      out.add(Js.obj("day", Js.get(cur, "day"), "t", Js.get(cur, "t"), "gain", Js.number(gain)));
    }
    return out;
  }

  /** Followers gained over the 7 days ending at each day's last reading: [{day, t, gain}]. */
  public static List<Object> weekGains(List<Object> snaps) {
    // Metrics.interpolateAt for every day, with each date of the history parsed only once: this runs
    // after each reading, over the whole history.
    List<Object> pts = new ArrayList<>();
    for (Object s : snaps) if (nn(Js.get(s, "followers"))) pts.add(s);
    double[] t = new double[pts.size()];
    for (int i = 0; i < t.length; i++) t[i] = parse(Js.get(pts.get(i), "t"));
    List<Object> out = new ArrayList<>();
    for (Object p : Metrics.dailySeries(snaps, "followers")) {
      Object before = interpolate(pts, t, parse(Js.get(p, "t")) - 7 * DAY);
      if (before == null) continue;
      double gain = Js.round(Js.toNumber(Js.get(p, "value")) - Js.toNumber(before));
      out.add(Js.obj("day", Js.get(p, "day"), "t", Js.get(p, "t"), "gain", Js.number(gain)));
    }
    return out;
  }

  private static double parse(Object t) {
    return t instanceof String ? Js.parseDate(t) : Double.NaN;
  }

  /** Same rules as Metrics.interpolateAt. */
  private static Object interpolate(List<Object> pts, double[] times, double t) {
    int n = times.length;
    if (n == 0 || t < times[0]) return null;
    Object last = Js.get(pts.get(n - 1), "followers");
    if (t >= times[n - 1]) return t - times[n - 1] <= 7 * DAY ? last : null;
    for (int i = 0; i < n - 1; i++) {
      double a = times[i];
      double b = times[i + 1];
      if (t >= a && t < b) {
        double x = Js.toNumber(Js.get(pts.get(i), "followers"));
        double y = Js.toNumber(Js.get(pts.get(i + 1), "followers"));
        return Js.number(x + ((y - x) * (t - a)) / (b - a));
      }
    }
    return null;
  }

  /** The entry with the biggest gain (the first of equals), or null. */
  public static Map<String, Object> bestGain(List<Object> list) {
    Object best = null;
    for (Object x : list) if (best == null || gain(x) > gain(best)) best = x;
    return Js.map(best);
  }

  static double gain(Object x) {
    return Js.toNumber(Js.get(x, "gain"));
  }

  /** {day, week, video, fastest}: each null until there is something to show. */
  public static Map<String, Object> accountRecords(List<Object> snaps, List<Object> videos) {
    Object[] seen = {null, null};
    Object[] fast = {null, null};
    for (Object v : videos) {
      keepBest(seen, v, Js.get(Js.get(v, "stats"), "views"));
      keepBest(fast, v, Growth.viewsAtAge(v, DAY));
    }
    return Js.obj(
        "day", positive(bestGain(dayGains(snaps))),
        "week", positive(bestGain(weekGains(snaps))),
        "video", seen[0] == null ? null : Js.obj("video", seen[0], "views", seen[1]),
        "fastest", fast[0] == null ? null : Js.obj("video", fast[0], "views", fast[1]));
  }

  private static void keepBest(Object[] best, Object video, Object views) {
    if (!nn(views) || (best[0] != null && !(Js.toNumber(views) > Js.toNumber(best[1])))) return;
    best[0] = video;
    best[1] = views;
  }

  private static Object positive(Map<String, Object> r) {
    return r != null && gain(r) > 0 ? r : null;
  }
}
