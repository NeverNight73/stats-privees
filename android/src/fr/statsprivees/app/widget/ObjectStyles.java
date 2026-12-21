package fr.statsprivees.app.widget;

/** A Afficheur, G Billet, I Matrice lumineuse; K Jeu vidéo, H Cadran. */
final class ObjectStyles extends Styles {
  private static final int NEEDLE = 0xFFE0352B;

  ObjectStyles(Pen pen, Figures f, Look look, float w, float h) {
    super(pen, f, look, w, h);
  }

  // ---------- one account ----------

  @Override
  void counter(char style, Figures.Account a) {
    long[] week = a.week();
    String count = f.count(a);
    switch (style) {
      case 'A':
        panel();
        avatar(a, 15, 15, 30);
        name(a.name, 55, 34.5f, font(13, 400), look.ink, w - 68);
        flaps(count, 15, h - 111, 28, w - 30, false);
        week(a, 15, h - 51, w - 30);
        bars(week, 15, h - 41, w - 30, 26, false);
        break;
      case 'G': {
        float cut = 62;
        pen.begin();
        pen.fill(Shape.rect(0, 0, w, cut), look.fill);
        pen.fill(Shape.rect(0, cut, w, h - cut), look.panel);
        dashes(8, cut, w - 8, cut);
        pen.end(ticket(0, 0, w, h, cut, true, 8));
        avatar(a, 13, 14, 34, look.on, look.fill, look.on);
        name(a.name, 60, 35.5f, font(13, 700), look.on, w - 72);
        text(count, 14, h - 66, fit(count, figure(30), w - 28), look.ink);
        week(a, 14, h - 46, w - 28);
        bars(week, 14, h - 32, w - 28, 20, false);
        break;
      }
      case 'I': {
        panel();
        network(a.platform, 15, 15, 15, look.ink2);
        name(a.name, 36, 27, font(13, 400), look.ink2, w - 50);
        led(count, week, 15, 42, w - 30, h - 80, false);
        week(a, 15, h - 18, w - 30);
        break;
      }
      case 'K': {
        card(0, 0, w, h, true);
        hexagon(a, 13, 15);
        name(a.name, 60, 33, font(13, 700), look.ink, w - 74);
        network(a.platform, 60, 38, 12, look.ink3);
        text(t.w.rank.replace("{n}", String.valueOf(a.rank + 1)), 76, 48.5f, font(12, 400), look.ink3);
        text(count, 13, h - 78, fit(count, game(36), w - 30), look.ink);
        week(a, 13, h - 55, w - 26);
        Figures.Way way = f.way(a);
        steps(way.part, 10, 15, h - 44, w - 30, 9);
        text(f.wayText(way), 18, h - 15, fit(f.wayText(way), font(12, 400), w - 32), look.ink3);
        break;
      }
      default: {
        panel();
        String name = cut(a.name, font(13, 400), w - 50);
        float width = pen.width(name, font(13, 400)) + 19;
        network(a.platform, (w - width) / 2, 14, 14, look.ink2);
        text(name, (w - width) / 2 + 19, 25.5f, font(13, 400), look.ink2);
        Figures.Way way = f.way(a);
        float size = Math.min(w - 36, (h - 91) * 1.7f);
        dial(way, w / 2 - size / 2, 33, size);
        centre(count, w / 2, h - 33, fit(count, figure(25), w - 24), look.ink);
        centreGain(t.w.week, a.gain, w / 2, h - 15, 12, look.ink3, w - 24);
      }
    }
  }

  // ---------- list ----------

