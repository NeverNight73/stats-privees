package fr.statsprivees.app.engine;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

/**
 * Port of src/alerts.js: milestone crossed, video taking off, unusual follower drop, records, evening
 * recap, ideas, Twitch live, weekly goal. Pure functions: they read their arguments and nothing else.
 */
public final class Alerts {
  private Alerts() {}

  private static final double HOUR = Metrics.HOUR;
  private static final double DAY = Metrics.DAY;

  public static final List<Double> MILESTONES = Collections.unmodifiableList(Arrays.asList(
      100.0, 250.0, 500.0, 1e3, 2.5e3, 5e3, 1e4, 2.5e4, 5e4, 1e5, 2.5e5, 5e5, 1e6, 2.5e6, 5e6, 1e7, 2.5e7, 5e7, 1e8, 2.5e8, 5e8, 1e9));
  public static final List<String> ALERT_TYPES = Collections.unmodifiableList(Arrays.asList("milestone", "viral", "drop", "record"));
  /** Smallest gain worth calling a record (below that it is noise). */
  private static final double RECORD_MIN_GAIN = 5;

  // ---------- small JS helpers ----------

  private static boolean nn(Object v) {
    return v != null && v != Js.UNDEFINED;
  }

  private static double ms(Object t) {
    return t instanceof String ? Js.parseDate(t) : Double.NaN;
  }

  private static double num(Object o, String k) {
    return Js.toNumber(Js.get(o, k));
  }

  /** a || b || c */
  private static Object firstTruthy(Object... values) {
    for (Object v : values) if (Js.truthy(v)) return v;
    return values[values.length - 1];
  }

  private static String nameOf(Object account) {
    return Js.string(firstTruthy(Js.get(account, "name"), Js.get(account, "handle"), Js.get(account, "id")));
  }

  // ---------- French texts and local time (Intl and Date getters) ----------

  /** n.toLocaleString('fr-FR', {maximumFractionDigits}): the shortest decimal text, halves away from zero. */
  static String frNumber(double n, int maxDecimals) {
    if (Double.isNaN(n)) return "NaN";
    if (Double.isInfinite(n)) return n < 0 ? "-∞" : "∞";
    BigDecimal v = new BigDecimal(Js.string(Js.number(Math.abs(n)))).setScale(maxDecimals, RoundingMode.HALF_UP);
    String plain = v.toPlainString();
    int dot = plain.indexOf('.');
    String whole = dot < 0 ? plain : plain.substring(0, dot);
    String frac = dot < 0 ? "" : plain.substring(dot + 1);
    int end = frac.length();
    while (end > 0 && frac.charAt(end - 1) == '0') end--;
    StringBuilder b = new StringBuilder();
    if (n < 0 || (n == 0 && 1 / n < 0)) b.append('-');
    for (int i = 0; i < whole.length(); i++) {
      if (i > 0 && (whole.length() - i) % 3 == 0) b.append('\u202f');
      b.append(whole.charAt(i));
    }
    if (end > 0) b.append(',').append(frac, 0, end);
    return b.toString();
  }

  /** new Intl.NumberFormat('fr-FR').format(n) */
  static String frNumber(double n) {
    return frNumber(n, 3);
  }

  private static String fmt(double n) {
    return frNumber(Js.round(n));
  }

  /** Local wall time of `t`, in ms as if it were UTC. */
  private static long wall(double t) {
    long u = (long) t;
    return u + TimeZone.getDefault().getOffset(u);
  }

  private static final String[] MONTHS = {
    "janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"
  };

  /** new Date(t).toLocaleDateString('fr-FR', {day: 'numeric', month: 'long'}) */
  static String frDayMonth(Object t) {
    double x = Js.parseDate(t);
    if (Double.isNaN(x)) return "Invalid Date";
    long[] d = Js.civilFromDays(Math.floorDiv(wall(x), 86400000L));
    return d[2] + " " + MONTHS[(int) d[1] - 1];
  }

