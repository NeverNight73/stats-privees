package fr.statsprivees.app.widget;

import java.util.ArrayList;
import java.util.List;

/**
 * What the styles share: texts that fit, photos, curves, bars, the header and its refresh button.
 * Measures are those of the mock-ups: a counter is 169 units wide or high, a wide widget 350.
 */
class Painter {
  final Pen pen;
  final Figures f;
  final Look look;
  final Words2 t;
  final float w;
  final float h;
  final List<Widget.Area> areas = new ArrayList<>();
  /** Set for the styles laid straight on the wallpaper. */
  boolean halo;

  /** Shorthand to the words. */
  static final class Words2 {
    final Figures.Words w;

    Words2(Figures.Words w) {
      this.w = w;
    }

    String read() {
      return w.title + ", " + w.read;
    }

    String capital(String s) {
      return s.isEmpty() ? s : Character.toUpperCase(s.charAt(0)) + s.substring(1);
    }
  }

  Painter(Pen pen, Figures f, Look look, float w, float h) {
    this.pen = pen;
    this.f = f;
    this.look = look;
    this.w = w;
    this.h = h;
    t = new Words2(f.words);
  }

  static Font font(float size, int weight) {
    return Font.of(size, weight);
  }

  /** Large figures. */
  static Font figure(float size) {
    return Font.of(size, 700).spacing(-.015f);
  }

  // ---------- texts ----------

  private Font halo(Font font) {
    return halo ? font.halo() : font;
  }

  /** @return where the text ends */
  float text(String s, float x, float base, Font font, int colour) {
    if (s.isEmpty()) return x;
    pen.text(s, x, base, halo(font), colour);
    return x + pen.width(s, font);
  }

  void right(String s, float x, float base, Font font, int colour) {
    text(s, x - pen.width(s, font), base, font, colour);
  }

  void centre(String s, float x, float base, Font font, int colour) {
    text(s, x - pen.width(s, font) / 2, base, font, colour);
  }

  /** The font, smaller if needed for the text to fit. */
  Font fit(String s, Font font, float max) {
    float width = pen.width(s, font);
    return width <= max || width == 0 ? font : font.size(font.size * Math.max(.2f, max / width));
  }

  /** The text cut with "…" to fit. */
  String cut(String s, Font font, float max) {
    if (pen.width(s, font) <= max) return s;
    int end = s.length();
    while (end > 1 && pen.width(s.substring(0, end).trim() + "…", font) > max) end = s.offsetByCodePoints(end, -1);
    return end < 1 ? "" : s.substring(0, end).trim() + "…";
  }

  float name(String s, float x, float base, Font font, int colour, float max) {
    return text(cut(s, font, max), x, base, font, colour);
  }

  int sign(Long gain) {
    return gain == null || gain == 0 ? look.ink3 : gain > 0 ? look.up : look.down;
  }

  /** "+1 204 en 7 jours": the gain in its colour, the rest quieter. Shrinks to fit. */
  float gain(String pattern, Long gain, float x, float base, float size, int rest, float max) {
    if (gain == null) return x;
    String signed = f.signed(gain);
    String all = pattern.replace("{n}", signed);
    Font font = fit(all, font(size, 500), max);
    int at = pattern.indexOf("{n}");
    float end = x;
    if (at > 0) end = text(pattern.substring(0, at), end, base, font, rest);
    end = text(signed, end, base, font, sign(gain));
    return text(pattern.substring(at + 3), end, base, font, rest);
  }

  float week(Figures.Account a, float x, float base, float max) {
    return gain(t.w.week, a.gain, x, base, 12, look.ink3, max);
  }

  float today(float x, float base, float size, float max) {
    return gain("{n} " + t.w.today, f.today(), x, base, size, look.ink3, max);
  }

  void centreGain(String pattern, Long gain, float x, float base, float size, int rest, float max) {
    if (gain == null) return;
    float width = Math.min(max, pen.width(pattern.replace("{n}", f.signed(gain)), font(size, 500)));
    gain(pattern, gain, x - width / 2, base, size, rest, max);
  }

