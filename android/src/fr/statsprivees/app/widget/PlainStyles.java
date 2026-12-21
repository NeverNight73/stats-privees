package fr.statsprivees.app.widget;

/** M Minimal, B Affiche, J Dégradé; D Photo découpée, E Sans fond, N Verre. */
final class PlainStyles extends Styles {
  private static final int WHITE = 0xFFFFFFFF;

  PlainStyles(Pen pen, Figures f, Look look, float w, float h) {
    super(pen, f, look, w, h);
  }

  // ---------- one account ----------

  @Override
  void counter(char style, Figures.Account a) {
    String count = f.count(a);
    long[] week = a.week();
    switch (style) {
      case 'M': {
        pen.fill(Shape.round(0, 0, w, h, look.radius), look.panel);
        name(a.name, 16, 30, font(14, 400), look.ink3, w - 32);
        text(count, 14, h - 48, fit(count, minimal(42), w - 28), look.ink);
        text(f.signed(a.gain), 16, h - 22, fit(f.signed(a.gain), font(19, 400), w - 32), sign(a.gain));
        break;
      }
      case 'B': {
        pen.begin();
        pen.fill(Shape.rect(0, 0, w, h), look.fill);
        shade(week, 0, h - 88, w, 88);
        pen.end(Shape.round(0, 0, w, h, look.radius));
        avatar(a, 15, 15, 38, look.on, look.fill, look.on);
        name(a.name, 65, 39, font(13, 700), look.on, w - 79);
        text(count, 14, h - 44, fit(count, poster(44), w - 28), look.on);
        float end = chip(f.signed(a.gain), 14, h - 19, look.on, look.fill);
        String rest = a.gain == null ? f.week(null) : t.w.week.replace("{n}", "").trim();
        float x = a.gain == null ? 14 : end + 6;
        text(rest, x, h - 19, fit(rest, font(12, 400), w - x - 12), look.on);
        break;
      }
      case 'J': {
        gradient();
        avatar(a, 15, 15, 30, look.on, look.on, look.fill);
        name(a.name, 56, 35, font(13, 700), look.on, w - 70);
        soft(week, 14, 62, w - 28, h - 132, 3);
        text(count, 14, h - 37, fit(count, figure(30), w - 28), look.on);
        text(f.week(a.gain), 14, h - 17, fit(f.week(a.gain), font(12, 500), w - 28), look.on);
        break;
      }
      case 'D': {
        float cut = h * .5f;
        pen.begin();
        pen.fill(Shape.rect(0, 0, w, h), look.panel);
        photo(a, 0, 0, w, cut);
        slice(week, 0, h * .29f, w, cut - 4 - h * .29f, h);
        pen.end(Shape.round(0, 0, w, h, look.radius));
        network(a.platform, 13, h - 80, 14, look.ink2);
        name(a.name, 32, h - 68.5f, font(13, 400), look.ink2, w - 45);
        text(count, 13, h - 34, fit(count, figure(31), w - 26), look.ink);
        week(a, 13, h - 14, w - 26);
        break;
      }
      case 'E': {
        network(a.platform, 4, 11, 15, WHITE);
        name(a.name, 25, 23.5f, font(13, 700), WHITE, w - 30);
        text(count, 3, 71, fit(count, thin(46), w - 8), WHITE);
        text(f.week(a.gain), 4, 92, fit(f.week(a.gain), font(12, 700), w - 8), WHITE);
        wire(week, 5, 108, w - 14, h - 122, false);
        break;
      }
      default: {
        glass();
        avatar(a, 13, 13, 28, 0, look.panel, look.ink);
        name(a.name, 51, 32, font(13, 700), look.ink, w - 63);
        text(count, 13, 78, fit(count, figure(31), w - 26), look.ink);
        text(f.week(a.gain), 13, 98, fit(f.week(a.gain), font(12, 700), w - 26), look.ink);
        area(week, 1, h - 48, w - 2, 40, h - 1);
        pen.end(Shape.round(0, 0, w, h, 20));
        glassEdge();
      }
    }
  }

  // ---------- list ----------

