package fr.statsprivees.app.engine;

import java.io.ByteArrayOutputStream;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * src/util.js (JSON inside HTML, entities, toInt) and src/numbers.js (parseCount), plus the JavaScript
 * built-ins the readers rely on (URL, encodeURIComponent, white space).
 *
 * Regular expressions, here and in the readers: Android runs them with ICU, where \d, \w, \s and \b are
 * Unicode and "ignore case" folds non-ASCII letters. So: explicit ASCII classes, WS for \s, \z for $, and
 * asciiLower() instead of /i (same length, so positions stay valid).
 */
public final class Util {
  private Util() {}

  /** Inside a character class: what \s means in JavaScript. */
  static final String WS = "\\t\\n\\x0B\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff";
  /** \b after a word character. */
  static final String END_WORD = "(?![A-Za-z0-9_])";

  /** An error of JavaScript itself (TypeError, RangeError, URIError), with V8's message where it can be shown. */
  public static final class JsError extends RuntimeException {
    public final String name;

    public JsError(String name, String message) {
      super(message);
      this.name = name;
    }
  }

  // ---------- src/util.js ----------

  public static void sleep(long ms) {
    if (ms <= 0) return;
    try {
      Thread.sleep(ms);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
    }
  }

  /**
   * Return the balanced JSON object that starts at `start` (which must point at "{").
   * String-aware, so braces inside strings do not break the count.
   */
  public static String sliceBalancedJson(String text, int start) {
    if (start < 0 || start >= text.length() || text.charAt(start) != '{') return null;
    int depth = 0;
    boolean inString = false;
    boolean escaped = false;
    for (int i = start; i < text.length(); i++) {
      char c = text.charAt(i);
      if (inString) {
        if (escaped) escaped = false;
        else if (c == '\\') escaped = true;
        else if (c == '"') inString = false;
        continue;
      }
      if (c == '"') inString = true;
      else if (c == '{') depth++;
      else if (c == '}') {
        depth--;
        if (depth == 0) return text.substring(start, i + 1);
      }
    }
    return null;
  }

  /** Find the first marker in `text` and parse the JSON object that follows it. */
  public static Object extractJsonAfter(String text, String... markers) {
    for (String marker : markers) {
      int idx = text.indexOf(marker);
      if (idx == -1) continue;
      int start = text.indexOf('{', idx + marker.length());
      if (start == -1) continue;
      String raw = sliceBalancedJson(text, start);
      if (raw == null) continue;
      try {
        return Json.parse(raw);
      } catch (Json.ParseException e) {
        // try next marker
      }
    }
    return null;
  }

  /** Parse the JSON content of <script id="..."> tags. */
  public static Object extractScriptJson(String html, String id) {
    Matcher m = Pattern.compile("<script[^>]*(?<![A-Za-z0-9_])id=\"" + id + "\"[^>]*>").matcher(html);
    if (!m.find()) return null;
    int end = html.indexOf("</script>", m.end());
    if (end == -1) return null;
    try {
      return Json.parse(html.substring(m.end(), end));
    } catch (Json.ParseException e) {
      return null;
    }
  }

  /** Depth-first search for the first value stored under `key` anywhere in `root`; Js.UNDEFINED when none. */
  public static Object findKey(Object root, String key) {
    ArrayList<Object> stack = new ArrayList<>();
    stack.add(root);
    while (!stack.isEmpty()) {
      Object node = stack.remove(stack.size() - 1);
      Map<String, Object> m = Js.map(node);
      if (m != null && m.containsKey(key)) return m.get(key);
      List<Object> values = m != null ? values(m) : Js.arr(node);
      if (values == null) continue;
      for (int i = values.size() - 1; i >= 0; i--) {
        Object v = values.get(i);
        if (v instanceof Map || v instanceof List) stack.add(v);
      }
    }
    return Js.UNDEFINED;
  }

