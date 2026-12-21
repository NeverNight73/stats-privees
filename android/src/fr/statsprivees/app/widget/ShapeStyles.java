package fr.statsprivees.app.widget;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** C Anneaux; O Couleurs des réseaux, F Formes, L Calendrier. */
final class ShapeStyles extends Styles {
  private static final int WHITE = 0xFFFFFFFF;
  /** As far back as the engine hands the daily gains over (Widgets.DAYS). */
  private static final int WEEKS = 23;

  ShapeStyles(Pen pen, Figures f, Look look, float w, float h) {
    super(pen, f, look, w, h);
  }

  // ---------- one account ----------

  @Override
  void counter(char style, Figures.Account a) {
    String count = f.count(a);
    switch (style) {
      case 'C': {
        panel();
        float size = Math.min(w - 40, h - 87);
        Figures.Way way = f.way(a);
        ring(way.part, w / 2, 13 + size / 2, size, 7);
        float inside = size - 22;
        avatar(a, (w - inside) / 2, 24, inside);
        centre(count, w / 2, h - 34, fit(count, figure(25), w - 24), look.ink);
        if (a.gain == null) centre(f.wayText(way), w / 2, h - 15, fit(f.wayText(way), font(12, 400), w - 20), look.ink3);
        else centreGain("{n} " + f.wayText(way), a.gain, w / 2, h - 15, 12, look.ink3, w - 20);
        break;
      }
      case 'O':
        tile(a, 0, 0, w, h, 33, true);
        break;
      case 'F': {
        float size = Math.min(w, h);
        float y = (h - size) / 2;
        int form = a.rank % 3;
        pen.fill(blob(form == 0 ? 12 : 4, form == 0 ? .035f : form == 1 ? .1f : .09f, (w - size) / 2, y, size), look.tone);
        avatar(a, w / 2 - 20, y + 25, 40, 0, look.tone, look.ink);
        centre(cut(a.name, font(12, 400), 104), w / 2, y + 83, font(12, 400), look.ink);
        centre(count, w / 2, y + 114, fit(count, figure(27), 118), look.ink);
        String gain = f.signed(a.gain);
        chip(gain, w / 2 - pen.width(gain, font(12, 700)) / 2 - 8, y + 138, look.fill, look.on);
        break;
      }
      default: {
        panel();
        network(a.platform, 14, 15, 14, look.ink2);
        name(a.name, 34, 26.5f, font(13, 400), look.ink2, w - 48);
        text(count, 13, 60, fit(count, figure(29), w - 26), look.ink);
        week(a, 14, 80, w - 28);
        heat(a.days, 14, 94, w - 28, h - 108);
      }
    }
  }

  // ---------- list ----------

  @Override
  void list(char style) {
    if (style == 'C') rings();
    else if (style == 'O') mosaic();
    else if (style == 'F') pills();
    else calendar();
  }

  private void rings() {
    panel();
    header(t.read(), 15, 22, w - 15, font(13, 400), look.ink3, look.ink);
    int all = f.accounts.size();
    int across = Math.min(all, Math.max(1, (int) ((w - 16) / 100)));
    int down = Math.max(1, Math.min((all + across - 1) / across, (int) ((h - 50) / rowMin('C'))));
    float cw = (w - 16) / across;
    float ch = Math.min((h - 50) / down, 170);
    for (int i = 0; i < Math.min(all, across * down); i++) {
      Figures.Account a = f.accounts.get(i);
      float x = 8 + i % across * cw;
      float y = 42 + i / across * ch;
      float c = x + cw / 2;
      float size = Math.min(cw - 24, ch - 56);
      ring(f.way(a).part, c, y + size / 2, size, 5);
      avatar(a, c - size / 2 + 8, y + 8, size - 16);
      centre(cut(a.name, font(12, 400), cw - 8), c, y + size + 16, font(12, 400), look.ink3);
      centre(f.count(a), c, y + size + 35, fit(f.count(a), figure(18), cw - 8), look.ink);
      centre(f.signed(a.gain), c, y + size + 50, font(12, 500), sign(a.gain));
      open(a, x, y, cw, ch);
    }
  }

