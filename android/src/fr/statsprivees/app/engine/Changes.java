package fr.statsprivees.app.engine;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Port of public/lib/changes.js. Title and thumbnail changes of a video: what counts as a change, and
 * what the views did around it. Pure computations, shared by the store and the dashboard.
 * Works on the same dynamic values as the JS (Map / List / String / Long / Double / Boolean / null).
 */
public final class Changes {
  private Changes() {}

  public static final int MAX_CHANGES = 20;
  private static final long HOUR = 3600000L;
  private static final long DAY = 24 * HOUR;
  /** Views/day is measured over up to this long before a change, and this long after it. */
  public static final long BEFORE_MS = 2 * DAY;
  public static final long AFTER_MS = 7 * DAY;
  /** Shorter than this, a views/day figure means nothing. */
  public static final long MIN_SPAN_MS = 6 * HOUR;

  /** Stand-ins the readers use when a page gave no title. */
  private static final Set<String> PLACEHOLDERS = new HashSet<>(Arrays.asList("(sans description)", "Sans titre"));
  /** JS \s: white space and line ends, Unicode ones included. */
  private static final Pattern SPACES =
      Pattern.compile("[\\t\\n\\u000B\\f\\r \\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+");

  // ---------- small JS helpers shared with Store ----------

  static boolean nullish(Object v) {
    return v == null || v == Js.UNDEFINED;
  }

  /** Date.parse(v): a non-string is turned into its String() first, like JS. */
  static double date(Object v) {
    if (v instanceof String) return Js.parseDate(v);
    if (v == Js.UNDEFINED) return Double.NaN;
    return Js.parseDate(Js.string(v));
  }

  /** Sign of a comparator result; NaN counts as 0, like Array.prototype.sort. */
  static int sign(double d) {
    return d < 0 ? -1 : d > 0 ? 1 : 0;
  }

  /**
   * Array.prototype.sort, stable and never throwing on an inconsistent comparator (an invalid date gives
   * NaN = 0). Below 64 items this is exactly V8's TimSort (one run, then binary insertion), so even an
   * inconsistent comparator gives V8's order; above, a stable merge sort (same result when consistent).
   */
  static void sort(List<Object> list, Comparator<Object> cmp) {
    int n = list.size();
    if (n < 2) return;
    Object[] a = list.toArray();
    if (n < 64) {
      int run = 2;
      boolean descending = cmp.compare(a[1], a[0]) < 0;
      for (int i = 2; i < n; i++) {
        int order = cmp.compare(a[i], a[i - 1]);
        if (descending ? order >= 0 : order < 0) break;
        run++;
      }
      if (descending) {
        for (int i = 0, j = run - 1; i < j; i++, j--) {
          Object x = a[i];
          a[i] = a[j];
          a[j] = x;
        }
      }
      for (int start = run; start < n; start++) {
        Object pivot = a[start];
        int left = 0;
        int right = start;
        while (left < right) {
          int mid = left + ((right - left) >> 1);
          if (cmp.compare(pivot, a[mid]) < 0) right = mid;
          else left = mid + 1;
        }
        System.arraycopy(a, left, a, left + 1, start - left);
        a[left] = pivot;
      }
    } else mergeSort(a, new Object[n], 0, n, cmp);
    for (int i = 0; i < n; i++) list.set(i, a[i]);
  }

  private static void mergeSort(Object[] a, Object[] tmp, int lo, int hi, Comparator<Object> c) {
    if (hi - lo < 2) return;
    int mid = (lo + hi) >>> 1;
    mergeSort(a, tmp, lo, mid, c);
    mergeSort(a, tmp, mid, hi, c);
    if (c.compare(a[mid - 1], a[mid]) <= 0) return;
    System.arraycopy(a, lo, tmp, lo, hi - lo);
    int i = lo;
    int j = mid;
    int k = lo;
    while (i < mid && j < hi) a[k++] = c.compare(tmp[j], tmp[i]) < 0 ? tmp[j++] : tmp[i++];
    while (i < mid) a[k++] = tmp[i++];
    while (j < hi) a[k++] = tmp[j++];
  }

  static List<Object> listOr(Object v) {
    List<Object> l = Js.arr(v);
    return l != null ? l : new ArrayList<>();
  }

  static boolean isJsSpace(char c) {
    return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == 0x0B || c == '\f' || c == 0xA0 || c == 0xFEFF || c == 0x2028 || c == 0x2029
        || Character.getType(c) == Character.SPACE_SEPARATOR;
  }

  static String trimEnd(String s) {
    int b = s.length();
    while (b > 0 && isJsSpace(s.charAt(b - 1))) b--;
    return s.substring(0, b);
  }

  // ---------- titles ----------

  private static String clean(Object s) {
    String t = Js.string(nullish(s) ? "" : s);
    t = Normalizer.normalize(t, Normalizer.Form.NFC);
    return Js.trim(SPACES.matcher(t).replaceAll(" "));
  }

  /** /[\p{L}\p{N}]/u on one UTF-16 unit (a lone surrogate matches nothing). */
  private static boolean letterOrNumber(char c) {
    switch (Character.getType(c)) {
      case Character.UPPERCASE_LETTER:
      case Character.LOWERCASE_LETTER:
      case Character.TITLECASE_LETTER:
      case Character.MODIFIER_LETTER:
      case Character.OTHER_LETTER:
      case Character.DECIMAL_DIGIT_NUMBER:
      case Character.LETTER_NUMBER:
      case Character.OTHER_NUMBER:
        return true;
      default:
        return false;
    }
  }