  /** Object.values: JS lists the keys that are whole numbers first, in ascending order. */
  static List<Object> values(Map<String, Object> m) {
    TreeMap<Long, Object> indexed = null;
    List<Object> named = new ArrayList<>(m.size());
    for (Map.Entry<String, Object> e : m.entrySet()) {
      long i = arrayIndex(e.getKey());
      if (i < 0) named.add(e.getValue());
      else {
        if (indexed == null) indexed = new TreeMap<>();
        indexed.put(i, e.getValue());
      }
    }
    if (indexed == null) return named;
    List<Object> all = new ArrayList<>(indexed.values());
    all.addAll(named);
    return all;
  }

  private static long arrayIndex(String k) {
    int n = k.length();
    if (n == 0 || n > 10 || (n > 1 && k.charAt(0) == '0')) return -1;
    long v = 0;
    for (int i = 0; i < n; i++) {
      char c = k.charAt(i);
      if (c < '0' || c > '9') return -1;
      v = v * 10 + (c - '0');
    }
    return v < 4294967295L ? v : -1;
  }

  private static final Pattern ENTITY = Pattern.compile("&(#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);");

  public static String decodeEntities(Object str) {
    String s = text(str);
    if (s.indexOf('&') < 0) return s;
    Matcher m = ENTITY.matcher(s);
    StringBuilder b = new StringBuilder(s.length());
    int from = 0;
    while (m.find()) {
      b.append(s, from, m.start());
      from = m.end();
      String code = m.group(1);
      if (code.charAt(0) == '#') {
        boolean hex = code.charAt(1) == 'x' || code.charAt(1) == 'X';
        double n = new BigInteger(code.substring(hex ? 2 : 1), hex ? 16 : 10).doubleValue();
        if (Double.isInfinite(n)) b.append(m.group());
        else if (n > 0x10FFFF) throw new JsError("RangeError", "Invalid code point " + Js.string(Js.number(n)));
        else b.appendCodePoint((int) n);
      } else {
        String c = named(asciiLower(code));
        b.append(c == null ? m.group() : c);
      }
    }
    return b.append(s, from, s.length()).toString();
  }

  private static String named(String code) {
    switch (code) {
      case "amp": return "&";
      case "lt": return "<";
      case "gt": return ">";
      case "quot": return "\"";
      case "apos": return "'";
      case "nbsp": return "\u00a0";
      default: return null;
    }
  }