  /** The gain in a small rounded label. @return where it ends */
  float chip(String s, float x, float base, int back, int front) {
    if (s.isEmpty()) return x;
    Font font = font(12, 700);
    float width = pen.width(s, font) + 16;
    pen.fill(Shape.round(x, base - 14, width, 19, 9.5f), back);
    text(s, x + 8, base, font, front);
    return x + width;
  }

  // ---------- pictures ----------

  void glyph(Glyphs.Glyph g, float x, float y, float size, float width, int colour) {
    float k = size / 24;
    if (halo) pen.stroke(g.lines.placed(x, y + .8f, k), (width + 1.6f) * k, 0x55000000);
    pen.stroke(g.lines.placed(x, y, k), width * k, colour);
    if (g.filled != null) pen.fill(g.filled.placed(x, y, k), colour);
  }

  void network(String platform, float x, float y, float size, int colour) {
    glyph(Glyphs.of(platform), x, y, size, 2.4f, colour);
  }

  String initial(Figures.Account a) {
    String s = a.name.trim();
    return s.isEmpty() ? "?" : s.substring(0, s.offsetByCodePoints(0, 1)).toUpperCase(java.util.Locale.ROOT);
  }

  /** The profile picture, or the initial on the network's colour, in any shape. */
  void face(Figures.Account a, Shape shape, float x, float y, float width, float height) {
    pen.fill(shape, Glyphs.colour(a.platform));
    if (a.image != null) {
      pen.image(a.image, x, y, width, height, shape);
    } else {
      float size = Math.min(width, height) * .44f;
      centre(initial(a), x + width / 2, y + height / 2 + size * .36f, font(size, 700), 0xFFFFFFFF);
    }
  }

  /** Round picture with the network in its corner. @param ring colour around it, 0 = none */
  void avatar(Figures.Account a, float x, float y, float size, int ring, int badge, int sign) {
    float c = size / 2;
    if (ring != 0) pen.fill(Shape.circle(x + c, y + c, c + 2), ring);
    face(a, Shape.circle(x + c, y + c, c), x, y, size, size);
    pen.fill(Shape.circle(x + size - 5, y + size - 5, 9), badge);
    network(a.platform, x + size - 11, y + size - 11, 12, sign);
  }

  void avatar(Figures.Account a, float x, float y, float size) {
    avatar(a, x, y, size, 0, look.panel, look.ink);
  }

  void panel(float x, float y, float width, float height, float radius) {
    pen.fill(Shape.round(x, y, width, height, radius), look.rule);
    pen.fill(Shape.round(x + 1, y + 1, width - 2, height - 2, radius - 1), look.panel);
  }

  void panel() {
    panel(0, 0, w, h, look.radius);
  }

  void rule(float x, float y, float width, int colour) {
    pen.fill(Shape.rect(x, y, width, 1), colour);
  }

  // ---------- touch ----------

  void open(Figures.Account a, float x, float y, float width, float height) {
    areas.add(new Widget.Area(x, y, width, height, a.id, a.name + ", " + f.count(a)));
  }

  /** Arrow centred there, with room for a finger. */
  void refresh(float cx, float cy, int colour) {
    glyph(Glyphs.REFRESH, cx - 10, cy - 10, 20, 2, colour);
    areas.add(new Widget.Area(Math.max(0, cx - 24), Math.max(0, cy - 24), Math.min(48, w - cx + 24), Math.min(48, h - cy + 24), null, t.w.refresh));
  }

  /** Title on the left, refresh on the right. `cy` = middle of the line. */
  void header(String title, float x, float cy, float end, Font font, int colour, int arrow) {
    name(title, x, cy + font.size * .35f, font, colour, end - 30 - x);
    refresh(end - 10, cy, arrow);
  }

  // ---------- curves and bars ----------

  static float[] running(long[] gains) {
    float[] p = new float[gains.length + 1];
    double sum = 0;
    for (int i = 0; i < gains.length; i++) p[i + 1] = (float) (sum += gains[i]);
    return p;
  }

