package fr.statsprivees.app.engine;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * JavaScript's rules where the engine depends on them (Date.parse, toISOString, Number(), Math.round,
 * ===, String()), so that the Java port gives the same results as src/ on the PC.
 * Pure Java 8 without java.time (Android 7 has none): it also runs on the PC tests.
 */
public final class Js {
  private Js() {}

  /** JS undefined, where it must differ from null (a member left out of JSON). */
  public static final Object UNDEFINED = new Object() {
    @Override
    public String toString() {
      return "undefined";
    }
  };

  /** Number.MAX_SAFE_INTEGER */
  public static final long MAX_SAFE = 9007199254740991L;
  /** Largest time a JS Date can hold, in ms from 1970 (either side). */
  public static final double MAX_TIME = 8.64e15;

  // ---------- numbers ----------

  /** A double as the engine stores numbers: Long when it is a safe integer (and not -0), else Double. */
  public static Number number(double d) {
    if (d == Math.rint(d) && Math.abs(d) <= MAX_SAFE && !(d == 0 && 1 / d < 0)) return (long) d;
    return d;
  }

  public static boolean isNumber(Object v) {
    return v instanceof Number;
  }

  /** v as a double; only for values already known to be numbers. */
  public static double d(Object v) {
    return ((Number) v).doubleValue();
  }

  /** Number.isFinite(v): a number, not NaN or infinite. */
  public static boolean isFinite(Object v) {
    return v instanceof Number && !Double.isNaN(d(v)) && !Double.isInfinite(d(v));
  }

  /** Number.isInteger(v) */
  public static boolean isInteger(Object v) {
    return isFinite(v) && d(v) == Math.rint(d(v));
  }

  /** Math.round: halves go up (-2.5 gives -2), unlike Java's for some values. */
  public static double round(double x) {
    if (Double.isNaN(x) || Double.isInfinite(x)) return x;
    double r = Math.floor(x);
    if (x - r >= 0.5) r += 1;
    if (r == 0 && (x < 0 || (x == 0 && 1 / x < 0))) return -0.0;
    return r;
  }

  /** Number(v), the JS conversion. */
  @SuppressWarnings("unchecked")
  public static double toNumber(Object v) {
    if (v == null) return 0;
    if (v == UNDEFINED) return Double.NaN;
    if (v instanceof Number) return d(v);
    if (v instanceof Boolean) return ((Boolean) v) ? 1 : 0;
    if (v instanceof String) return stringToNumber((String) v);
    if (v instanceof List) {
      List<Object> l = (List<Object>) v;
      if (l.isEmpty()) return 0;
      if (l.size() == 1) return stringToNumber(string(l.get(0)));
      return Double.NaN;
    }
    return Double.NaN; // plain objects
  }

  private static final Pattern DECIMAL = Pattern.compile("[+-]?(?:[0-9]+\\.?[0-9]*(?:[eE][+-]?[0-9]+)?|\\.[0-9]+(?:[eE][+-]?[0-9]+)?)");

  static double stringToNumber(String s) {
    String t = trim(s);
    if (t.isEmpty()) return 0;
    if (t.equals("Infinity") || t.equals("+Infinity")) return Double.POSITIVE_INFINITY;
    if (t.equals("-Infinity")) return Double.NEGATIVE_INFINITY;
    if (t.length() > 2 && t.charAt(0) == '0') {
      char x = t.charAt(1);
      int radix = x == 'x' || x == 'X' ? 16 : x == 'o' || x == 'O' ? 8 : x == 'b' || x == 'B' ? 2 : 0;
      if (radix > 0) {
        double n = 0;
        for (int i = 2; i < t.length(); i++) {
          int digit = Character.digit(t.charAt(i), radix);
          if (digit < 0) return Double.NaN;
          n = n * radix + digit;
        }
        return n;
      }
    }
    if (!DECIMAL.matcher(t).matches()) return Double.NaN;
    return Double.parseDouble(t);
  }

  /** String.prototype.trim: JS white space and line ends. */
  public static String trim(String s) {
    int a = 0;
    int b = s.length();
    while (a < b && isJsSpace(s.charAt(a))) a++;
    while (b > a && isJsSpace(s.charAt(b - 1))) b--;
    return s.substring(a, b);
  }

  private static boolean isJsSpace(char c) {
    return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == 0x0B || c == '\f' || c == 0xA0 || c == 0xFEFF || c == 0x2028 || c == 0x2029
        || Character.getType(c) == Character.SPACE_SEPARATOR;
  }

  // ---------- comparisons and conversions ----------

