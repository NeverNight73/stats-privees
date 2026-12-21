package fr.statsprivees.app.widget;

import java.util.List;

/** Draws one widget: its kind, its style, its size. The same code runs on the phone and in the previews on the PC. */
public final class Widget {
  private Widget() {}

  public enum Kind { COUNTER, LIST, TOTAL }

  /** The styles by family, in the order they are offered. The letter is what the settings keep. */
  public static final String[] FAMILIES = {"MBJ", "DEN", "AGI", "KHC", "OFL"};
  public static final String DEFAULT = "J";

  /** Part of the widget that answers to a touch, in the size given to draw(). `account` null = refresh. */
  public static final class Area {
    public float x;
    public float y;
    public float w;
    public float h;
    public final String account;
    public final String label;

    Area(float x, float y, float w, float h, String account, String label) {
      this.x = x;
      this.y = y;
      this.w = w;
      this.h = h;
      this.account = account;
      this.label = label;
    }
  }

  static boolean known(String style) {
    if (style == null || style.length() != 1) return false;
    for (String f : FAMILIES) if (f.contains(style)) return true;
    return false;
  }

  /**
   * @param pick account of a counter; null or gone = the biggest
   * @param width,height size in dp
   */
  public static List<Area> draw(Pen pen, Kind kind, String style, Figures figures, String pick, Look look, float width, float height) {
    char s = (known(style) ? style : DEFAULT).charAt(0);
    float scale = scale(kind, s, figures, width, height);
    pen.scale(scale);
    Styles p = "MBJDEN".indexOf(s) >= 0 ? new PlainStyles(pen, figures, look, width / scale, height / scale)
        : "AGIKH".indexOf(s) >= 0 ? new ObjectStyles(pen, figures, look, width / scale, height / scale)
        : new ShapeStyles(pen, figures, look, width / scale, height / scale);
    p.halo = s == 'E';
    if (figures.accounts.isEmpty()) {
      p.empty();
    } else if (kind == Kind.COUNTER) {
      Figures.Account a = figures.accounts.get(0);
      for (Figures.Account x : figures.accounts) if (x.id.equals(pick)) a = x;
      p.counter(s, a);
      p.areas.clear();
      p.open(a, 0, 0, p.w, p.h);
    } else if (kind == Kind.LIST) {
      p.list(s);
    } else {
      p.total(s);
    }
    for (Area a : p.areas) {
      a.x *= scale;
      a.y *= scale;
      a.w *= scale;
      a.h *= scale;
    }
    return p.areas;
  }

  /** Units of the mock-ups to dp. A list prefers to show three accounts rather than large letters. */
  private static float scale(Kind kind, char style, Figures figures, float width, float height) {
    if (kind == Kind.COUNTER) return Math.min(width, height) / 169;
    if (kind == Kind.TOTAL) return Math.min(width / 320, height / 176);
    float most = Math.max(.6f, Math.min(1.25f, width / 330));
    float least = Math.min(most, Math.max(.6f, width / 400));
    float need = Styles.header(style) + Styles.rowMin(style) * Math.min(style == 'C' ? 1 : 3, figures.accounts.size());
    return Math.max(least, Math.min(most, height / need));
  }
}