  /** new Date(t).toLocaleDateString('fr-FR') */
  static String frDate(Object t) {
    double x = Js.parseDate(t);
    if (Double.isNaN(x)) return "Invalid Date";
    long[] d = Js.civilFromDays(Math.floorDiv(wall(x), 86400000L));
    return (d[2] < 10 ? "0" : "") + d[2] + "/" + (d[1] < 10 ? "0" : "") + d[1] + "/" + d[0];
  }

  private static int hourOf(double now) {
    return (int) (Math.floorMod(wall(now), 86400000L) / 3600000L);
  }

  /** Midnight (local) `back` days before the day of `now`, in ms, with the offset rules of V8. */
  private static double midnight(double now, long back) {
    long w = (Math.floorDiv(wall(now), 86400000L) - back) * 86400000L;
    TimeZone tz = TimeZone.getDefault();
    int before = tz.getOffset(w - 86400000L);
    int after = tz.getOffset(w + 86400000L);
    if (tz.getOffset(w - before) != before && tz.getOffset(w - after) == after) return w - after;
    return w - before;
  }

  // ---------- alerts of one reading ----------

  /** Highest milestone m with prev < m <= next (null when none was crossed upward). */
  public static Number crossedMilestone(Object prev, Object next) {
    if (!nn(prev) || !nn(next)) return null;
    double p = Js.toNumber(prev);
    double n = Js.toNumber(next);
    if (n <= p) return null;
    Number hit = null;
    for (double m : MILESTONES) if (p < m && m <= n) hit = Js.number(m);
    return hit;
  }

  /** Views per hour of a video over its recent history. See Metrics. */
  public static Map<String, Object> recentViewRate(Object video, double now) {
    return Metrics.recentViewRate(video, now);
  }