  /** Convert a string/number to an integer, or null when missing/invalid. */
  public static Number toInt(Object v) {
    if (nullish(v) || "".equals(v)) return null;
    if (v instanceof Number) return Js.isFinite(v) ? Js.number(Js.round(Js.d(v))) : null;
    String s = Js.string(v);
    StringBuilder cleaned = new StringBuilder();
    boolean digit = false;
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      if (c >= '0' && c <= '9') digit = true;
      else if (c != '.' && c != '-') continue;
      cleaned.append(c);
    }
    if (!digit) return null;
    double n = Js.toNumber(cleaned.toString());
    return Js.isFinite(n) ? Js.number(Js.round(n)) : null;
  }

  // ---------- src/numbers.js: count strings YouTube shows ("528M subscribers", "1,016 videos") ----------

  private static final Pattern COUNT = Pattern.compile("([0-9][0-9,\\u00a0\\u202f]*(?:\\.[0-9]+)?)[" + WS + "]?([kmb](?![a-z]))?");
  private static final Pattern NO = Pattern.compile("no[" + WS + "]");

  /** { value, approx } or null; approx is true when the source was abbreviated (K/M/B) and so rounded. */
  public static Map<String, Object> parseCount(Object input) {
    if (nullish(input)) return null;
    if (input instanceof Number) return Js.isFinite(input) ? countOf(Js.d(input), false) : null;
    String s = asciiLower(Js.trim(Js.string(input)));
    if (s.isEmpty()) return null;
    if (NO.matcher(s).lookingAt()) return countOf(0, false);
    Matcher m = COUNT.matcher(s);
    if (!m.find()) return null;
    double n = Js.toNumber(m.group(1).replace(",", "").replace("\u00a0", "").replace("\u202f", ""));
    if (!Js.isFinite(n)) return null;
    if (m.group(2) == null) return countOf(n, false);
    return countOf(n * multiplier(m.group(2).charAt(0)), true);
  }

  static double multiplier(char lower) {
    return lower == 'k' ? 1e3 : lower == 'm' ? 1e6 : lower == 'b' ? 1e9 : 1;
  }

  static Map<String, Object> countOf(double value, boolean approx) {
    return Js.obj("value", Js.number(Js.round(value)), "approx", approx);
  }

  // ---------- JavaScript values ----------

  static boolean nullish(Object v) {
    return v == null || v == Js.UNDEFINED;
  }

  /** a ?? b ?? c: the first one that is neither null nor undefined, else the last one. */
  static Object or(Object... values) {
    for (Object v : values) if (!nullish(v)) return v;
    return values[values.length - 1];
  }

  /** a || b || c */
  static Object any(Object... values) {
    for (Object v : values) if (Js.truthy(v)) return v;
    return values[values.length - 1];
  }

  /** String(v ?? '') */
  static String text(Object v) {
    return nullish(v) ? "" : Js.string(v);
  }

  /** o.k without "?.": an error when o is null or undefined, as in JS. */
  static Object prop(Object o, String k) {
    if (nullish(o)) throw new JsError("TypeError", "Cannot read properties of " + Js.string(o) + " (reading '" + k + "')");
    return Js.get(o, k);
  }

  /** v used through a String method: an error for any other type, as in JS. */
  static String str(Object v, String method) {
    if (v instanceof String) return (String) v;
    if (nullish(v)) throw new JsError("TypeError", "Cannot read properties of " + Js.string(v) + " (reading '" + method + "')");
    throw new JsError("TypeError", "value." + method + " is not a function");
  }

  /** new Date(ms).toISOString(): an error on an impossible date. */
  static String isoDate(double ms) {
    if (Double.isNaN(ms) || Math.abs(ms) > Js.MAX_TIME) throw new JsError("RangeError", "Invalid time value");
    return Js.iso(ms);
  }

  /** An option of an { a = 1 } parameter: the default when absent. */
  static Object opt(Map<String, Object> opts, String k, Object byDefault) {
    Object v = Js.get(opts, k);
    return v == Js.UNDEFINED ? byDefault : v;
  }

  /** err.status === status */
  static boolean hasStatus(RuntimeException e, int status) {
    if (e instanceof Net.FetchError) {
      Integer s = ((Net.FetchError) e).status;
      return s != null && s == status;
    }
    if (e instanceof Errors.UserError) return ((Errors.UserError) e).status == status;
    return e instanceof Errors.ScrapeError && ((Errors.ScrapeError) e).status == status;
  }

  /** String.prototype.toLowerCase */
  static String lower(String s) {
    return s.toLowerCase(Locale.ROOT);
  }

  /** Lower case for A-Z only: matching on it is what /i does in JS for ASCII patterns. */
  static String asciiLower(String s) {
    int n = s.length();
    for (int i = 0; i < n; i++) {
      char c = s.charAt(i);
      if (c >= 'A' && c <= 'Z') {
        char[] a = s.toCharArray();
        for (; i < n; i++) if (a[i] >= 'A' && a[i] <= 'Z') a[i] += 32;
        return new String(a);
      }
    }
    return s;
  }

  static boolean isSpace(int c) {
    return (c >= 9 && c <= 13) || c == ' ' || c == 0xA0 || c == 0x1680 || (c >= 0x2000 && c <= 0x200A) || c == 0x2028 || c == 0x2029
        || c == 0x202F || c == 0x205F || c == 0x3000 || c == 0xFEFF;
  }

  /** Whole-string test (/^...$/). */
  static boolean is(Pattern p, String s) {
    return p.matcher(s).matches();
  }

  /** s.match(p)?.[1], null when nothing matches. */
  static String group1(Pattern p, String s) {
    Matcher m = p.matcher(s);
    return m.find() ? m.group(1) : null;
  }

  /** s.replace(/^@/, '') */
  static String noAt(String s) {
    return s.startsWith("@") ? s.substring(1) : s;
  }

  /** s.split(c).filter(Boolean) */
  static List<String> parts(String s, char c) {
    List<String> out = new ArrayList<>();
    int from = 0;
    for (int i = 0; i <= s.length(); i++) {
      if (i < s.length() && s.charAt(i) != c) continue;
      if (i > from) out.add(s.substring(from, i));
      from = i + 1;
    }
    return out;
  }

  /** parts[i], null when there is none. */
  static String at(List<String> parts, int i) {
    return i < parts.size() ? parts.get(i) : null;
  }

  // ---------- URL encoding ----------

  private static final String UNRESERVED = "-_.!~*'()";

  static String encodeURIComponent(Object v) {
    String s = Js.string(v);
    StringBuilder b = new StringBuilder(s.length() + 16);
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || UNRESERVED.indexOf(c) >= 0) {
        b.append(c);
        continue;
      }
      int cp = s.codePointAt(i);
      if (cp >= 0xD800 && cp <= 0xDFFF) throw new JsError("URIError", "URI malformed");
      if (cp > 0xFFFF) i++;
      percent(b, cp);
    }
    return b.toString();
  }

  private static void percent(StringBuilder b, int cp) {
    for (byte x : new String(Character.toChars(cp)).getBytes(StandardCharsets.UTF_8)) {
      b.append('%').append("0123456789ABCDEF".charAt((x >> 4) & 15)).append("0123456789ABCDEF".charAt(x & 15));
    }
  }

  static String decodeURIComponent(String s) {
    if (s.indexOf('%') < 0) return s;
    StringBuilder b = new StringBuilder(s.length());
    for (int i = 0; i < s.length(); i++) {
      if (s.charAt(i) != '%') {
        b.append(s.charAt(i));
        continue;
      }
      int first = hexByte(s, i);
      if (first < 0) throw new JsError("URIError", "URI malformed");
      i += 2;
      if (first < 0x80) {
        b.append((char) first);
        continue;
      }
      int more = first >= 0xC2 && first <= 0xDF ? 1 : first >= 0xE0 && first <= 0xEF ? 2 : first >= 0xF0 && first <= 0xF4 ? 3 : 0;
      int cp = more == 1 ? first & 0x1F : more == 2 ? first & 0x0F : first & 0x07;
      for (int k = 0; k < more; k++) {
        int x = hexByte(s, i + 1);
        if (x < 0 || (x & 0xC0) != 0x80) throw new JsError("URIError", "URI malformed");
        cp = cp << 6 | (x & 0x3F);
        i += 3;
      }
      boolean bad = more == 0 || (more == 2 && cp < 0x800) || (more == 3 && cp < 0x10000) || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF);
      if (bad) throw new JsError("URIError", "URI malformed");
      b.appendCodePoint(cp);
    }
    return b.toString();
  }

  /** The byte written "%XX" at i, or -1. */
  private static int hexByte(String s, int i) {
    if (i + 2 >= s.length() || s.charAt(i) != '%') return -1;
    int a = hex(s.charAt(i + 1));
    int b = hex(s.charAt(i + 2));
    return a < 0 || b < 0 ? -1 : a * 16 + b;
  }

  private static int hex(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
  }

  // ---------- new URL() ----------

  /** /^https?:\/\//i */
  static boolean hasHttp(String s) {
    String l = asciiLower(s.substring(0, Math.min(8, s.length())));
    return l.startsWith("http://") || l.startsWith("https://");
  }

  /** new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`), null when JS would throw. */
  static Url link(String s) {
    return Url.parse(hasHttp(s) ? s : "https://" + s);
  }

  /**
   * new URL(text) for http and https addresses (the only ones the app opens), by the rules browsers and Node
   * share (WHATWG). java.net.URI/URL are stricter or looser in places, and would not refuse the same links.
   */
  static final class Url {
    String protocol;
    String username = "";
    String password = "";
    String hostname;
    /** "" when it is the default one. */
    String port = "";
    String pathname;
    /** Without "?" and "#"; null when absent. */
    String query;
    String fragment;

    private Url() {}

    /** null when JS would throw, and for any other scheme. */
    static Url parse(String input) {
      int a = 0;
      int z = input.length();
      while (a < z && input.charAt(a) <= ' ') a++;
      while (z > a && input.charAt(z - 1) <= ' ') z--;
      StringBuilder clean = new StringBuilder(z - a);
      for (int i = a; i < z; i++) {
        int c = input.codePointAt(i);
        if (c > 0xFFFF) i++;
        else if (c >= 0xD800 && c <= 0xDFFF) c = 0xFFFD; // lone surrogate
        if (c != '\t' && c != '\n' && c != '\r') clean.appendCodePoint(c);
      }
      String s = clean.toString();
      Url u = new Url();
      String low = asciiLower(s.substring(0, Math.min(6, s.length())));
      if (low.startsWith("https:")) u.protocol = "https:";
      else if (low.startsWith("http:")) u.protocol = "http:";
      else return null;
      int i = u.protocol.length();
      while (i < s.length() && (s.charAt(i) == '/' || s.charAt(i) == '\\')) i++;

      int end = i;
      while (end < s.length() && "/\\?#".indexOf(s.charAt(end)) < 0) end++;
      String authority = s.substring(i, end);
      int hash = s.indexOf('#', end);
      if (hash >= 0) u.fragment = encode(s.substring(hash + 1), " \"<>`");
      String rest = s.substring(end, hash >= 0 ? hash : s.length());
      int q = rest.indexOf('?');
      if (q >= 0) u.query = encode(rest.substring(q + 1), " \"#<>'");
      u.pathname = path(q >= 0 ? rest.substring(0, q) : rest);

      int at = authority.lastIndexOf('@');
      if (at >= 0) {
        String info = authority.substring(0, at);
        int colon = info.indexOf(':');
        u.username = encode(colon < 0 ? info : info.substring(0, colon), USERINFO);
        if (colon >= 0) u.password = encode(info.substring(colon + 1), USERINFO);
        authority = authority.substring(at + 1);
      }
      int colon = -1;
      boolean inside = false; // brackets of an IPv6 address
      for (int k = 0; k < authority.length() && colon < 0; k++) {
        char c = authority.charAt(k);
        if (c == '[') inside = true;
        else if (c == ']') inside = false;
        else if (c == ':' && !inside) colon = k;
      }
      if (colon >= 0) {
        int port = 0;
        for (int k = colon + 1; k < authority.length(); k++) {
          char c = authority.charAt(k);
          if (c < '0' || c > '9') return null;
          port = port * 10 + (c - '0');
          if (port > 65535) return null;
        }
        boolean none = colon == authority.length() - 1 || port == (u.protocol.equals("https:") ? 443 : 80);
        u.port = none ? "" : String.valueOf(port);
        authority = authority.substring(0, colon);
      }
      u.hostname = host(authority);
      return u.hostname == null ? null : u;
    }

    String href() {
      StringBuilder b = new StringBuilder(protocol).append("//");
      if (!username.isEmpty() || !password.isEmpty()) {
        b.append(username);
        if (!password.isEmpty()) b.append(':').append(password);
        b.append('@');
      }
      b.append(hostname);
      if (!port.isEmpty()) b.append(':').append(port);
      b.append(pathname);
      if (query != null) b.append('?').append(query);
      if (fragment != null) b.append('#').append(fragment);
      return b.toString();
    }

    /** url.pathname.split('/').filter(Boolean) */
    List<String> parts() {
      return Util.parts(pathname, '/');
    }

    /** url.searchParams.get(name) */
    String param(String name) {
      if (query == null) return null;
      for (String pair : Util.parts(query, '&')) {
        int eq = pair.indexOf('=');
        if (!name.equals(formDecode(eq < 0 ? pair : pair.substring(0, eq)))) continue;
        return eq < 0 ? "" : formDecode(pair.substring(eq + 1));
      }
      return null;
    }

    private static String formDecode(String s) {
      return percentDecode(s.replace('+', ' '));
    }

    private static String percentDecode(String s) {
      if (s.indexOf('%') < 0) return s;
      ByteArrayOutputStream b = new ByteArrayOutputStream();
      byte[] in = s.getBytes(StandardCharsets.UTF_8);
      for (int i = 0; i < in.length; i++) {
        int x = in[i] == '%' && i + 2 < in.length ? hex((char) (in[i + 1] & 255)) : -1;
        int y = x >= 0 ? hex((char) (in[i + 2] & 255)) : -1;
        if (y >= 0) {
          b.write(x * 16 + y);
          i += 2;
        } else b.write(in[i]);
      }
      return new String(b.toByteArray(), StandardCharsets.UTF_8);
    }

    private static final String PATH = " \"#<>?`{}^";
    private static final String USERINFO = PATH + "/:;=@[\\]|";

    private static String encode(String s, String set) {
      StringBuilder b = new StringBuilder(s.length());
      for (int i = 0; i < s.length(); i++) {
        int cp = s.codePointAt(i);
        if (cp > 0xFFFF) i++;
        if (cp < 0x20 || cp > 0x7E || set.indexOf(cp) >= 0) percent(b, cp);
        else b.append((char) cp);
      }
      return b.toString();
    }

    private static String path(String s) {
      List<String> out = new ArrayList<>();
      int from = 1; // after the first slash
      for (int i = 1; i <= s.length(); i++) {
        boolean last = i == s.length();
        if (!last && s.charAt(i) != '/' && s.charAt(i) != '\\') continue;
        String part = encode(s.substring(from, i), PATH);
        String dots = asciiLower(part).replace("%2e", ".");
        if (dots.equals("..")) {
          if (!out.isEmpty()) out.remove(out.size() - 1);
          if (last) out.add("");
        } else if (dots.equals(".")) {
          if (last) out.add("");
        } else out.add(part);
        from = i + 1;
      }
      StringBuilder b = new StringBuilder();
      for (String p : out) b.append('/').append(p);
      return b.length() == 0 ? "/" : b.toString();
    }

    private static String host(String raw) {
      if (raw.startsWith("[")) return raw.endsWith("]") && ipv6(raw.substring(1, raw.length() - 1)) ? asciiLower(raw) : null;
      String s = percentDecode(raw);
      boolean ascii = true;
      for (int i = 0; i < s.length() && ascii; i++) ascii = s.charAt(i) < 0x80;
      s = ascii ? asciiLower(s) : toAscii(s);
      if (s == null || s.isEmpty()) return null;
      for (int i = 0; i < s.length(); i++) {
        char c = s.charAt(i);
        if (c <= ' ' || c >= 0x7F || "#/:<>?@[\\]^|%".indexOf(c) >= 0) return null;
      }
      String[] labels = s.split("\\.", -1);
      int n = labels.length;
      if (labels[n - 1].isEmpty() && n > 1) n--;
      String last = labels[n - 1];
      boolean digits = !last.isEmpty();
      for (int i = 0; i < last.length() && digits; i++) digits = last.charAt(i) >= '0' && last.charAt(i) <= '9';
      return digits || ipv4Number(last) >= 0 ? ipv4(labels, n) : s;
    }

    /** One part of an IPv4 address (decimal, 0x hexadecimal or 0 octal), or -1. */
    private static double ipv4Number(String s) {
      if (s.isEmpty()) return -1;
      int radix = 10;
      if (s.startsWith("0x")) {
        s = s.substring(2);
        radix = 16;
      } else if (s.length() > 1 && s.charAt(0) == '0') {
        s = s.substring(1);
        radix = 8;
      }
      double n = 0;
      for (int i = 0; i < s.length(); i++) {
        int x = hex(s.charAt(i));
        if (x < 0 || x >= radix) return -1;
        n = n * radix + x;
      }
      return n;
    }

    private static String ipv4(String[] labels, int n) {
      if (n > 4) return null;
      double ip = 0;
      for (int i = 0; i < n; i++) {
        double x = ipv4Number(labels[i]);
        if (x < 0 || (i < n - 1 ? x > 255 : x >= Math.pow(256, 5 - n))) return null;
        ip += i < n - 1 ? x * Math.pow(256, 3 - i) : x;
      }
      long v = (long) ip;
      return (v >> 24) + "." + (v >> 16 & 255) + "." + (v >> 8 & 255) + "." + (v & 255);
    }

    /** Is it a valid IPv6 address? Its short form is not computed: the app refuses all of them. */
    private static boolean ipv6(String s) {
      int gap = s.indexOf("::");
      if (gap < 0) return ipv6Words(s, true) == 8;
      if (s.indexOf("::", gap + 1) >= 0) return false;
      int a = gap == 0 ? 0 : ipv6Words(s.substring(0, gap), false);
      int b = gap + 2 == s.length() ? 0 : ipv6Words(s.substring(gap + 2), true);
      return a >= 0 && b >= 0 && a + b <= 7;
    }

    private static int ipv6Words(String s, boolean ipv4AtEnd) {
      String[] words = s.split(":", -1);
      int n = 0;
      for (int i = 0; i < words.length; i++) {
        String w = words[i];
        if (ipv4AtEnd && i == words.length - 1 && w.indexOf('.') >= 0) {
          String[] four = w.split("\\.", -1);
          if (four.length != 4) return -1;
          for (String f : four) {
            if (f.isEmpty() || f.length() > 3 || (f.length() > 1 && f.charAt(0) == '0')) return -1;
            for (int k = 0; k < f.length(); k++) if (f.charAt(k) < '0' || f.charAt(k) > '9') return -1;
            if (Integer.parseInt(f) > 255) return -1;
          }
          return n + 2;
        }
        if (w.isEmpty() || w.length() > 4) return -1;
        for (int k = 0; k < w.length(); k++) if (hex(w.charAt(k)) < 0) return -1;
        n++;
      }
      return n;
    }

    /** Accented server names: "münchen.social" is "xn--mnchen-3ya.social" on the network; null when refused. */
    private static String toAscii(String s) {
      StringBuilder kept = new StringBuilder();
      for (int i = 0; i < s.length(); i++) {
        char c = s.charAt(i);
        // characters the standard ignores: soft hyphen, zero width, variation selectors
        if (c == 0xAD || c == 0x34F || (c >= 0x180B && c <= 0x180F) || c == 0x200B || c == 0x2060 || c == 0x2064 || (c >= 0xFE00 && c <= 0xFE0F) || c == 0xFEFF) continue;
        kept.append(c);
      }
      String n = Normalizer.normalize(kept, Normalizer.Form.NFKC);
      // letter by letter: a final sigma must stay as typed
      StringBuilder low = new StringBuilder();
      for (int i = 0; i < n.length(); ) {
        int cp = n.codePointAt(i);
        i += Character.charCount(cp);
        if (cp == 0x130) low.append("i\u0307");
        else if (cp == 0x3002) low.append('.'); // ideographic full stop
        else low.appendCodePoint(Character.toLowerCase(cp));
      }
      n = Normalizer.normalize(low, Normalizer.Form.NFKC);
      StringBuilder out = new StringBuilder();
      String[] labels = n.split("\\.", -1);
      boolean rightToLeft = false;
      for (int i = 0; i < n.length() && !rightToLeft; i += Character.charCount(n.codePointAt(i))) rightToLeft = has(RTL, n.codePointAt(i));
      for (int k = 0; k < labels.length; k++) {
        if (k > 0) out.append('.');
        String l = labels[k];
        if (rightToLeft && !bidi(l)) return null;
        boolean ascii = true;
        for (int i = 0; i < l.length(); ) {
          int cp = l.codePointAt(i);
          if (cp >= 0x80) {
            ascii = false;
            if (!allowed(cp, i == 0)) return null;
          }
          i += Character.charCount(cp);
        }
        if (!ascii && l.startsWith("xn--")) return null;
        out.append(ascii ? l : "xn--" + punycode(l));
      }
      return out.toString();
    }

    // Unicode directions (Character.getDirectionality) of RFC 5893
    private static final byte L = Character.DIRECTIONALITY_LEFT_TO_RIGHT;
    private static final byte R = Character.DIRECTIONALITY_RIGHT_TO_LEFT;
    private static final byte AL = Character.DIRECTIONALITY_RIGHT_TO_LEFT_ARABIC;
    private static final byte AN = Character.DIRECTIONALITY_ARABIC_NUMBER;
    private static final byte EN = Character.DIRECTIONALITY_EUROPEAN_NUMBER;
    private static final byte NSM = Character.DIRECTIONALITY_NONSPACING_MARK;
    private static final byte[] RTL = {R, AL, AN};
    private static final byte[] NEUTRAL = {Character.DIRECTIONALITY_EUROPEAN_NUMBER_SEPARATOR, Character.DIRECTIONALITY_COMMON_NUMBER_SEPARATOR,
        Character.DIRECTIONALITY_EUROPEAN_NUMBER_TERMINATOR, Character.DIRECTIONALITY_OTHER_NEUTRALS, Character.DIRECTIONALITY_BOUNDARY_NEUTRAL, NSM, EN};

    private static boolean has(byte[] set, int cp) {
      byte d = Character.getDirectionality(cp);
      for (byte x : set) if (x == d) return true;
      return false;
    }

    /** RFC 5893: which left-to-right and right-to-left characters may share one part of a server name. */
    private static boolean bidi(String label) {
      if (label.isEmpty()) return true;
      byte first = Character.getDirectionality(label.codePointAt(0));
      if (first != L && first != R && first != AL) return false;
      byte last = first; // marks at the end do not count
      boolean arabicDigits = false;
      boolean digits = false;
      for (int i = 0; i < label.length(); ) {
        int cp = label.codePointAt(i);
        i += Character.charCount(cp);
        byte d = Character.getDirectionality(cp);
        if (!has(NEUTRAL, cp) && !(first == L ? d == L : d == R || d == AL || d == AN)) return false;
        arabicDigits |= d == AN;
        digits |= d == EN;
        if (d != NSM) last = d;
      }
      if (first == L) return last == L || last == EN;
      return (last == R || last == AL || last == EN || last == AN) && !(arabicDigits && digits);
    }

    private static boolean allowed(int cp, boolean first) {
      switch (Character.getType(cp)) {
        case Character.NON_SPACING_MARK:
        case Character.COMBINING_SPACING_MARK:
        case Character.ENCLOSING_MARK:
          return !first;
        case Character.UNASSIGNED:
        case Character.CONTROL:
        case Character.FORMAT:
        case Character.PRIVATE_USE:
        case Character.SURROGATE:
        case Character.SPACE_SEPARATOR:
        case Character.LINE_SEPARATOR:
        case Character.PARAGRAPH_SEPARATOR:
          return false;
        default:
          return cp != 0xFFFD;
      }
    }

    /** RFC 3492 */
    private static String punycode(String label) {
      int[] cps = new int[label.codePointCount(0, label.length())];
      for (int i = 0, k = 0; i < label.length(); i += Character.charCount(cps[k++])) cps[k] = label.codePointAt(i);
      StringBuilder out = new StringBuilder();
      for (int c : cps) if (c < 0x80) out.append((char) c);
      int basic = out.length();
      int done = basic;
      if (basic > 0) out.append('-');
      int n = 0x80;
      int delta = 0;
      int bias = 72;
      while (done < cps.length) {
        int next = Integer.MAX_VALUE;
        for (int c : cps) if (c >= n && c < next) next = c;
        delta += (next - n) * (done + 1);
        n = next;
        for (int c : cps) {
          if (c < n) delta++;
          if (c != n) continue;
          int q = delta;
          for (int k = 36; ; k += 36) {
            int t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
            if (q < t) break;
            out.append(punyDigit(t + (q - t) % (36 - t)));
            q = (q - t) / (36 - t);
          }
          out.append(punyDigit(q));
          delta = done == basic ? delta / 700 : delta / 2;
          delta += delta / (done + 1);
          int k = 0;
          for (; delta > 455; k += 36) delta /= 35;
          bias = k + 36 * delta / (delta + 38);
          delta = 0;
          done++;
        }
        delta++;
        n++;
      }
      return out.toString();
    }

    private static char punyDigit(int d) {
      return (char) (d < 26 ? 'a' + d : '0' + d - 26);
    }
  }
}