  @Override
  void list(char style) {
    int n;
    switch (style) {
      case 'M': {
        pen.fill(Shape.round(0, 0, w, h, look.radius), look.panel);
        n = rows(h - 44, rowMin(style), 0);
        for (int i = 0; i < n; i++) {
          Figures.Account a = f.accounts.get(i);
          float base = 6 + i * rowHeight + rowHeight / 2 + 8;
          Font figure = fit(f.count(a), minimal(25), w * .38f);
          float left = w - 18 - Math.max(98, pen.width(f.count(a), figure));
          right(f.count(a), w - 18, base, figure, look.ink);
          Font small = font(14, 400);
          float gain = left - 12 - pen.width(f.signed(a.gain), small);
          text(f.signed(a.gain), gain, base, small, sign(a.gain));
          name(a.name, 18, base, font(15, 400), look.ink, gain - 28);
          open(a, 0, 6 + i * rowHeight, w, rowHeight);
        }
        header(t.capital(t.w.read), 18, h - 22, w - 18, font(12, 400), look.ink3, look.ink);
        break;
      }
      case 'B': {
        n = rows(h - 42, rowMin(style), 0);
        pen.begin();
        pen.fill(Shape.rect(0, 0, w, h), look.fill);
        for (int i = 0; i < n; i++) shade(f.accounts.get(i).week(), 0, 42 + i * rowHeight, w, rowHeight);
        pen.end(Shape.round(0, 0, w, h, look.radius));
        header(t.read(), 15, 21, w - 14, font(13, 400), look.on, look.on);
        for (int i = 0; i < n; i++) {
          Figures.Account a = f.accounts.get(i);
          float y = 42 + i * rowHeight;
          float c = y + rowHeight / 2;
          rule(0, y, w, Look.alpha(look.on, .28));
          avatar(a, 15, c - 17, 34, look.on, look.fill, look.on);
          Font figure = fit(f.count(a), poster(23), w * .34f);
          right(f.count(a), w - 14, c + 8, figure, look.on);
          float left = w - 14 - Math.max(86, pen.width(f.count(a), figure));
          float chip = left - 10 - (a.gain == null ? 0 : pen.width(f.signed(a.gain), font(12, 700)) + 16);
          chip(f.signed(a.gain), chip, c + 4.5f, look.on, look.fill);
          name(a.name, 61, c + 4.5f, font(13, 700), look.on, chip - 69);
          open(a, 0, y, w, rowHeight);
        }
        break;
      }
      case 'J': {
        gradient();
        header(t.read(), 15, 22, w - 15, font(13, 400), look.on, look.on);
        n = rows(h - 46, rowMin(style), 0);
        for (int i = 0; i < n; i++) {
          Figures.Account a = f.accounts.get(i);
          float y = 40 + i * rowHeight;
          float c = y + rowHeight / 2;
          avatar(a, 14, c - 18, 36, look.on, look.on, look.fill);
          float left = row(a, y, c, 62, 22, look.on);
          soft(a.week(), left, c - 9, 56, 18, 2);
        }
        break;
      }
      case 'D': {
        n = rows(h - 42, rowMin(style), 0);
        pen.begin();
        pen.fill(Shape.rect(0, 0, w, h), look.panel);
        for (int i = 0; i < n; i++) {
          Figures.Account a = f.accounts.get(i);
          float y = 42 + i * rowHeight;
          photo(a, 0, y, 92, rowHeight);
          slice(a.week(), 0, y + rowHeight * .5f, 92, rowHeight * .42f, y + rowHeight);
        }
        for (int i = 0; i < n; i++) rule(0, 42 + i * rowHeight, w, look.rule);
        pen.end(Shape.round(0, 0, w, h, look.radius));
        header(t.read(), 15, 21, w - 15, font(13, 400), look.ink3, look.ink);
        for (int i = 0; i < n; i++) {
          Figures.Account a = f.accounts.get(i);
          float y = 42 + i * rowHeight;
          float c = y + rowHeight / 2;
          Font figure = fit(f.count(a), figure(22), w * .36f);
          right(f.count(a), w - 15, c + 8, figure, look.ink);
          float room = w - 15 - pen.width(f.count(a), figure) - 116;
          name(a.name, 104, c - 3.5f, font(13, 500), look.ink, room);
          network(a.platform, 104, c + 3.5f, 12, look.ink3);
          text(f.signed(a.gain), 121, c + 14, fit(f.signed(a.gain), font(12, 700), room - 17), sign(a.gain));
          open(a, 0, y, w, rowHeight);
        }
        break;
      }
      case 'E': {
        header(t.read(), 5, 20, w - 5, font(13, 500), WHITE, WHITE);
        n = rows(h - 42, rowMin(style), 0);
        for (int i = 0; i < n; i++) {
          Figures.Account a = f.accounts.get(i);
          float y = 38 + i * rowHeight;
          float c = y + rowHeight / 2;
          network(a.platform, 5, c - 10, 20, WHITE);
          Font figure = fit(f.count(a), thin(28), w * .36f);
          right(f.count(a), w - 5, c + 10, figure, WHITE);
          float left = w - 5 - Math.max(98, pen.width(f.count(a), figure)) - 76;
          wire(a.week(), left + 5, c - 9, 56, 18, false);
          name(a.name, 36, c - 3, font(13, 700), WHITE, left - 42);
          text(f.signed(a.gain), 36, c + 14, font(12, 500), WHITE);
          open(a, 0, y, w, rowHeight);
        }
        break;
      }
      default: {
        glass();
        n = rows(h - 46, rowMin(style), 0);
        for (int i = 0; i < n; i++) {
          Figures.Account a = f.accounts.get(i);
          float y = 42 + i * rowHeight;
          float c = y + rowHeight / 2;
          rule(14, y, w - 28, Look.alpha(look.ink, .18));
          avatar(a, 14, c - 17, 34);
          float left = row(a, y, c, 59, 21, look.ink);
          area(a.week(), left, c - 12, 54, 22, c + 13);
        }
        pen.end(Shape.round(0, 0, w, h, 20));
        glassEdge();
        header(t.read(), 14, 21, w - 14, font(13, 500), look.ink, look.ink);
      }
    }
  }