  /** The first account on the whole width, then two by two; an odd one ends on the whole width too. */
  private void mosaic() {
    pen.fill(Shape.round(0, 0, w, 38, 16), look.panel);
    header(t.read(), 15, 19, w - 14, font(13, 400), look.ink, look.ink);
    float gap = 6;
    float room = h - 44;
    int all = f.accounts.size();
    int lines = Math.max(1, Math.min(1 + all / 2, (int) ((room + gap) / (rowMin('O') + gap))));
    float line = Math.min(130, (room - gap * (lines - 1)) / lines);
    int next = 0;
    for (int i = 0; i < lines; i++) {
      float y = 44 + i * (line + gap);
      boolean whole = i == 0 || next == all - 1;
      for (int k = 0; k < (whole ? 1 : 2); k++) {
        Figures.Account a = f.accounts.get(next++);
        float width = whole ? w : (w - gap) / 2;
        float x = k * (width + gap);
        tile(a, x, y, width, line, i == 0 ? 36 : 25, whole);
        open(a, x, y, width, line);
      }
    }
  }

  private void pills() {
    pen.fill(Shape.round(0, 0, w, 38, 19), look.tone);
    header(t.read(), 16, 19, w - 14, font(13, 400), look.ink, look.ink);
    int n = rows(h - 44, rowMin('F'), 6);
    for (int i = 0; i < n; i++) {
      Figures.Account a = f.accounts.get(i);
      float y = 44 + i * (rowHeight + 6);
      float c = y + rowHeight / 2;
      pen.fill(Shape.round(0, y, w, rowHeight, 30), look.tone);
      avatar(a, 9, c - 21, 42, 0, look.tone, look.ink);
      String count = f.count(a);
      Font figure = fit(count, figure(19), w * .36f);
      float width = pen.width(count, figure) + 30;
      pen.fill(Shape.round(w - 9 - width, c - 21, width, 42, 21), look.fill);
      text(count, w - 9 - width + 15, c + 6.8f, figure, look.on);
      float room = w - 9 - width - 73;
      name(a.name, 63, c - 4, font(13, 700), look.ink, room);
      text(f.week(a.gain), 63, c + 14, fit(f.week(a.gain), font(12, 400), room), look.ink);
      open(a, 0, y, w, rowHeight);
    }
  }

  private void calendar() {
    panel();
    header(t.read(), 15, 21, w - 15, font(13, 400), look.ink3, look.ink);
    int n = rows(h - 48, rowMin('L'), 0);
    for (int i = 0; i < n; i++) {
      Figures.Account a = f.accounts.get(i);
      float y = 42 + i * rowHeight;
      float c = y + rowHeight / 2;
      rule(15, y, w - 30, look.rule);
      avatar(a, 15, c - 17, 34);
      String count = f.count(a);
      Font figure = fit(count, figure(22), w * .36f);
      right(count, w - 15, c + 2, figure, look.ink);
      right(f.signed(a.gain), w - 15, c + 19, font(12, 500), sign(a.gain));
      float room = w - 15 - Math.max(80, pen.width(count, figure)) - 71;
      name(a.name, 61, c - 5, font(13, 400), look.ink, room);
      // one square a day, 7 or more when the width allows it
      int squares = Math.max(7, Math.min(21, (int) ((room + 3) / 16)));
      float size = Math.min(13, (room + 3) / squares - 3);
      long[] days = Figures.last(a.days, squares);
      double max = top(days);
      for (int k = 0; k < squares; k++) square(61 + k * (size + 3), c + 2, size, days[k], max);
      open(a, 0, y, w, rowHeight);
    }
  }

  // ---------- total ----------

