package fr.statsprivees.app.widget;

import java.util.Map;

/** Colours of the app's theme, light or dark, and those the widgets draw from them. */
public final class Look {
  /** Studio, the theme of a new install: used until the app has handed its own over. */
  private static final String[][] STUDIO = {
      {"panel", "#ffffff", "#151921"}, {"ink", "#12151c", "#eceff5"}, {"ink-2", "#3f4756", "#bcc3d0"}, {"ink-3", "#5a6272", "#929bac"},
      {"rule", "#d8dce3", "#252b36"}, {"accent", "#2b47d9", "#8ea2ff"}, {"up", "#0a7a2a", "#4cc46a"}, {"down", "#c0352f", "#f27b76"},
      {"btn-fill", "#2b47d9", "#3a55e0"}, {"r-panel", "6px", "6px"},
  };

  public final int panel;
  public final int ink;
  public final int ink2;
  public final int ink3;
  public final int rule;
  public final int accent;
  public final int up;
  public final int down;
  /** Plain colour of the theme and what is written on it. */
  public final int fill;
  public final int on;
  /** Unlit cells, empty squares. */
  public final int cell;
  /** Soft backgrounds taken from the accent. */
  public final int tone;
  public final int tone2;
  /** From no gain to the best day. */
  public final int[] heat;
  /** Second colour of the gradient. */
  public final int second;
  /** Accent that stands out on a dark wallpaper. */
  public final int glow;
  public final float radius;

  /** @param light,darkMode variables of public/themes.css by name; null or incomplete = Studio's */
  public Look(Map<String, String> light, Map<String, String> darkMode, boolean dark) {
    Map<String, String> vars = dark ? darkMode : light;
    panel = colour(vars, "panel", dark);
    ink = colour(vars, "ink", dark);
    ink2 = colour(vars, "ink-2", dark);
    ink3 = colour(vars, "ink-3", dark);
    rule = colour(vars, "rule", dark);
    accent = colour(vars, "accent", dark);
    up = colour(vars, "up", dark);
    down = colour(vars, "down", dark);
    fill = colour(vars, "btn-fill", dark);
    on = luminance(fill) > .3 ? 0xFF17130A : 0xFFFFFFFF;
    cell = mix(panel, ink, .13);
    tone = mix(panel, accent, .2);
    tone2 = mix(panel, accent, .45);
    heat = new int[] {cell, mix(panel, accent, .32), mix(panel, accent, .52), mix(panel, accent, .75), accent};
    second = second(fill);
    glow = colour(darkMode, "accent", true);
    radius = Math.max(18, Math.min(28, number(vars == null ? null : vars.get("r-panel"))));
  }

  private static int colour(Map<String, String> vars, String name, boolean dark) {
    String v = vars == null ? null : vars.get(name);
    if (v != null && v.matches("#[0-9a-fA-F]{6}")) return 0xFF000000 | Integer.parseInt(v.substring(1), 16);
    for (String[] d : STUDIO) if (d[0].equals(name)) return 0xFF000000 | Integer.parseInt(d[dark ? 2 : 1].substring(1), 16);
    throw new IllegalArgumentException(name);
  }

  /** "26px 6px" -> 26 */
  private static float number(String css) {
    java.util.regex.Matcher m = java.util.regex.Pattern.compile("^([0-9]{1,3})").matcher(css == null ? "" : css.trim());
    return m.find() ? Float.parseFloat(m.group(1)) : 0;
  }

  public static int alpha(int argb, double a) {
    return (argb & 0xFFFFFF) | (int) Math.round(255 * a) << 24;
  }

  /** `part` of colour b over colour a. */
  public static int mix(int a, int b, double part) {
    int out = 0xFF;
    for (int shift = 16; shift >= 0; shift -= 8) out = out << 8 | (int) Math.round((a >> shift & 255) * (1 - part) + (b >> shift & 255) * part);
    return out;
  }

  private static double linear(int channel) {
    double v = channel / 255.0;
    return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4);
  }

  public static double luminance(int c) {
    return .2126 * linear(c >> 16 & 255) + .7152 * linear(c >> 8 & 255) + .0722 * linear(c & 255);
  }

  /** A neighbouring hue on which the same text stays readable. */
  private static int second(int c) {
    double r = (c >> 16 & 255) / 255.0;
    double g = (c >> 8 & 255) / 255.0;
    double b = (c & 255) / 255.0;
    double max = Math.max(r, Math.max(g, b));
    double min = Math.min(r, Math.min(g, b));
    double d = max - min;
    double hue = d == 0 ? 0 : max == r ? ((g - b) / d + 6) % 6 : max == g ? (b - r) / d + 2 : (r - g) / d + 4;
    hue *= 60;
    hue = (hue + (hue < 75 || hue > 350 ? -38 : 48) + 360) % 360;
    boolean darkText = luminance(c) > .3;
    double l = (max + min) / 2;
    double room = 1 - Math.abs(2 * l - 1);
    double s = Math.min(.85, Math.max(.45, d / (room == 0 ? 1 : room)));
    l = darkText ? .6 : .5;
    while (l > .05 && l < .95) {
      double lum = luminance(hsl(hue, s, l));
      if (darkText ? (lum + .05) / .056 >= 6 : 1.05 / (lum + .05) >= 5) break;
      l += darkText ? .02 : -.02;
    }
    return hsl(hue, s, l);
  }

  static int hsl(double hue, double s, double l) {
    double c = (1 - Math.abs(2 * l - 1)) * s;
    double x = c * (1 - Math.abs(hue / 60 % 2 - 1));
    double m = l - c / 2;
    double[][] rgb = {{c, x, 0}, {x, c, 0}, {0, c, x}, {0, x, c}, {x, 0, c}, {c, 0, x}};
    int out = 0xFF;
    for (double v : rgb[(int) (hue / 60) % 6]) out = out << 8 | (int) Math.round(Math.max(0, Math.min(1, v + m)) * 255);
    return out;
  }
}