  /** a === b for the engine's values (numbers compare by value, objects by identity). */
  public static boolean same(Object a, Object b) {
    if (a instanceof Number && b instanceof Number) return d(a) == d(b);
    if (a == null || b == null) return a == b;
    if (a instanceof String || a instanceof Boolean) return a.equals(b);
    return a == b;
  }

  /** Boolean(v) */
  public static boolean truthy(Object v) {
    if (v == null || v == UNDEFINED) return false;
    if (v instanceof Boolean) return (Boolean) v;
    if (v instanceof Number) {
      double x = d(v);
      return x != 0 && !Double.isNaN(x);
    }
    if (v instanceof String) return !((String) v).isEmpty();
    return true;
  }

  /** String(v) */
  public static String string(Object v) {
    if (v == null) return "null";
    if (v instanceof String) return (String) v;
    if (v instanceof Number) return Json.numberText((Number) v, false);
    if (v instanceof Boolean) return v.toString();
    if (v instanceof List) {
      StringBuilder b = new StringBuilder();
      List<?> l = (List<?>) v;
      for (int i = 0; i < l.size(); i++) {
        if (i > 0) b.append(',');
        Object x = l.get(i);
        if (x != null && x != UNDEFINED) b.append(string(x));
      }
      return b.toString();
    }
    if (v instanceof Map) return "[object Object]";
    return String.valueOf(v);
  }

  /** s.slice(0, max), counted in UTF-16 units like JS. */
  public static String slice(String s, int max) {
    return s.length() <= max ? s : s.substring(0, max);
  }

  // ---------- dates ----------

  private static final Pattern ISO = Pattern.compile(
      "([+-][0-9]{6}|[0-9]{4})(?:-([0-9][0-9])(?:-([0-9][0-9]))?)?(?:[Tt ]([0-9][0-9]):([0-9][0-9])(?::([0-9][0-9])(?:[.,]([0-9]+))?)?)?\\s*(Z|z|[+-][0-9][0-9]:?[0-9][0-9])?");

  /**
   * Date.parse for the ISO forms the engine writes and reads (others give NaN). A date alone is UTC,
   * a date and time without offset is local time, as in JS.
   */
  public static double parseDate(Object v) {
    if (!(v instanceof String)) {
      if (v instanceof Number) return timeClip(d(v)); // new Date(number)
      return Double.NaN;
    }
    Matcher m = ISO.matcher(trim((String) v));
    if (!m.matches()) return Double.NaN;
    String ys = m.group(1);
    if (ys.equals("-000000")) return Double.NaN;
    long year = Long.parseLong(ys.startsWith("+") ? ys.substring(1) : ys);
    int month = m.group(2) == null ? 1 : Integer.parseInt(m.group(2));
    int day = m.group(3) == null ? 1 : Integer.parseInt(m.group(3));
    boolean hasTime = m.group(4) != null;
    int hour = hasTime ? Integer.parseInt(m.group(4)) : 0;
    int min = hasTime ? Integer.parseInt(m.group(5)) : 0;
    int sec = m.group(6) == null ? 0 : Integer.parseInt(m.group(6));
    int ms = 0;
    if (m.group(7) != null) {
      String f = (m.group(7) + "00").substring(0, 3);
      ms = Integer.parseInt(f);
    }
    if (month < 1 || month > 12 || day < 1 || day > 31 || min > 59 || sec > 59) return Double.NaN;
    if (hour > 24 || (hour == 24 && (min != 0 || sec != 0 || ms != 0))) return Double.NaN;
    // V8 lets a day run past the month's end ("2024-02-30" is 1 March): daysFromCivil does the same
    double local = (double) daysFromCivil(year, month, day) * 86400000.0 + hour * 3600000.0 + min * 60000.0 + sec * 1000.0 + ms;
    String zone = m.group(8);
    double t;
    if (zone == null) {
      if (!hasTime) t = local; // date alone: UTC
      else t = local - localOffset(local);
    } else if (zone.equalsIgnoreCase("Z")) t = local;
    else {
      String z = zone.replace(":", "");
      int sign = z.charAt(0) == '-' ? -1 : 1;
      int oh = Integer.parseInt(z.substring(1, 3));
      int om = z.length() >= 5 ? Integer.parseInt(z.substring(3, 5)) : 0;
      if (oh > 23 || om > 59) return Double.NaN;
      t = local - sign * (oh * 3600000.0 + om * 60000.0);
    }
    return timeClip(t);
  }

  private static double timeClip(double t) {
    if (Double.isNaN(t) || Math.abs(t) > MAX_TIME) return Double.NaN;
    return t == 0 ? 0 : Math.floor(t) == t ? t : (t < 0 ? Math.ceil(t) : Math.floor(t));
  }