  @Override
  void total(char style) {
    String count = f.totalText();
    long[] week = Figures.last(f.totalDays, 7);
    switch (style) {
      case 'C': {
        panel();
        float size = Math.min(h - 30, w * .37f);
        float cy = h / 2;
        float cx = 15 + size / 2;
        float r = size / 2;
        float in = r - size * .103f;
        float at = -90;
        for (int i = 0; i < f.mine.size(); i++) {
          float sweep = f.total == 0 ? 0 : 360f * f.mine.get(i).followers / f.total;
          float part = sweep - (f.mine.size() == 1 ? 0 : Math.min(1.8f, sweep / 2));
          pen.fill(new Shape().arc(cx, cy, r, at, part).arc(cx, cy, in, at + part, -part).close(), Look.mix(look.panel, look.accent, Math.max(.2, Math.pow(.72, i))));
          at += sweep;
        }
        centre(String.valueOf(f.totalCount), cx, cy + 2, font(22, 500), look.ink);
        String accounts = f.totalCount > 1 ? t.w.accounts : t.w.account;
        centre(accounts, cx, cy + 18, font(12, 400), look.ink3);
        float x = 15 + size + 16;
        header(t.w.total, x, 26, w - 14, font(13, 400), look.ink3, look.ink);
        text(count, x - 1, cy + 8, fit(count, figure(37), w - x - 14), look.ink);
        today(x, cy + 28, 12, w - x - 14);
        bars(week, x, cy + 40, w - x - 14, Math.min(60, h - cy - 56), true);
        break;
      }
      case 'O': {
        panel();
        header(t.w.total, 16, 24, w - 15, font(13, 400), look.ink, look.ink);
        figureAndToday(count, 46, 76);
        shares(16, 90, w - 32, h - 104);
        break;
      }
      case 'F': {
        pen.fill(Shape.round(0, 0, w, h, Math.min(56, h * .32f)), look.tone);
        header(t.w.total, 26, 30, w - 24, font(13, 700), look.ink, look.ink);
        text(count, 25, 88, fit(count, figure(50), w - 52), look.ink);
        float end = chip(f.signed(f.today()), 26, h - 26, look.fill, look.on);
        float left = w - 24 - 133;
        text(t.w.today, end + 6, h - 26, fit(t.w.today, font(12, 400), left - end - 14), look.ink);
        double max = top(week);
        float high = Math.min(110, h - 122);
        for (int i = 0; i < 7; i++) {
          float k = Math.max(14, (float) (Math.max(0, week[i]) / max * high));
          pen.fill(Shape.round(left + i * 19.5f, h - 21 - k, 14, k, 7), i == 6 ? look.fill : look.tone2);
        }
        break;
      }
      default: {
        panel();
        header(t.w.total, 15, 24, w - 15, font(13, 400), look.ink, look.ink);
        figureAndToday(count, 42, 73);
        int weeks = heat(f.totalDays, 15, 87, w - 30, h - 117);
        text(t.w.weeks.replace("{n}", String.valueOf(weeks)), 15, h - 11, font(12, 400), look.ink3);
      }
    }
  }

  private void figureAndToday(String count, float size, float base) {
    float side = pen.width(f.signed(f.today()) + " " + t.w.today, font(12, 500));
    text(count, 15, base, fit(count, figure(size), w - 44 - side), look.ink);
    today(w - 15 - side, base, 12, side + 1);
  }

  // ---------- pieces ----------

  private void ring(float part, float cx, float cy, float size, float thick) {
    float r = (size - thick) / 2;
    pen.stroke(Shape.circle(cx, cy, r), thick, look.rule);
    if (part > .004f) pen.stroke(new Shape().arc(cx, cy, r, -90, 360 * part), thick, look.accent);
  }