  @Override
  void list(char style) {
    boolean apart = style == 'G' || style == 'K';
    float top = style == 'G' ? 43 : style == 'K' ? 46 : 42;
    int n = apart ? rows(h - top, rowMin(style), 7) : rows(h - top - 6, rowMin(style), 0);
    if (style == 'G') {
      pen.fill(Shape.round(0, 0, w, 36, 14), look.panel);
      header(t.read(), 15, 18, w - 14, font(13, 400), look.ink, look.ink);
    } else if (style == 'K') {
      card(0, 0, w, 40, true);
      header(t.w.ranking + ", " + t.w.read, 15, 21, w - 13, font(13, 400), look.ink, look.ink);
    } else {
      panel();
      header(t.read(), 15, 21, w - 15, font(13, 400), look.ink3, look.ink);
    }
    for (int i = 0; i < n; i++) {
      Figures.Account a = f.accounts.get(i);
      float y = top + i * (rowHeight + (apart ? 7 : 0));
      float c = y + rowHeight / 2;
      String count = f.count(a);
      String gain = f.signed(a.gain);
      switch (style) {
        case 'A': {
          rule(15, y, w - 30, look.rule);
          avatar(a, 15, c - 16, 32);
          float width = flaps(count, w - 15, c - 21, 17, w * .42f, true);
          right(gain, w - 15, c + 18, font(12, 500), sign(a.gain));
          float left = w - 15 - Math.max(88, width) - 57;
          bars(a.week(), left, c - 12, 46, 24, false);
          name(a.name, 58, c + 4.5f, font(13, 400), look.ink, left - 66);
          break;
        }
        case 'G': {
          pen.begin();
          pen.fill(Shape.rect(0, y, 62, rowHeight), look.fill);
          pen.fill(Shape.rect(62, y, w - 62, rowHeight), look.panel);
          dashes(62, y + 7, 62, y + rowHeight - 7);
          pen.end(ticket(0, y, w, rowHeight, 62, false, 7));
          avatar(a, 13, c - 18, 36, look.on, look.fill, look.on);
          Font figure = fit(count, figure(24), w * .38f);
          right(count, w - 14, c + 8.5f, figure, look.ink);
          name(a.name, 82, c - 3.5f, font(13, 700), look.ink, w - 104 - pen.width(count, figure));
          text(gain, 82, c + 14, font(12, 500), sign(a.gain));
          break;
        }
        case 'I': {
          rule(15, y, w - 30, look.rule);
          avatar(a, 15, c - 16, 32);
          float width = Math.min(w * .42f, 146);
          led(count, null, w - 15 - width, c - 14, width, 28, true);
          name(a.name, 59, c - 3.5f, font(13, 400), look.ink, w - 15 - width - 69);
          text(gain, 59, c + 14, font(12, 500), sign(a.gain));
          break;
        }
        case 'K': {
          card(0, y, w, rowHeight, false);
          centre(String.valueOf(a.rank + 1), 27, c + 10.5f, a.rank > 8 ? game(22) : game(30), look.accent);
          hexagon(a, 48, c - 21);
          Font figure = fit(count, game(23), w * .34f);
          float width = Math.max(78, pen.width(count, figure));
          right(count, w - 16, c + 1, figure, look.ink);
          right(gain, w - 14, c + 18, font(12, 500), sign(a.gain));
          float room = w - 14 - width - 16 - 98;
          float end = name(a.name, 98, c - 2, font(13, 700), look.ink, room - 18);
          network(a.platform, end + 5, c - 12.5f, 12, look.ink3);
          steps(f.way(a).part, 8, 100, c + 8, room - 4, 6);
          break;
        }
        default: {
          rule(15, y, w - 30, look.rule);
          float m = c - 11;
          avatar(a, 15, m - 15, 30);
          Font figure = fit(count, figure(21), w * .36f);
          Figures.Way way = f.way(a);
          right(count, w - 15, m + 1, figure, look.ink);
          right(t.w.outOf.replace("{n}", f.brief(way.to)), w - 15, m + 16, font(12, 400), look.ink3);
          name(a.name, 55, m - 3, font(13, 400), look.ink, w - 85 - pen.width(count, figure));
          text(gain, 55, m + 14, font(12, 500), sign(a.gain));
          ruler(way.part, 18, m + 23, w - 36);
        }
      }
      open(a, 0, y, w, rowHeight);
    }
  }

  // ---------- total ----------

