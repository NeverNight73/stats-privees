import fr.statsprivees.app.widget.Figures;
import fr.statsprivees.app.widget.Font;
import fr.statsprivees.app.widget.Look;
import fr.statsprivees.app.widget.Pen;
import fr.statsprivees.app.widget.Shape;
import fr.statsprivees.app.widget.Widget;
import java.awt.AlphaComposite;
import java.awt.BasicStroke;
import java.awt.Color;
import java.awt.GradientPaint;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.TexturePaint;
import java.awt.font.TextAttribute;
import java.awt.geom.AffineTransform;
import java.awt.geom.Ellipse2D;
import java.awt.geom.Path2D;
import java.awt.geom.Rectangle2D;
import java.awt.image.BufferedImage;
import java.io.File;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import javax.imageio.ImageIO;

/**
 * Development tool: the home screen widgets drawn on the PC with the app's own code (widget/), with
 * invented accounts, to look at them without a phone.
 * Usage: java WidgetPreview <folder> ["panel=#ffffff,ink=#..." light] [same, dark] [light]
 *        java WidgetPreview res : the images of Android's widget picker (android/res/drawable…)
 *        java WidgetPreview check : every style, size and figure; prints what leaves its frame
 */
public final class WidgetPreview {
  /** Java2D in place of CanvasPen.java. */
  static final class AwtPen implements Pen {
    final BufferedImage image;
    Graphics2D g;
    float scale = 1;
    final Deque<Object[]> layers = new ArrayDeque<>();
    /** Texts drawn: left, top, right, bottom in pixels, then the text. */
    final List<Object[]> texts = new ArrayList<>();
    private static final Map<String, java.awt.Font> FONTS = new ConcurrentHashMap<>();

    AwtPen(int width, int height) {
      image = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
      g = graphics(image);
    }

    static Graphics2D graphics(BufferedImage on) {
      Graphics2D g = on.createGraphics();
      g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
      g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
      g.setRenderingHint(RenderingHints.KEY_FRACTIONALMETRICS, RenderingHints.VALUE_FRACTIONALMETRICS_ON);
      g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
      g.setRenderingHint(RenderingHints.KEY_STROKE_CONTROL, RenderingHints.VALUE_STROKE_PURE);
      return g;
    }

    public void scale(float factor) {
      scale *= factor;
      g.scale(factor, factor);
    }

    static Path2D path(Shape s) {
      Path2D.Float p = new Path2D.Float();
      int n = 0;
      for (int i = 0; i < s.opCount; i++) {
        float[] c = s.xy;
        if (s.ops[i] == Shape.MOVE) p.moveTo(c[n++], c[n++]);
        else if (s.ops[i] == Shape.LINE) p.lineTo(c[n++], c[n++]);
        else if (s.ops[i] == Shape.CURVE) p.curveTo(c[n++], c[n++], c[n++], c[n++], c[n++], c[n++]);
        else p.closePath();
      }
      return p;
    }

    public void fill(Shape s, int argb) {
      g.setPaint(new Color(argb, true));
      g.fill(path(s));
    }

    public void gradient(Shape s, float x0, float y0, int from, float x1, float y1, int to) {
      g.setPaint(new GradientPaint(x0, y0, new Color(from, true), x1, y1, new Color(to, true)));
      g.fill(path(s));
    }