  /** Name, gain and figure of a row. @return left of the room kept for a curve */
  private float row(Figures.Account a, float y, float c, float x, float size, int colour) {
    Font figure = fit(f.count(a), figure(size), w * .34f);
    right(f.count(a), w - 15, c + size * .35f, figure, colour);
    float left = w - 15 - Math.max(80, pen.width(f.count(a), figure)) - 68;
    name(a.name, x, c - 3.5f, font(13, 700), colour, left - x - 8);
    text(f.signed(a.gain), x, c + 13.5f, font(12, 500), colour);
    open(a, 0, y, w, rowHeight);
    return left;
  }

  // ---------- total ----------

  @Override
  void total(char style) {
    String count = f.totalText();
    long[] week = Figures.last(f.totalDays, 7);
    String gain = f.signed(f.today());
    String today = gain + " " + t.w.today;
    switch (style) {
      case 'M': {
        pen.fill(Shape.round(0, 0, w, h, look.radius), look.panel);
        header(t.w.total, 18, 26, w - 18, font(14, 400), look.ink3, look.ink);
        text(count, 14, h / 2 + 32, fit(count, minimal(Math.min(110, h * .46f)), w - 32), look.ink);
        text(gain, 18, h - 24, font(19, 400), sign(f.today()));
        break;
      }
      case 'B': {
        pen.begin();
        pen.fill(Shape.rect(0, 0, w, h), look.fill);
        shade(week, 0, h * .4f, w, h * .6f);
        pen.end(Shape.round(0, 0, w, h, look.radius));
        header(t.w.total, 15, 25, w - 14, font(13, 700), look.on, look.on);
        text(count, 14, h - 52, fit(count, poster(72), w - 28), look.on);
        float end = chip(gain, 14, h - 20, look.on, look.fill);
        String rest = t.w.today + ", " + f.totalCount + " " + (f.totalCount > 1 ? t.w.accounts : t.w.account);
        text(rest, end + 6, h - 20, fit(rest, font(12, 400), w - end - 20), look.on);
        break;
      }
      case 'J': {
        gradient();
        header(t.w.total, 16, 26, w - 15, font(13, 700), look.on, look.on);
        text(count, 15, 82, fit(count, figure(50), w - 32), look.on);
        text(today, 16, 106, fit(today, font(14, 500), w - 32), look.on);
        soft(week, 15, 124, w - 30, h - 142, 3.5f);
        break;
      }
      case 'D': {
        int n = Math.min(6, f.mine.size());
        pen.begin();
        pen.fill(Shape.rect(0, 0, w, h), look.panel);
        float cell = (w - 2 * (n - 1)) / n;
        float base = h - 96;
        for (int i = 0; i < n; i++) photo(f.mine.get(i), i * (cell + 2), 0, cell, base);
        slice(week, 0, base * .55f, w, base * .42f, h);
        pen.end(Shape.round(0, 0, w, h, look.radius));
        header(t.w.total, 15, h - 80, w - 14, font(13, 400), look.ink3, look.ink);
        text(count, 14, h - 34, fit(count, figure(44), w - 28), look.ink);
        today(15, h - 14, 12, w - 30);
        break;
      }
      case 'E': {
        header(t.w.total, 5, 20, w - 5, font(13, 700), WHITE, WHITE);
        text(count, 3, 98, fit(count, thin(78), w - 10), WHITE);
        text(today, 5, 122, fit(today, font(14, 700), w - 10), WHITE);
        wire(week, 8, 136, w - 18, h - 148, true);
        break;
      }
      default: {
        glass();
        header(t.w.total, 16, 25, w - 14, font(13, 700), look.ink, look.ink);
        text(count, 15, 82, fit(count, figure(50), w - 32), look.ink);
        text(today, 16, 106, fit(today, font(14, 700), w - 32), look.ink);
        area(week, 1, 122, w - 2, h - 134, h - 1);
        pen.end(Shape.round(0, 0, w, h, 20));
        glassEdge();
      }
    }
  }