  @Override
  void total(char style) {
    String count = f.totalText();
    long[] week = Figures.last(f.totalDays, 7);
    switch (style) {
      case 'A': {
        panel();
        header(t.w.total, 15, 23, w - 15, font(13, 400), look.ink, look.ink);
        flaps(count, 15, 42, Math.max(26, Math.min(54, (h - 126) / 1.34f)), w - 30, false);
        today(15, h - 62, 12, w - 30);
        bars(week, 15, h - 54, w - 30, 30, true);
        float step = (w - 30) / 7;
        for (int i = 0; i < 7; i++) centre(t.w.days[i], 15 + step * (i + .5f), h - 10, font(12, 400), look.ink3);
        break;
      }
      case 'G': {
        float cut = w - 70;
        pen.begin();
        pen.fill(Shape.rect(0, 0, cut, h), look.panel);
        pen.fill(Shape.rect(cut, 0, 70, h), look.fill);
        dashes(cut, 9, cut, h - 9);
        pen.end(ticket(0, 0, w, h, cut, false, 9));
        name(t.w.total, 16, 28, font(13, 400), look.ink, cut - 32);
        text(count, 15, 80, fit(count, figure(52), cut - 32), look.ink);
        today(16, 104, 12, cut - 32);
        bars(week, 16, 118, cut - 32, h - 132, true);
        refresh(cut + 35, 27, look.on);
        centre(String.valueOf(f.totalCount), cut + 35, h - 37, font(30, 700), look.on);
        String accounts = f.totalCount > 1 ? t.w.accounts : t.w.account;
        centre(accounts, cut + 35, h - 17, fit(accounts, font(12, 400), 60), look.on);
        break;
      }
      case 'I': {
        panel();
        header(t.w.total, 15, 23, w - 15, font(13, 400), look.ink, look.ink);
        led(count, week, 15, 42, w - 30, h - 72, false);
        today(15, h - 14, 12, w - 30);
        break;
      }
      case 'K': {
        card(0, 0, w, h, true);
        header(t.w.total, 16, 26, w - 15, font(13, 700), look.ink, look.ink);
        String gain = f.signed(f.today());
        float side = Math.max(pen.width(gain, game(22)), pen.width(t.w.today, font(12, 400)));
        text(count, 17, h - 58, fit(count, game(Math.min(76, h * .35f)), w - 52 - side), look.ink);
        right(gain, w - 16, h - 78, game(22), sign(f.today()));
        right(t.w.today, w - 16, h - 60, font(12, 400), look.ink3);
        Figures.Way way = Figures.way(f.total, 0, 0);
        steps(way.part, 20, 18, h - 47, w - 36, 14);
        text(f.number(way.from), 18, h - 15, font(12, 400), look.ink3);
        right(f.wayText(way), w - 16, h - 15, font(12, 400), look.ink3);
        break;
      }
      default: {
        panel();
        header(t.w.total, 15, 23, w - 15, font(13, 400), look.ink, look.ink);
        Figures.Way way = Figures.way(f.total, 0, 0);
        if (h < 215) { // low: the dial on the left, the figure beside it
          float size = Math.min(w * .5f, (h - 48) * 1.72f);
          dial(way, 13, h - 14 - size * .58f, size);
          float x = 13 + size + 12;
          text(count, x, h - 58, fit(count, figure(40), w - x - 14), look.ink);
          today(x, h - 34, 12, w - x - 14);
          break;
        }
        float size = Math.min(w - 40, (h - 106) * 1.72f);
        dial(way, w / 2 - size / 2, 32, size);
        centre(count, w / 2, h - 37, fit(count, figure(44), w - 30), look.ink);
        centreGain("{n} " + t.w.today, f.today(), w / 2, h - 16, 12, look.ink3, w - 30);
      }
    }
  }

  // ---------- pieces ----------

  private static Font game(float size) {
    return Font.of(size, 700).condensed().italic();
  }

  private static boolean flap(char c) {
    return c >= '0' && c <= '9' || c == '≈';
  }

  private static float wide(char c) {
    return flap(c) ? .75f : .24f;
  }

