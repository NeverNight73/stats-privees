package fr.statsprivees.app.engine;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * JSON read and written exactly like JavaScript's JSON.parse / JSON.stringify, so that the Java engine
 * and the JavaScript one give the same files and the same answers to the screens.
 *
 * Values: LinkedHashMap (key order kept, as in JS objects), ArrayList, String, Long (integers up to 2^53),
 * Double (everything else), Boolean, null. Pure Java: no Android class, so it also runs on the PC tests.
 */
public final class Json {
  private Json() {}

  /** Thrown on text that JSON.parse would refuse. */
  public static final class ParseException extends RuntimeException {
    public ParseException(String message) {
      super(message);
    }
  }

  // ---------- parse ----------

  public static Object parse(String text) {
    Parser p = new Parser(text);
    p.space();
    Object v = p.value();
    p.space();
    if (p.i != text.length()) throw new ParseException("Unexpected text at " + p.i);
    return v;
  }

  private static final class Parser {
    final String s;
    int i;

    Parser(String s) {
      this.s = s;
    }

    void space() {
      while (i < s.length()) {
        char c = s.charAt(i);
        if (c == ' ' || c == '\t' || c == '\n' || c == '\r') i++;
        else break;
      }
    }

    ParseException fail() {
      return new ParseException(i < s.length() ? "Unexpected '" + s.charAt(i) + "' at " + i : "Unexpected end");
    }

    Object value() {
      if (i >= s.length()) throw fail();
      char c = s.charAt(i);
      switch (c) {
        case '{':
          return object();
        case '[':
          return array();
        case '"':
          return string();
        case 't':
          return word("true", Boolean.TRUE);
        case 'f':
          return word("false", Boolean.FALSE);
        case 'n':
          return word("null", null);
        default:
          if (c == '-' || (c >= '0' && c <= '9')) return number();
          throw fail();
      }
    }

    Object word(String w, Object v) {
      if (!s.startsWith(w, i)) throw fail();
      i += w.length();
      return v;
    }

    Map<String, Object> object() {
      Map<String, Object> out = new LinkedHashMap<>();
      i++;
      space();
      if (i < s.length() && s.charAt(i) == '}') {
        i++;
        return out;
      }
      while (true) {
        space();
        if (i >= s.length() || s.charAt(i) != '"') throw fail();
        String key = string();
        space();
        if (i >= s.length() || s.charAt(i) != ':') throw fail();
        i++;
        space();
        Object v = value();
        // JS: a repeated key keeps its first place in the order and takes the last value
        out.put(key, v);
        space();
        if (i >= s.length()) throw fail();
        char c = s.charAt(i++);
        if (c == '}') return out;
        if (c != ',') {
          i--;
          throw fail();
        }
      }
    }

    List<Object> array() {
      List<Object> out = new ArrayList<>();
      i++;
      space();
      if (i < s.length() && s.charAt(i) == ']') {
        i++;
        return out;
      }
      while (true) {
        space();
        out.add(value());
        space();
        if (i >= s.length()) throw fail();
        char c = s.charAt(i++);
        if (c == ']') return out;
        if (c != ',') {
          i--;
          throw fail();
        }
      }
    }

    String string() {
      i++; // opening quote
      StringBuilder b = null;
      int start = i;
      while (true) {
        if (i >= s.length()) throw fail();
        char c = s.charAt(i);
        if (c == '"') {
          String out = b == null ? s.substring(start, i) : b.append(s, start, i).toString();
          i++;
          return out;
        }
        if (c < 0x20) throw fail();
        if (c != '\\') {
          i++;
          continue;
        }
        if (b == null) b = new StringBuilder();
        b.append(s, start, i);
        i++;
        if (i >= s.length()) throw fail();
        char e = s.charAt(i++);
        switch (e) {
          case '"': b.append('"'); break;
          case '\\': b.append('\\'); break;
          case '/': b.append('/'); break;
          case 'b': b.append('\b'); break;
          case 'f': b.append('\f'); break;
          case 'n': b.append('\n'); break;
          case 'r': b.append('\r'); break;
          case 't': b.append('\t'); break;
          case 'u':
            if (i + 4 > s.length()) throw fail();
            int code = 0;
            for (int k = 0; k < 4; k++) {
              int d = Character.digit(s.charAt(i + k), 16);
              if (d < 0) throw fail();
              code = code * 16 + d;
            }
            b.append((char) code);
            i += 4;
            break;
          default:
            i--;
            throw fail();
        }
        start = i;
      }
    }

    Object number() {
      int start = i;
      if (s.charAt(i) == '-') i++;
      if (i >= s.length()) throw fail();
      if (s.charAt(i) == '0') i++;
      else if (s.charAt(i) >= '1' && s.charAt(i) <= '9') while (i < s.length() && Character.isDigit(s.charAt(i))) i++;
      else throw fail();
      boolean integral = true;
      if (i < s.length() && s.charAt(i) == '.') {
        integral = false;
        i++;
        if (i >= s.length() || !Character.isDigit(s.charAt(i))) throw fail();
        while (i < s.length() && Character.isDigit(s.charAt(i))) i++;
      }
      if (i < s.length() && (s.charAt(i) == 'e' || s.charAt(i) == 'E')) {
        integral = false;
        i++;
        if (i < s.length() && (s.charAt(i) == '+' || s.charAt(i) == '-')) i++;
        if (i >= s.length() || !Character.isDigit(s.charAt(i))) throw fail();
        while (i < s.length() && Character.isDigit(s.charAt(i))) i++;
      }
      String text = s.substring(start, i);
      if (integral && text.length() <= 17) {
        long n = Long.parseLong(text);
        if (n == 0 && text.startsWith("-")) return -0.0; // JS keeps -0
        if (Math.abs(n) <= Js.MAX_SAFE) return n;
      }
      return Js.number(Double.parseDouble(text));
    }
  }