  private void tile(Figures.Account a, float x, float y, float width, float height, float size, boolean full) {
    int colour = Glyphs.colour(a.platform);
    pen.begin();
    pen.fill(Shape.rect(x, y, width, height), colour);
    float sign = Math.min(height, 200) * .92f;
    glyph(Glyphs.of(a.platform), x + width - sign * .92f, y - height * .06f, sign, 2, Look.mix(colour, WHITE, .17));
    pen.end(Shape.round(x, y, width, height, 20));
    boolean low = height < 78;
    name(a.name, x + 14, y + (low ? 21 : 25), font(13, 700), WHITE, width - 28);
    String count = f.count(a);
    text(count, x + 13, y + height - (low ? 24 : 30), fit(count, figure(Math.min(size, (height - (low ? 48 : 58)) / .72f)), width - 27), WHITE);
    String gain = full ? f.week(a.gain) : f.signed(a.gain);
    text(gain, x + 14, y + height - (low ? 9 : 13), fit(gain, font(12, 500), width - 28), WHITE);
  }

  /** Circle whose edge waves `lobes` times. */
  private static Shape blob(int lobes, float depth, float x, float y, float size) {
    Shape s = new Shape();
    for (int i = 0; i < 180; i++) {
      double a = i / 180.0 * 2 * Math.PI;
      double r = 50 * (1 - depth + depth * Math.cos(lobes * a));
      float px = x + (float) (50 + r * Math.sin(a)) * size / 100;
      float py = y + (float) (50 - r * Math.cos(a)) * size / 100;
      if (i == 0) s.move(px, py);
      else s.line(px, py);
    }
    return s.close();
  }

  private void square(float x, float y, float size, long gain, double max) {
    int step = gain <= 0 ? 0 : Math.min(4, 1 + (int) (gain / max * 3.99));
    pen.fill(Shape.round(x, y, size, size, size * .24f), look.heat[step]);
  }

  /** Weeks in columns, today at the bottom right, as many as fit. @return how many */
  private int heat(long[] days, float x, float y, float width, float height) {
    float step = height / 6.75f;
    int weeks = Math.max(1, Math.min(WEEKS, Math.round(width / step)));
    step = Math.min(step, width / (weeks - .25f));
    float size = step * .75f;
    long[] shown = Figures.last(days, weeks * 7);
    // one exceptional day must not turn all the others off
    long[] sorted = shown.clone();
    Arrays.sort(sorted);
    double max = Math.max(1, sorted[sorted.length - 1 - sorted.length / 12]);
    for (int i = 0; i < shown.length; i++) square(x + i / 7 * step, y + i % 7 * step, size, shown[i], max);
    return weeks;
  }

  /** One bar cut by network, with each one's share under it. */
  private void shares(float x, float y, float width, float height) {
    Map<String, Long> by = new LinkedHashMap<>();
    for (Figures.Account a : f.mine) {
      Long before = by.get(a.platform);
      by.put(a.platform, (before == null ? 0 : before) + a.followers);
    }
    List<Map.Entry<String, Long>> list = new ArrayList<>(by.entrySet());
    list.sort((a, b) -> Long.compare(b.getValue(), a.getValue()));
    int n = list.size();
    int across = Math.max(1, Math.min(3, (int) (width / 90)));
    int lines = (n + across - 1) / across;
    float bar = Math.max(16, Math.min(60, height - 10 - lines * 20));
    float room = width - 2 * (n - 1) - 3 * n;
    float at = x;
    pen.begin();
    for (Map.Entry<String, Long> e : list) {
      float part = 3 + (f.total == 0 ? room / n : room * e.getValue() / f.total);
      pen.fill(Shape.rect(at, y, part, bar), Glyphs.colour(e.getKey()));
      at += part + 2;
    }
    pen.end(Shape.round(x, y, width, bar, 9));
    for (int i = 0; i < n; i++) {
      float cx = x + i % across * (width / across);
      float base = y + bar + 21 + i / across * 20;
      double share = f.total == 0 ? 0 : 100.0 * list.get(i).getValue() / f.total;
      pen.fill(Shape.round(cx, base - 9, 10, 10, 3), Glyphs.colour(list.get(i).getKey()));
      String s = Glyphs.name(list.get(i).getKey()) + " " + (share < 1 ? "<1" : String.valueOf(Math.round(share))) + "\u00a0%";
      text(s, cx + 15, base, fit(s, font(12, 400), width / across - 20), look.ink);
    }
  }
}