  /**
   * Alerts produced by the reading just stored.
   * @param prevFollowers followers before this reading, or null
   * @param snaps snapshots including the new one
   * @param enabled {milestone, viral, drop, record}
   */
  public static List<Object> detectAlerts(Object account, Object prevFollowers, List<Object> snaps, List<Object> videos, Object enabled, double now) {
    List<Object> out = new ArrayList<>();
    String name = nameOf(account);
    Object accountId = Js.get(account, "id");
    String id = Js.string(accountId);
    String day = Metrics.dayKey(Js.number(now));
    Map<String, Object> last = Metrics.lastWith(snaps, "followers");
    Object followers = last == null ? null : last.get("followers");
    boolean approx = Js.truthy(Js.get(last, "followersApprox"));

    if (Js.truthy(Js.get(enabled, "milestone"))) {
      Number m = crossedMilestone(prevFollowers, followers);
      if (m != null) {
        String site = "telegram".equals(Js.get(account, "platform")) ? "Telegram" : "YouTube";
        out.add(Js.obj(
            "key", "milestone:" + id + ":" + Js.string(m),
            "type", "milestone",
            "accountId", accountId,
            "title", name + " a passé " + fmt(Js.d(m)) + " abonnés",
            "body", fmt(Js.toNumber(followers)) + " abonnés" + (approx ? " (chiffre arrondi par " + site + ")" : "") + "."));
      }
    }

    if (Js.truthy(Js.get(enabled, "drop")) && followers != null && !approx) {
      Map<String, Object> base = Metrics.valueAt(snaps, "followers", now - DAY);
      if (base != null && num(base, "followers") > 0) {
        double lost = num(base, "followers") - Js.toNumber(followers);
        double share = lost / num(base, "followers");
        // Big accounts: 1 000 lost; small ones: at least 2 % and 10 people (ignores normal noise).
        if (lost >= 1000 || (share >= 0.02 && lost >= 10)) {
          out.add(Js.obj(
              "key", "drop:" + id + ":" + day,
              "type", "drop",
              "accountId", accountId,
              "title", name + " perd des abonnés",
              "body", "−" + fmt(lost) + " abonnés en 24 h (−" + frNumber(share * 100, 1) + " %)."));
        }
      }
    }

    if (Js.truthy(Js.get(enabled, "record"))) recordAlerts(out, accountId, name, snaps, videos, followers, approx, now);

    if (Js.truthy(Js.get(enabled, "viral"))) {
      List<Object> current = Js.arr(Metrics.splitVideos(account, videos).get("current"));
      // Typical pace: median lifetime views per hour of this account's videos older than a day.
      List<Object> paces = new ArrayList<>();
      for (Object v : current) {
        Object views = Js.get(Js.get(v, "stats"), "views");
        double age = now - ms(Js.get(v, "published"));
        if (nn(views) && Js.truthy(Js.get(v, "published")) && age >= DAY) paces.add(Js.number(Js.toNumber(views) / (age / HOUR)));
      }
      Object median = Metrics.median(paces);
      boolean known = Js.truthy(median);
      double typical = known ? Js.d(median) : 0;
      for (Object v : current) {
        Map<String, Object> r = Metrics.recentViewRate(v, now);
        if (r == null || num(r, "gain") < 200) continue;
        double perHour = num(r, "perHour");
        double hours = num(r, "hours");
        if (!(known ? perHour >= 3 * typical : perHour >= 1000)) continue;
        Object vid = Js.get(v, "id");
        out.add(Js.obj(
            "key", "viral:" + id + ":" + Js.string(vid) + ":" + day,
            "type", "viral",
            "accountId", accountId,
            "videoId", vid,
            "title", "Une vidéo de " + name + " décolle",
            "body", "« " + shortTitle(v) + " » : +" + fmt(num(r, "gain")) + " vues en "
                + (hours < 1.5 ? "environ 1 h" : Js.string(Js.number(Js.round(hours))) + " h")
                + (known ? ", " + Js.string(Js.number(Js.round(perHour / typical))) + " fois son rythme habituel" : "") + "."));
      }
    }
    return out;
  }

  private static String shortTitle(Object v) {
    return Js.slice(Js.string(firstTruthy(Js.get(v, "title"), "Sans titre")), 80);
  }

  /** Best day, best week and fastest first 24 h beaten. Rounded follower counts are left out. */
  private static void recordAlerts(List<Object> out, Object accountId, String name, List<Object> snaps, List<Object> videos, Object followers, boolean approx, double now) {
    String id = Js.string(accountId);
    if (followers != null && !approx) {
      String today = Metrics.dayKey(Js.number(now));
      Object current = null;
      List<Object> past = new ArrayList<>();
      for (Object d : Records.dayGains(snaps)) {
        String day = Js.string(Js.get(d, "day"));
        if (current == null && day.equals(today)) current = d;
        if (day.compareTo(today) < 0) past.add(d);
      }
      if (current != null && past.size() >= 7 && Records.gain(current) >= RECORD_MIN_GAIN && Records.gain(current) > Records.gain(Records.bestGain(past))) {
        out.add(record("record:day:" + id + ":" + today, accountId, "Record pour " + name + " : meilleure journée", "+" + fmt(Records.gain(current)) + " abonnés aujourd’hui."));
      }
      Object before = Metrics.interpolateAt(snaps, "followers", now - 7 * DAY);
      double week = before == null ? 0 : Js.round(Js.toNumber(followers) - Js.toNumber(before));
      if (week >= RECORD_MIN_GAIN) { // asked first: the weeks of the whole history are the slow part
        List<Object> weeks = new ArrayList<>();
        for (Object w : Records.weekGains(snaps)) if (ms(Js.get(w, "t")) <= now - 7 * DAY) weeks.add(w);
        if (weeks.size() >= 14 && week > Records.gain(Records.bestGain(weeks))) {
          out.add(record("record:week:" + id + ":" + Js.string(Js.number(Math.floor(now / (7 * DAY)))), accountId, "Record pour " + name + " : meilleure semaine", "+" + fmt(week) + " abonnés en 7 jours."));
        }
      }
    }
    Object[] atDay = null; // views at 24 h of every video, worked out once
    for (int i = 0; i < videos.size(); i++) {
      Object v = videos.get(i);
      double age = Js.truthy(Js.get(v, "published")) ? now - ms(Js.get(v, "published")) : Double.NaN;
      if (!(age >= DAY && age <= 3 * DAY)) continue;
      if (atDay == null) {
        atDay = new Object[videos.size()];
        for (int k = 0; k < atDay.length; k++) atDay[k] = Growth.viewsAtAge(videos.get(k), DAY);
      }
      Object vid = Js.get(v, "id");
      int others = 0;
      double best = Double.NEGATIVE_INFINITY;
      for (int k = 0; k < atDay.length; k++) {
        if (atDay[k] == null || Js.same(Js.get(videos.get(k), "id"), vid)) continue;
        others++;
        best = Math.max(best, Js.toNumber(atDay[k]));
      }
      if (atDay[i] != null && others >= 3 && Js.toNumber(atDay[i]) > best) {
        Map<String, Object> a = record("record:video:" + id + ":" + Js.string(vid), accountId, "Record pour " + name + " : démarrage le plus rapide",
            "« " + shortTitle(v) + " » : " + fmt(Js.toNumber(atDay[i])) + " vues en 24 h.");
        a.put("videoId", vid);
        out.add(a);
      }
    }
  }