  /** Offset of the device's time zone at a local wall time given as if it were UTC. */
  private static double localOffset(double localAsUtc) {
    TimeZone tz = TimeZone.getDefault();
    double guess = localAsUtc - tz.getOffset((long) localAsUtc);
    return tz.getOffset((long) guess);
  }

  /** new Date(ms).toISOString() */
  public static String iso(double ms) {
    long t = (long) ms;
    long days = Math.floorDiv(t, 86400000L);
    long rest = Math.floorMod(t, 86400000L);
    long[] ymd = civilFromDays(days);
    long y = ymd[0];
    StringBuilder b = new StringBuilder(24);
    if (y < 0 || y > 9999) {
      b.append(y < 0 ? '-' : '+');
      pad(b, Math.abs(y), 6);
    } else pad(b, y, 4);
    b.append('-');
    pad(b, ymd[1], 2);
    b.append('-');
    pad(b, ymd[2], 2);
    b.append('T');
    pad(b, rest / 3600000L, 2);
    b.append(':');
    pad(b, rest / 60000L % 60, 2);
    b.append(':');
    pad(b, rest / 1000L % 60, 2);
    b.append('.');
    pad(b, rest % 1000L, 3);
    b.append('Z');
    return b.toString();
  }

  private static void pad(StringBuilder b, long n, int width) {
    String s = Long.toString(n);
    for (int i = s.length(); i < width; i++) b.append('0');
    b.append(s);
  }

  /** typeof v === 'string' && !isNaN(Date.parse(v)) ? new Date(v).toISOString() : null */
  public static String isoOrNull(Object v) {
    if (!(v instanceof String)) return null;
    double t = parseDate(v);
    return Double.isNaN(t) ? null : iso(t);
  }

  /** Date.now(); tests can set a fixed clock. */
  public static volatile Clock clock = System::currentTimeMillis;

  public interface Clock {
    long now();
  }

  public static long now() {
    return clock.now();
  }

  public static String nowIso() {
    return iso(now());
  }

  private static int daysInMonth(long year, int month) {
    switch (month) {
      case 2:
        boolean leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
        return leap ? 29 : 28;
      case 4:
      case 6:
      case 9:
      case 11:
        return 30;
      default:
        return 31;
    }
  }

  /** Days from 1970-01-01 (proleptic Gregorian calendar, like JS). */
  static long daysFromCivil(long y, int m, int d) {
    y -= m <= 2 ? 1 : 0;
    long era = Math.floorDiv(y, 400L);
    long yoe = y - era * 400;
    long doy = (153L * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
    long doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    return era * 146097 + doe - 719468;
  }

  static long[] civilFromDays(long z) {
    z += 719468;
    long era = Math.floorDiv(z, 146097L);
    long doe = z - era * 146097;
    long yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    long y = yoe + era * 400;
    long doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    long mp = (5 * doy + 2) / 153;
    long d = doy - (153 * mp + 2) / 5 + 1;
    long m = mp + (mp < 10 ? 3 : -9);
    return new long[] {y + (m <= 2 ? 1 : 0), m, d};
  }

  // ---------- small builders ----------

  /** An object literal: Js.obj("a", 1, "b", 2). Keys keep this order, like in JS. */
  public static Map<String, Object> obj(Object... kv) {
    Map<String, Object> m = new LinkedHashMap<>();
    for (int i = 0; i + 1 < kv.length; i += 2) m.put((String) kv[i], kv[i + 1]);
    return m;
  }

  public static List<Object> list(Object... items) {
    List<Object> l = new ArrayList<>(items.length);
    for (Object x : items) l.add(x);
    return l;
  }

  @SuppressWarnings("unchecked")
  public static Map<String, Object> map(Object v) {
    return v instanceof Map ? (Map<String, Object>) v : null;
  }

  @SuppressWarnings("unchecked")
  public static List<Object> arr(Object v) {
    return v instanceof List ? (List<Object>) v : null;
  }

  /** o?.[k] (null when o is not an object). */
  public static Object get(Object o, String k) {
    Map<String, Object> m = map(o);
    if (m == null) return UNDEFINED;
    return m.containsKey(k) ? m.get(k) : UNDEFINED;
  }

  /** structuredClone for JSON-like values. */
  @SuppressWarnings("unchecked")
  public static Object clone(Object v) {
    if (v instanceof Map) {
      Map<String, Object> out = new LinkedHashMap<>();
      for (Map.Entry<String, Object> e : ((Map<String, Object>) v).entrySet()) out.put(e.getKey(), clone(e.getValue()));
      return out;
    }
    if (v instanceof List) {
      List<Object> src = (List<Object>) v;
      List<Object> out = new ArrayList<>(src.size());
      for (Object x : src) out.add(clone(x));
      return out;
    }
    return v;
  }
}