  // ---------- pieces ----------

  private static Font minimal(float size) {
    return Font.of(size, 500).spacing(-.045f);
  }

  private static Font poster(float size) {
    return Font.of(size, 900).spacing(-.03f);
  }

  private static Font thin(float size) {
    return Font.of(size, 300).spacing(-.03f);
  }

  private void gradient() {
    pen.gradient(Shape.round(0, 0, w, h, 26), 0, 0, look.fill, w, h, look.second);
  }

  /** Large pale shape of the curve. */
  private void shade(long[] week, float x, float y, float width, float height) {
    pen.fill(under(points(week, x, y + height * .1f, width, height * .72f), y + height), Look.alpha(look.on, .15));
  }

  private void soft(long[] week, float x, float y, float width, float height, float thick) {
    float[] q = points(week, x, y, width - thick, height);
    pen.stroke(soft(q), thick, look.on);
    float ex = q[q.length - 2];
    float ey = q[q.length - 1];
    pen.fill(Shape.circle(ex, ey, thick + 3), Look.alpha(look.on, .3));
    pen.fill(Shape.circle(ex, ey, thick + .5f), look.on);
  }

  private void photo(Figures.Account a, float x, float y, float width, float height) {
    Shape s = Shape.rect(x, y, width, height);
    if (a.image != null) {
      pen.image(a.image, x, y, width, height, s);
      return;
    }
    // no picture: the network's colour and its large sign
    int c = Glyphs.colour(a.platform);
    pen.gradient(s, x, y, Look.mix(c, WHITE, .35), x + width, y + height, c);
    float size = Math.min(width, height) * .62f;
    network(a.platform, x + (width - size) / 2, y + height * .4f - size / 2, size, 0x99FFFFFF);
  }

  /** The panel rises over the photo, along the curve. */
  private void slice(long[] week, float x, float y, float width, float height, float bottom) {
    float[] q = points(week, x, y, width, height);
    pen.fill(under(q, bottom), look.panel);
    pen.stroke(curve(q), 2.6f, look.accent);
  }

  private void wire(long[] week, float x, float y, float width, float height, boolean dots) {
    float[] q = points(week, x, y, width, height);
    Shape s = curve(q);
    pen.stroke(s, 5, 0x66000000);
    pen.stroke(s, 2.5f, look.glow);
    if (dots) for (int i = 0; i < q.length - 2; i += 2) pen.fill(Shape.circle(q[i], q[i + 1], 2.6f), look.glow);
    float ex = q[q.length - 2];
    float ey = q[q.length - 1];
    pen.fill(Shape.circle(ex, ey, 6.2f), look.glow);
    pen.fill(Shape.circle(ex, ey, 3.8f), WHITE);
  }

  /** Android cannot blur what is behind a widget: the panel lets it show through. */
  private void glass() {
    pen.begin();
    pen.fill(Shape.rect(0, 0, w, h), Look.alpha(look.panel, .74));
  }

  private void glassEdge() {
    pen.stroke(Shape.round(.5f, .5f, w - 1, h - 1, 19.5f), 1, 0x59FFFFFF);
  }

  private void area(long[] week, float x, float y, float width, float height, float bottom) {
    float[] q = points(week, x, y, width, height);
    pen.fill(under(q, bottom), Look.alpha(look.accent, .28));
    pen.stroke(curve(q), 2.5f, look.accent);
  }
}