  private static Map<String, Object> record(String key, Object accountId, String title, String body) {
    return Js.obj("key", key, "type", "record", "accountId", accountId, "title", title, "body", body);
  }

  // ---------- alerts of the clock ----------

  private static String signedFmt(double n) {
    return (n > 0 ? "+" : n < 0 ? "−" : "±") + fmt(Math.abs(n));
  }

  /** Gain of today's readings, or null. */
  private static Object gainOf(List<Object> snaps, String field, double midnight) {
    Map<String, Object> last = Metrics.lastWith(snaps, field);
    if (last == null || ms(last.get("t")) < midnight) return null;
    Map<String, Object> base = Metrics.valueAt(snaps, field, midnight);
    return base == null ? null : Js.number(num(last, field) - num(base, field));
  }

  /**
   * The evening summary: what today's readings added. Null before `hour`, when the recap is off
   * (hour 0) or when nothing was read today.
   * @param items [{account, snaps}]
   */
  public static Map<String, Object> dailyRecap(List<Object> items, double now, Object hour) {
    if (!Js.truthy(hour) || hourOf(now) < Js.toNumber(hour)) return null;
    double midnight = midnight(now, 0);
    double followers = 0;
    double views = 0;
    boolean anyViews = false;
    boolean anyApprox = false;
    List<String> names = new ArrayList<>();
    List<String> parts = new ArrayList<>();
    for (Object item : items) {
      List<Object> snaps = Js.arr(Js.get(item, "snaps"));
      Object f = gainOf(snaps, "followers", midnight);
      if (f == null) continue;
      Object v = gainOf(snaps, "views", midnight);
      boolean approx = Js.truthy(Js.get(Metrics.lastWith(snaps, "followers"), "followersApprox"));
      String name = nameOf(Js.get(item, "account"));
      followers += Js.d(f);
      if (v != null) {
        views += Js.d(v);
        anyViews = true;
      }
      anyApprox |= approx;
      names.add(name);
      parts.add(name + " " + (approx ? "≈ " : "") + signedFmt(Js.d(f)));
    }
    if (names.isEmpty()) return null;
    return Js.obj(
        "key", "recap:" + Metrics.dayKey(Js.number(now)),
        "type", "recap",
        "accountId", null,
        "title", "Ta journée : " + (anyApprox ? "≈ " : "") + signedFmt(followers) + " abonnés",
        "body", (anyViews ? signedFmt(views) + " vues · " : "") + (names.size() > 1 ? join(parts, ", ") : names.get(0)));
  }