  /**
   * Digits on flaps. @param x left edge, or right edge when `fromRight`; `y` top
   * @return the width used
   */
  private float flaps(String s, float x, float y, float size, float max, boolean fromRight) {
    float units = 0;
    for (int i = 0; i < s.length(); i++) units += wide(s.charAt(i));
    float z = Math.min(size, max / units);
    float width = units * z;
    float at = fromRight ? x - width : x;
    y += (size - z) * .67f;
    Font font = font(z, 700).condensed();
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      float cell = wide(c) * z;
      if (flap(c)) {
        float inside = cell - z * .07f;
        pen.fill(Shape.round(at, y, inside, z * 1.34f, Math.max(2.5f, z * .1f)), look.cell);
        centre(String.valueOf(c), at + inside / 2, y + z * 1.02f, font, look.ink);
        if (z >= 22) pen.fill(Shape.rect(at, y + z * .67f - .5f, inside, 1), look.panel);
      } else if (c != '\u00a0' && c != ' ') {
        centre(String.valueOf(c), at + cell / 2, y + z * 1.02f, font, look.ink);
      }
      at += cell;
    }
    return width;
  }

  private static final String[] DIGITS = {
      "01110100011001110101110011000101110", "00100011000010000100001000010001110", "01110100010000100010001000100011111", "11111000100010000010000011000101110",
      "00010001100101010010111110001000010", "11111100001111000001000011000101110", "00110010001000011110100011000101110", "11111000010001000100010000100001000",
      "01110100011000101110100011000101110", "01110100011000101111000010001001100",
  };
  private static final String ABOUT = "00000010011011000000010011011000000";

  private static String light(char c) {
    return c >= '0' && c <= '9' ? DIGITS[c - '0'] : c == '≈' ? ABOUT : null;
  }

  /** Figures in small lit squares, with the 7 days under them when `week` is given; fills the box. */
  private void led(String s, long[] week, float x, float y, float width, float height, boolean toRight) {
    int need = 0;
    for (int i = 0; i < s.length(); i++) need += light(s.charAt(i)) != null ? 6 : i > 0 && s.charAt(i - 1) != '≈' ? 1 : 0;
    int rows = week == null ? 7 : 15;
    int cols = Math.max(week == null ? 25 : 37, need);
    float cell = Math.min(width / cols, height / rows);
    if (week != null) {
      cols = Math.max(cols, Math.min((int) (width / cell + .01f), 60));
      rows = Math.max(15, Math.min(24, (int) (height / cell + .01f)));
    }
    float left = toRight ? x + width - cols * cell : x;
    float top = y + (height - rows * cell) / 2;
    int[][] on = new int[rows][cols];
    int at = toRight ? cols - need : 0;
    for (int i = 0; i < s.length(); i++) {
      String dots = light(s.charAt(i));
      if (dots == null) {
        if (i > 0 && s.charAt(i - 1) != '≈') at++;
        continue;
      }
      for (int k = 0; k < 35; k++) if (dots.charAt(k) == '1' && at + k % 5 < cols) on[k / 5][at + k % 5] = look.accent;
      at += 6;
    }
    if (week != null) {
      double max = top(week);
      int step = cols / 7;
      for (int i = 0; i < 7; i++) {
        int high = Math.max(1, (int) Math.round(Math.abs(week[i]) / max * (rows - 9)));
        int colour = week[i] > 0 ? look.up : week[i] < 0 ? look.down : look.ink3;
        for (int r = 0; r < high; r++) for (int q = 0; q < step - 1; q++) on[rows - 1 - r][i * step + q + (cols - step * 7 + 1) / 2] = colour;
      }
    }
    Shape unlit = new Shape();
    for (int r = 0; r < rows; r++) {
      for (int q = 0; q < cols; q++) {
        if (on[r][q] == 0) unlit.addRound(left + (q + .22f) * cell, top + (r + .22f) * cell, cell * .56f, cell * .56f, cell * .2f);
        else pen.fill(Shape.round(left + (q + .04f) * cell, top + (r + .04f) * cell, cell * .92f, cell * .92f, cell * .22f), on[r][q]);
      }
    }
    pen.fill(unlit, look.cell);
  }

  /** Rectangle with a bite on both sides where the ticket tears: across (`flat`) or from top to bottom. */
  private static Shape ticket(float x, float y, float width, float height, float cut, boolean flat, float bite) {
    float r = 14;
    Shape s = new Shape().move(x + r, y);
    if (!flat) s.arc(x + cut, y, bite, 180, -180);
    s.arc(x + width - r, y + r, r, -90, 90);
    if (flat) s.arc(x + width, y + cut, bite, -90, -180);
    s.arc(x + width - r, y + height - r, r, 0, 90);
    if (!flat) s.arc(x + cut, y + height, bite, 0, -180);
    s.arc(x + r, y + height - r, r, 90, 90);
    if (flat) s.arc(x, y + cut, bite, 90, -180);
    return s.arc(x + r, y + r, r, 180, 90).close();
  }

  private void dashes(float x0, float y0, float x1, float y1) {
    boolean flat = y0 == y1;
    float length = flat ? x1 - x0 : y1 - y0;
    for (float d = 3; d < length - 4; d += 9) {
      pen.fill(flat ? Shape.rect(x0 + d, y0 - 1, 5, 2) : Shape.rect(x0 - 1, y0 + d, 2, 5), look.ink);
    }
  }

  /** Panel with two cut corners, edged by the accent on top or on the left. */
  private void card(float x, float y, float width, float height, boolean top) {
    float k = Math.min(16, height * .3f);
    pen.fill(Shape.polygon(x, y, x + width - k, y, x + width, y + k, x + width, y + height, x + k, y + height, x, y + height - k), look.panel);
    if (top) pen.fill(Shape.polygon(x, y, x + width - k, y, x + width - k + 3, y + 3, x, y + 3), look.accent);
    else pen.fill(Shape.polygon(x, y, x + 3, y, x + 3, y + height - k + 3, x, y + height - k), look.accent);
  }

  private void hexagon(Figures.Account a, float x, float y) {
    face(a, Shape.polygon(x + 19, y, x + 38, y + 10.5f, x + 38, y + 31.5f, x + 19, y + 42, x, y + 31.5f, x, y + 10.5f), x - 2, y, 42, 42);
  }

  /** Half dial, `size` wide and .58 × `size` high; the needle shows the way to the milestone. */
  private void dial(Figures.Way way, float x, float y, float size) {
    float k = size / 200;
    float cx = x + 100 * k;
    float cy = y + 92 * k;
    for (int i = 0; i <= 30; i++) {
      float part = i / 30f;
      boolean large = i % 5 == 0;
      float cos = (float) Math.cos(Math.PI * (1 - part)) * k;
      float sin = (float) Math.sin(Math.PI * (1 - part)) * k;
      float from = large ? 70 : 77;
      pen.stroke(new Shape().move(cx + 88 * cos, cy - 88 * sin).line(cx + from * cos, cy - from * sin), (large ? 4 : 2.4f) * k,
          part <= way.part ? look.accent : Look.alpha(look.ink3, .55));
    }
    float dx = (float) Math.cos(Math.PI * (1 - way.part)) * k;
    float dy = (float) -Math.sin(Math.PI * (1 - way.part)) * k;
    pen.fill(Shape.polygon(cx + dx * 64, cy + dy * 64, cx - dy * 7, cy + dx * 7, cx + dy * 7, cy - dx * 7), NEEDLE);
    pen.fill(Shape.circle(cx, cy, 9 * k), look.ink);
    Font font = font(Math.max(9, 15 * k), 400);
    centre(f.brief(way.from), cx - 78 * k, cy + 12 * k + font.size * .5f, font, look.ink2);
    centre(f.brief(way.to), cx + 78 * k, cy + 12 * k + font.size * .5f, font, look.ink2);
  }

  /** Ruler with a marker. */
  private void ruler(float part, float x, float y, float width) {
    for (int i = 0; i <= 40; i++) {
      boolean large = i % 10 == 0;
      float tick = large ? 2.5f : 1.5f;
      pen.fill(Shape.rect(x + width * i / 40 - tick / 2, large ? y : y + 5, tick, large ? 12 : 7), i / 40f <= part ? look.accent : Look.alpha(look.ink3, .55));
    }
    float at = x + width * part;
    pen.fill(Shape.polygon(at, y + 11, at + 5, y + 19, at - 5, y + 19), NEEDLE);
  }
}