  // ---------- stringify ----------

  /** JSON.stringify(v); null when JS would give undefined. */
  public static String stringify(Object v) {
    if (v == Js.UNDEFINED) return null;
    StringBuilder b = new StringBuilder();
    write(b, v);
    return b.toString();
  }

  @SuppressWarnings("unchecked")
  private static void write(StringBuilder b, Object v) {
    if (v == null) b.append("null");
    else if (v instanceof String) quote(b, (String) v);
    else if (v instanceof Boolean) b.append(((Boolean) v) ? "true" : "false");
    else if (v instanceof Number) b.append(numberText((Number) v, true));
    else if (v instanceof Map) {
      b.append('{');
      boolean first = true;
      for (Map.Entry<String, Object> e : ((Map<String, Object>) v).entrySet()) {
        if (e.getValue() == Js.UNDEFINED) continue; // JS drops undefined members
        if (!first) b.append(',');
        first = false;
        quote(b, e.getKey());
        b.append(':');
        write(b, e.getValue());
      }
      b.append('}');
    } else if (v instanceof List) {
      b.append('[');
      boolean first = true;
      for (Object x : (List<Object>) v) {
        if (!first) b.append(',');
        first = false;
        if (x == Js.UNDEFINED) b.append("null"); // JS writes undefined array items as null
        else write(b, x);
      }
      b.append(']');
    } else if (v == Js.UNDEFINED) b.append("null");
    else quote(b, String.valueOf(v));
  }

  private static void quote(StringBuilder b, String s) {
    b.append('"');
    int n = s.length();
    for (int k = 0; k < n; k++) {
      char c = s.charAt(k);
      switch (c) {
        case '"': b.append("\\\""); break;
        case '\\': b.append("\\\\"); break;
        case '\b': b.append("\\b"); break;
        case '\f': b.append("\\f"); break;
        case '\n': b.append("\\n"); break;
        case '\r': b.append("\\r"); break;
        case '\t': b.append("\\t"); break;
        default:
          if (c < 0x20) hex(b, c);
          else if (Character.isHighSurrogate(c)) {
            // well-formed JSON.stringify: a lone surrogate is written as \\uXXXX
            if (k + 1 < n && Character.isLowSurrogate(s.charAt(k + 1))) {
              b.append(c).append(s.charAt(k + 1));
              k++;
            } else hex(b, c);
          } else if (Character.isLowSurrogate(c)) hex(b, c);
          else b.append(c);
      }
    }
    b.append('"');
  }

  private static void hex(StringBuilder b, char c) {
    b.append("\\u");
    String h = Integer.toHexString(c);
    for (int k = h.length(); k < 4; k++) b.append('0');
    b.append(h);
  }

  /**
   * A number as JavaScript writes it: String(n) when forJson is false, JSON.stringify(n) when true
   * (NaN and Infinity become null in JSON).
   */
  public static String numberText(Number n, boolean forJson) {
    if (n instanceof Long || n instanceof Integer || n instanceof Short || n instanceof Byte) return Long.toString(n.longValue());
    double d = n.doubleValue();
    if (Double.isNaN(d)) return forJson ? "null" : "NaN";
    if (Double.isInfinite(d)) return forJson ? "null" : d > 0 ? "Infinity" : "-Infinity";
    if (d == 0) return "0"; // -0 too
    // shortest digits that give back the same double, then placed with JS's rules
    BigDecimal shortest = new BigDecimal(shortestText(d)).stripTrailingZeros();
    String digits = shortest.unscaledValue().abs().toString();
    int k = digits.length();
    int exp10 = k - shortest.scale(); // value = 0.digits * 10^exp10
    StringBuilder b = new StringBuilder();
    if (d < 0) b.append('-');
    if (k <= exp10 && exp10 <= 21) {
      b.append(digits);
      for (int z = k; z < exp10; z++) b.append('0');
    } else if (0 < exp10 && exp10 <= 21) {
      b.append(digits, 0, exp10).append('.').append(digits, exp10, k);
    } else if (-6 < exp10 && exp10 <= 0) {
      b.append("0.");
      for (int z = 0; z < -exp10; z++) b.append('0');
      b.append(digits);
    } else {
      int e = exp10 - 1;
      b.append(digits.charAt(0));
      if (k > 1) b.append('.').append(digits, 1, k);
      b.append('e').append(e < 0 ? "-" : "+").append(Math.abs(e));
    }
    return b.toString();
  }

  /**
   * Shortest decimal text that reads back as d (what JS prints). Double.toString is not always the
   * shortest on older Java versions, so fewer digits are tried first.
   */
  private static String shortestText(double d) {
    // Rounded from the exact value: when two texts of the same length both read back as d, JS takes
    // the nearer one (String.format does not round from the exact value).
    BigDecimal exact = new BigDecimal(d);
    for (int p = 1; p < 17; p++) {
      BigDecimal t = exact.round(new java.math.MathContext(p, java.math.RoundingMode.HALF_EVEN));
      if (t.doubleValue() == d) return t.toString();
    }
    return exact.round(new java.math.MathContext(17, java.math.RoundingMode.HALF_EVEN)).toString();
  }
}