  /** The points of a curve in a box, x and y by turns; flat in the middle when nothing moved. */
  static float[] points(long[] gains, float x, float y, float width, float height) {
    float[] p = running(gains);
    float lo = 0;
    float hi = 0;
    for (float v : p) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    float[] q = new float[p.length * 2];
    for (int i = 0; i < p.length; i++) {
      q[i * 2] = x + i * width / (p.length - 1);
      q[i * 2 + 1] = hi == lo ? y + height / 2 : y + height - (p[i] - lo) / (hi - lo) * height;
    }
    return q;
  }

  static Shape curve(float[] q) {
    Shape s = new Shape().move(q[0], q[1]);
    for (int i = 2; i < q.length; i += 2) s.line(q[i], q[i + 1]);
    return s;
  }

  static Shape soft(float[] q) {
    Shape s = new Shape().move(q[0], q[1]);
    for (int i = 2; i < q.length; i += 2) {
      float m = (q[i - 2] + q[i]) / 2;
      s.curve(m, q[i - 1], m, q[i + 1], q[i], q[i + 1]);
    }
    return s;
  }

  /** The curve closed down to `bottom`. */
  static Shape under(float[] q, float bottom) {
    return curve(q).line(q[q.length - 2], bottom).line(q[0], bottom).close();
  }

  static long top(long[] values) {
    long m = 1;
    for (long v : values) m = Math.max(m, Math.abs(v));
    return m;
  }

  /** One bar a day; `today` = the last one stands out. */
  void bars(long[] d, float x, float y, float width, float height, boolean today) {
    boolean neg = false;
    boolean pos = false;
    for (long v : d) {
      neg |= v < 0;
      pos |= v > 0;
    }
    float zero = neg && pos ? height / 2 : neg ? 0 : height;
    float room = (neg && pos ? height / 2 : height) - 1;
    float step = width / d.length;
    double max = top(d);
    for (int i = 0; i < d.length; i++) {
      float k = Math.max(2, (float) (Math.abs(d[i]) / max * room));
      boolean last = i == d.length - 1;
      int colour = d[i] == 0 ? look.ink3 : today && last ? look.accent : d[i] > 0 ? look.up : look.down;
      if (today && !last) colour = Look.alpha(colour, .55);
      pen.fill(Shape.rect(x + i * step + step * .14f, y + (d[i] < 0 ? zero : zero - k), step * .72f, k), colour);
    }
  }

  /** Slanted steps to the next milestone. */
  void steps(float part, int count, float x, float y, float width, float height) {
    float gap = 3;
    float step = (width - gap * (count - 1)) / count;
    float lean = height * .325f;
    for (int i = 0; i < count; i++) {
      float a = x + i * (step + gap);
      pen.fill(Shape.polygon(a + lean, y, a + step + lean, y, a + step - lean, y + height, a - lean, y + height), (i + .5f) / count <= part ? look.accent : look.cell);
    }
  }

  // ---------- rows of a list ----------

  /** How many rows fit, and the height each gets. */
  float rowHeight;

  int rows(float room, float min, float gap) {
    int n = Math.max(1, Math.min(f.accounts.size(), (int) ((room + gap + .5f) / (min + gap))));
    rowHeight = Math.min((room - gap * (n - 1)) / n, min * 1.7f);
    return n;
  }

  /** Plain message when there is no account yet. */
  void empty() {
    if (halo) pen.fill(Shape.round(0, 0, w, h, 20), Look.alpha(0xFF000000, .3));
    else panel();
    Font font = font(14, 400);
    List<String> lines = new ArrayList<>();
    String line = "";
    for (String word : t.w.empty.split(" ")) {
      String longer = line.isEmpty() ? word : line + " " + word;
      if (pen.width(longer, font) > w - 32 && !line.isEmpty()) {
        lines.add(line);
        line = word;
      } else {
        line = longer;
      }
    }
    lines.add(line);
    float base = h / 2 - (lines.size() - 1) * 10 + 5;
    for (String s : lines) {
      centre(s, w / 2, base, font, halo ? 0xFFFFFFFF : look.ink2);
      base += 20;
    }
  }
}