  /** Is `shortT` a cut copy of `longT`? (ellipsis, or a cut in the middle of a word) */
  private static boolean isCut(String shortT, String longT) {
    String stem = shortT;
    if (stem.endsWith("\u2026")) stem = stem.substring(0, stem.length() - 1);
    else if (stem.endsWith("...")) stem = stem.substring(0, stem.length() - 3);
    stem = trimEnd(stem);
    if (stem.isEmpty() || !longT.startsWith(stem) || longT.length() <= stem.length()) return false;
    if (!stem.equals(shortT)) return true;
    return letterOrNumber(stem.charAt(stem.length() - 1)) && letterOrNumber(longT.charAt(stem.length()));
  }

  /**
   * Compare the stored title with the one just read.
   * @return { title, changed }: title = the one to keep.
   */
  public static Map<String, Object> compareTitles(Object previous, Object next) {
    String a = clean(previous);
    String b = clean(next);
    if (b.isEmpty() || PLACEHOLDERS.contains(b)) return Js.obj("title", !a.isEmpty() ? previous : Js.string(nullish(next) ? "" : next), "changed", false);
    if (a.isEmpty() || PLACEHOLDERS.contains(a) || a.equals(b)) return Js.obj("title", next, "changed", false);
    if (isCut(b, a)) return Js.obj("title", previous, "changed", false); // badly read this time
    if (isCut(a, b)) return Js.obj("title", next, "changed", false); // badly read last time
    return Js.obj("title", next, "changed", true);
  }

  // ---------- views around a change ----------

  /** Views per day between two readings {t, views}, or null when too close or unknown. */
  public static Object viewRate(Object from, Object to) {
    Object fv = Js.get(from, "views");
    Object tv = Js.get(to, "views");
    if (nullish(fv) || nullish(tv)) return null;
    double span = date(Js.get(to, "t")) - date(Js.get(from, "t"));
    if (!(span >= MIN_SPAN_MS)) return null;
    return Js.number(Math.max(0, Js.toNumber(tv) - Js.toNumber(fv)) / (span / DAY));
  }

  /** Views/day over the readings of the 2 days before `t`. Kept with the change: history gets trimmed. */
  public static Object rateBefore(Object history, Object t) {
    double end = date(t);
    List<Object> points = new ArrayList<>();
    for (Object p : listOr(history)) {
      double pt = date(Js.get(p, "t"));
      if (!nullish(Js.get(p, "views")) && pt < end && pt >= end - BEFORE_MS) points.add(p);
    }
    if (points.isEmpty()) return viewRate(Js.UNDEFINED, Js.UNDEFINED);
    return viewRate(points.get(0), points.get(points.size() - 1));
  }

  /**
   * Each change of a video with the views/day before and after it, newest first.
   * "After" runs from the change to 7 days later, or to the next change if it comes first.
   * @return [{t, kind, from, to, before, after, ratio}]
   */
  public static List<Object> changeEffects(Object video) {
    final List<Object> changes = new ArrayList<>(listOr(Js.get(video, "changes")));
    sort(changes, (x, y) -> sign(date(Js.get(x, "t")) - date(Js.get(y, "t"))));
    List<Object> history = new ArrayList<>();
    for (Object p : listOr(Js.get(video, "history"))) if (!nullish(Js.get(p, "views"))) history.add(p);
    List<Object> out = new ArrayList<>();
    for (Object c : changes) {
      double start = date(Js.get(c, "t"));
      // title and thumbnail changed in the same reading share one "after" period
      Object next = null;
      for (Object x : changes) {
        if (date(Js.get(x, "t")) > start) {
          next = x;
          break;
        }
      }
      double nextMs = next != null ? date(Js.get(next, "t")) : Double.POSITIVE_INFINITY;
      double limit = Math.min(start + AFTER_MS, nextMs);
      List<Object> later = new ArrayList<>();
      for (Object p : history) {
        double pt = date(Js.get(p, "t"));
        if (pt > start && pt <= nextMs) later.add(p);
      }
      Object end = Js.UNDEFINED;
      for (Object p : later) if (date(Js.get(p, "t")) <= limit) end = p;
      // the next change keeps its own view count: exact even once the history is trimmed
      if (next != null && nextMs == limit && !nullish(Js.get(next, "views"))) end = next;
      // readings of that week no longer kept: average since the change
      if (nullish(end)) end = later.isEmpty() ? Js.UNDEFINED : later.get(later.size() - 1);
      Object after = viewRate(Js.obj("t", Js.get(c, "t"), "views", Js.get(c, "views")), end);
      Object before = Js.get(c, "before");
      if (nullish(before)) before = null;
      Object ratio = Js.truthy(before) && after != null ? Js.number(Js.d(after) / Js.toNumber(before)) : null;
      out.add(Js.obj("t", Js.get(c, "t"), "kind", Js.get(c, "kind"), "from", Js.get(c, "from"), "to", Js.get(c, "to"), "before", before, "after", after,
          "ratio", ratio));
    }
    Collections.reverse(out);
    return out;
  }
}