  private static String join(List<String> parts, String sep) {
    StringBuilder b = new StringBuilder();
    for (int i = 0; i < parts.size(); i++) b.append(i > 0 ? sep : "").append(parts.get(i));
    return b.toString();
  }

  /** Ideas planned for today, from 9 in the morning. */
  public static List<Object> ideaReminders(List<Object> ideas, double now) {
    List<Object> out = new ArrayList<>();
    if (hourOf(now) < 9) return out;
    String today = Metrics.dayKey(Js.number(now));
    for (Object i : ideas) {
      if (Js.truthy(Js.get(i, "done")) || !today.equals(Js.get(i, "date"))) continue;
      out.add(Js.obj("key", "idea:" + Js.string(Js.get(i, "id")) + ":" + today, "type", "idea", "accountId", null, "title", "Vidéo prévue aujourd’hui", "body", Js.get(i, "text")));
    }
    return out;
  }

  /**
   * A Twitch channel just went live: `prev` must be a known offline state, so that the first
   * reading of an account (or two readings of the same stream) say nothing.
   */
  public static Map<String, Object> liveAlert(Object account, Object prev, Object live) {
    if (!Boolean.FALSE.equals(Js.get(prev, "online")) || !Js.truthy(Js.get(live, "online"))) return null;
    List<String> about = new ArrayList<>();
    for (String k : new String[] {"title", "category"}) if (Js.truthy(Js.get(live, k))) about.add(Js.string(Js.get(live, k)));
    return Js.obj(
        "key", "live:" + Js.string(Js.get(account, "id")) + ":" + Js.string(Js.get(live, "since")),
        "type", "live",
        "accountId", Js.get(account, "id"),
        "title", nameOf(account) + " est en direct",
        "body", about.isEmpty() ? "Le direct vient de commencer." : join(about, " · "));
  }

  /**
   * Weekly publishing goal (account.postGoal.perWeek): from Thursday 9 a.m., when fewer videos
   * were published than the elapsed share of the week asks for. Silent when it cannot be sure:
   * no video (Twitch), a publication date missing, or videos not read for a day.
   */
  public static Map<String, Object> goalReminder(Object account, List<Object> videos, double now) {
    Object perWeek = Js.get(Js.get(account, "postGoal"), "perWeek");
    if (!(Js.toNumber(perWeek) > 0)) return null;
    long weekday = Math.floorMod(Math.floorDiv(wall(now), 86400000L) + 3, 7L); // Monday = 0
    if (weekday < 3 || (weekday == 3 && hourOf(now) < 9)) return null;
    if (!(now - ms(Js.get(account, "lastVideoRefresh")) <= DAY)) return null;
    List<Object> current = Js.arr(Metrics.splitVideos(account, videos).get("current"));
    if (current.isEmpty()) return null;
    for (Object v : current) if (!Js.truthy(Js.get(v, "published"))) return null;
    double monday = midnight(now, weekday);
    // archived videos count too: one published this week may have left the recent list
    long count = 0;
    for (Object v : videos) if (ms(Js.get(v, "published")) >= monday) count++;
    if (count >= Js.toNumber(perWeek) * Math.min(1, (now - monday) / (7 * DAY))) return null;
    return Js.obj(
        "key", "goalweek:" + Js.string(Js.get(account, "id")) + ":" + Metrics.dayKey(Js.number(monday)),
        "type", "goal",
        "accountId", Js.get(account, "id"),
        "title", "Objectif de publication : " + nameOf(account) + " est en retard",
        "body", count + " vidéo(s) publiée(s) cette semaine, objectif : " + Js.string(perWeek) + ".");
  }
}