    public void stroke(Shape s, float width, int argb) {
      g.setPaint(new Color(argb, true));
      g.setStroke(new BasicStroke(width, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
      g.draw(path(s));
    }

    static java.awt.Font awt(Font f) {
      // another face for everything (-Dface=Verdana): the texts must fit with any widths
      String family = System.getProperty("face") != null ? System.getProperty("face") : f.condensed ? "Arial Narrow" : f.weight <= 300 ? "Segoe UI Light" : f.weight == 500 ? "Segoe UI Semibold" : f.weight >= 900 ? "Segoe UI Black" : "Segoe UI";
      int style = (f.weight == 700 || f.condensed ? java.awt.Font.BOLD : 0) | (f.italic ? java.awt.Font.ITALIC : 0);
      java.awt.Font base = FONTS.computeIfAbsent(family + style, k -> new java.awt.Font(family, style, 10));
      Map<TextAttribute, Object> a = new HashMap<>();
      a.put(TextAttribute.SIZE, f.size);
      a.put(TextAttribute.TRACKING, f.spacing);
      return base.deriveFont(a);
    }

    public void text(String s, float x, float baseline, Font f, int argb) {
      g.setFont(awt(f));
      if (f.halo) {
        g.setPaint(new Color(0x80000000, true));
        g.drawString(s, x, baseline + 1);
      }
      g.setPaint(new Color(argb, true));
      g.drawString(s, x, baseline);
      texts.add(new Object[] {x * scale, (baseline - f.size * .72f) * scale, (x + width(s, f)) * scale, baseline * scale, s});
    }

    public float width(String s, Font f) {
      return (float) awt(f).getStringBounds(s, new java.awt.font.FontRenderContext(null, true, true)).getWidth();
    }

    public void image(Object picture, float x, float y, float w, float h, Shape s) {
      BufferedImage b = (BufferedImage) picture;
      float k = Math.max(w / b.getWidth(), h / b.getHeight());
      float pw = b.getWidth() * k;
      float ph = b.getHeight() * k;
      g.setPaint(new TexturePaint(b, new Rectangle2D.Float(x + (w - pw) / 2, y + (h - ph) / 2, pw, ph)));
      g.fill(path(s));
    }

    public void begin() {
      BufferedImage layer = new BufferedImage(image.getWidth(), image.getHeight(), BufferedImage.TYPE_INT_ARGB);
      layers.push(new Object[] {g, layer});
      AffineTransform at = g.getTransform();
      g = graphics(layer);
      g.setTransform(at);
    }

    public void end(Shape mask) {
      Object[] top = layers.pop();
      BufferedImage layer = (BufferedImage) top[1];
      BufferedImage cover = new BufferedImage(layer.getWidth(), layer.getHeight(), BufferedImage.TYPE_INT_ARGB);
      Graphics2D c = graphics(cover);
      c.setTransform(g.getTransform());
      c.setPaint(Color.BLACK);
      c.fill(path(mask));
      Graphics2D l = layer.createGraphics();
      l.setComposite(AlphaComposite.DstIn);
      l.drawImage(cover, 0, 0, null);
      g = (Graphics2D) top[0];
      AffineTransform at = g.getTransform();
      g.setTransform(new AffineTransform());
      g.drawImage(layer, 0, 0, null);
      g.setTransform(at);
    }
  }

  static BufferedImage photo(int seed) {
    BufferedImage b = new BufferedImage(176, 176, BufferedImage.TYPE_INT_ARGB);
    Graphics2D g = AwtPen.graphics(b);
    float hue = seed * .17f;
    g.setPaint(new GradientPaint(0, 0, Color.getHSBColor(hue, .45f, .97f), 0, 176, Color.getHSBColor(hue + .08f, .7f, .75f)));
    g.fillRect(0, 0, 176, 176);
    g.setPaint(new Color(255, 255, 255, 200));
    g.fillOval(100 - seed * 11, 22, 38, 38);
    g.setPaint(Color.getHSBColor(hue + .1f, .8f, .4f));
    g.fill(new Ellipse2D.Float(-30, 96, 150, 150));
    g.setPaint(Color.getHSBColor(hue + .12f, .8f, .28f));
    g.fill(new Ellipse2D.Float(70, 112, 170, 150));
    return b;
  }

  static List<Figures.Account> accounts(int count, long factor, boolean pictures, boolean hard) {
    String[] names = {"Studio Nova", "nova.clips", "NovaLive", "nova.bsky", "Nova", "Nova infos"};
    String[] nets = {"youtube", "tiktok", "twitch", "bluesky", "mastodon", "telegram"};
    long[] followers = {128450, 86310, 12940, 4215, 1890, 960};
    long[][] days = {{96, 140, 118, 205, 172, 230, 243}, {210, 340, 280, 515, 460, 590, 475}, {4, -9, -12, 3, -6, -11, -5}, {3, 9, 6, 14, 8, 11, 7}, {1, 0, 3, 2, 0, 4, 2}, {0, 0, 0, 0, 0, 0, 0}};
    List<Figures.Account> list = new ArrayList<>();
    for (int i = 0; i < count; i++) {
      Figures.Account a = new Figures.Account();
      int k = i % 6;
      a.id = nets[k] + "-" + i;
      a.name = hard ? "Une chaîne au nom vraiment très long " + i : names[k];
      a.platform = nets[k];
      a.followers = followers[k] * factor;
      a.approx = hard;
      a.days = new long[161];
      Random r = new Random(i);
      long top = Math.max(1, days[k][5]);
      for (int d = 0; d < 154; d++) a.days[d] = (long) (Math.pow(r.nextDouble(), 1.6) * top * (.35 + d / 200.0)) * factor;
      long gain = 0;
      for (int d = 0; d < 7; d++) {
        a.days[154 + d] = days[k][d] * factor;
        gain += days[k][d] * factor;
      }
      a.gain = hard && i == 1 ? null : (Long) gain;
      if (pictures) a.image = photo(i);
      list.add(a);
    }
    return list;
  }

  static List<Widget.Area> draw(AwtPen pen, Widget.Kind kind, String style, Figures f, Look look, float w, float h, float density) {
    pen.scale(density);
    return Widget.draw(pen, kind, style, f, null, look, w, h);
  }

  static void sheet(File out, Widget.Kind kind, float w, float h, Figures f, Look look) throws Exception {
    float d = 1.5f;
    int cols = kind == Widget.Kind.COUNTER ? 5 : 3;
    int cw = (int) ((w + 24) * d);
    int ch = (int) ((h + 24) * d);
    BufferedImage all = new BufferedImage(cw * cols, ch * ((15 + cols - 1) / cols), BufferedImage.TYPE_INT_RGB);
    Graphics2D g = all.createGraphics();
    g.setPaint(new GradientPaint(0, 0, new Color(0xb56a4a), all.getWidth(), all.getHeight(), new Color(0x35508f)));
    g.fillRect(0, 0, all.getWidth(), all.getHeight());
    int i = 0;
    for (String family : Widget.FAMILIES) {
      for (char s : family.toCharArray()) {
        AwtPen pen = new AwtPen((int) (w * d), (int) (h * d));
        draw(pen, kind, String.valueOf(s), f, look, w, h, d);
        g.drawImage(pen.image, i % cols * cw + (int) (12 * d), i / cols * ch + (int) (12 * d), null);
        i++;
      }
    }
    ImageIO.write(all, "png", out);
  }

  /** What is wrong in a drawing: texts out of the frame or over each other, touch areas out of the frame or missing. */
  static List<String> problems(Widget.Kind kind, List<Object[]> texts, List<Widget.Area> areas, float w, float h, int count) {
    List<String> out = new ArrayList<>();
    for (Object[] t : texts) {
      if ((float) t[0] < -1.5 || (float) t[1] < -1 || (float) t[2] > w + 1 || (float) t[3] > h + 1) out.add("hors cadre « " + t[4] + " »");
    }
    for (int a = 0; a < texts.size(); a++) {
      for (int b = a + 1; b < texts.size(); b++) {
        Object[] p = texts.get(a);
        Object[] q = texts.get(b);
        float x = Math.min((float) p[2], (float) q[2]) - Math.max((float) p[0], (float) q[0]);
        float y = Math.min((float) p[3], (float) q[3]) - Math.max((float) p[1], (float) q[1]);
        if (x > 1.5 && y > 1) out.add("« " + p[4] + " » sur « " + q[4] + " »");
      }
    }
    int rows = 0;
    boolean refresh = false;
    for (Widget.Area a : areas) {
      if (a.x < -.5 || a.y < -.5 || a.x + a.w > w + .5 || a.y + a.h > h + .5 || a.w < 1 || a.h < 1) out.add("zone hors cadre " + a.label);
      if (a.account == null) refresh = true;
      else rows++;
    }
    if (count > 0 && kind == Widget.Kind.LIST && rows < 1) out.add("aucun compte");
    if (count > 0 && kind != Widget.Kind.COUNTER && !refresh) out.add("pas de bouton");
    if (count > 0 && kind == Widget.Kind.COUNTER && rows != 1) out.add("pas de zone");
    return out;
  }

  /** One kind and size, every number of accounts, data and style. @return the problems, one a line */
  private static List<String> check(Widget.Kind kind, float w, float h) {
    Look look = new Look(null, null, true);
    List<String> lines = new ArrayList<>();
    for (int count : new int[] {0, 1, 2, 3, 6, 14}) {
      for (int data = 0; data < 3; data++) {
        Figures f = new Figures(accounts(count, data == 2 ? 9000 : 1, data == 0, data == 2), new Figures.Words(), Locale.FRANCE);
        for (String family : Widget.FAMILIES) {
          for (char s : family.toCharArray()) {
            AwtPen pen = new AwtPen((int) Math.ceil(w), (int) Math.ceil(h));
            List<Widget.Area> areas = draw(pen, kind, String.valueOf(s), f, look, w, h, 1);
            DRAWN.incrementAndGet();
            List<String> found = problems(kind, pen.texts, areas, w, h, count);
            if (!found.isEmpty()) lines.add(kind + " " + s + " " + (int) w + "x" + (int) h + " comptes=" + count + " données=" + data + " : " + found.subList(0, Math.min(3, found.size())));
          }
        }
      }
    }
    return lines;
  }

  private static final AtomicInteger DRAWN = new AtomicInteger();

  static void check() {
    float[][] counters = {{110, 110}, {155, 155}, {169, 169}, {140, 210}, {340, 150}, {180, 400}};
    float[][] wide = {{250, 140}, {300, 150}, {350, 180}, {350, 250}, {350, 480}, {620, 200}, {620, 420}, {190, 420}};
    List<Supplier<List<String>>> work = new ArrayList<>();
    for (Widget.Kind kind : Widget.Kind.values()) {
      for (float[] size : kind == Widget.Kind.COUNTER ? counters : wide) work.add(() -> check(kind, size[0], size[1]));
    }
    List<String> bad = work.parallelStream().map(Supplier::get).flatMap(List::stream).collect(Collectors.toList());
    bad.forEach(System.out::println);
    System.out.println("dessins=" + DRAWN.get() + " problèmes=" + bad.size());
  }

  private static Map<String, String> vars(String[] args, int i) {
    if (args.length <= i || args[i].isEmpty()) return null;
    Map<String, String> out = new HashMap<>();
    for (String p : args[i].split(",")) out.put(p.substring(0, p.indexOf('=')), p.substring(p.indexOf('=') + 1));
    return out;
  }

  /** What the widget picker of Android shows, in both languages. */
  static void pickerImages() throws Exception {
    Figures.Words en = new Figures.Words();
    en.title = "Followers";
    en.read = "read at 2:05 PM";
    en.total = "All my followers";
    en.week = "{n} in 7 days";
    en.today = "today";
    for (boolean english : new boolean[] {false, true}) {
      File dir = new File(english ? "android/res/drawable-en-xhdpi" : "android/res/drawable-xhdpi");
      dir.mkdirs();
      Figures f = new Figures(accounts(3, 1, true, false), english ? en : new Figures.Words(), english ? Locale.US : Locale.FRANCE);
      Object[][] all = {{Widget.Kind.COUNTER, 169f, 169f}, {Widget.Kind.LIST, 340f, 200f}, {Widget.Kind.TOTAL, 340f, 185f}};
      for (Object[] a : all) {
        float w = (Float) a[1];
        float h = (Float) a[2];
        AwtPen pen = new AwtPen((int) w * 2, (int) h * 2);
        draw(pen, (Widget.Kind) a[0], Widget.DEFAULT, f, new Look(null, null, true), w, h, 2);
        ImageIO.write(pen.image, "png", new File(dir, "preview_" + a[0].toString().toLowerCase(Locale.ROOT) + ".png"));
      }
    }
  }

  public static void main(String[] args) throws Exception {
    System.setProperty("java.awt.headless", "true");
    if (args[0].equals("check")) {
      check();
      return;
    }
    if (args[0].equals("res")) {
      pickerImages();
      return;
    }
    File dir = new File(args[0]);
    dir.mkdirs();
    Look look = new Look(vars(args, 1), vars(args, 2), !(args.length > 3 && args[3].equals("light")));
    Figures f = new Figures(accounts(6, 1, true, false), new Figures.Words(), Locale.FRANCE);
    sheet(new File(dir, "compteur.png"), Widget.Kind.COUNTER, 169, 169, f, look);
    sheet(new File(dir, "liste.png"), Widget.Kind.LIST, 340, 200, f, look);
    sheet(new File(dir, "liste-grande.png"), Widget.Kind.LIST, 340, 400, f, look);
    sheet(new File(dir, "total.png"), Widget.Kind.TOTAL, 340, 185, f, look);
  }
}
