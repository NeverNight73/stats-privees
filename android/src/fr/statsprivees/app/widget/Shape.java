package fr.statsprivees.app.widget;

import java.util.Arrays;

/** An outline: moves, lines and cubic curves. Circles and arcs are turned into curves. */
public final class Shape {
  public static final int MOVE = 0;
  public static final int LINE = 1;
  public static final int CURVE = 2;
  public static final int CLOSE = 3;

  public byte[] ops = new byte[16];
  public float[] xy = new float[64];
  public int opCount;
  private int n;
  private float x;
  private float y;

  private Shape add(int op, float... values) {
    if (opCount == ops.length) ops = Arrays.copyOf(ops, opCount * 2);
    if (n + values.length > xy.length) xy = Arrays.copyOf(xy, xy.length * 2);
    ops[opCount++] = (byte) op;
    for (float v : values) xy[n++] = v;
    if (values.length > 0) {
      x = values[values.length - 2];
      y = values[values.length - 1];
    }
    return this;
  }

  public Shape move(float x, float y) {
    return add(MOVE, x, y);
  }

  public Shape line(float x, float y) {
    return add(LINE, x, y);
  }

  public Shape curve(float x1, float y1, float x2, float y2, float x, float y) {
    return add(CURVE, x1, y1, x2, y2, x, y);
  }

  public Shape close() {
    return add(CLOSE);
  }

  /** Arc of a circle; angles in degrees, 0 = right, clockwise. Goes on from the current point, or starts there. */
  public Shape arc(float cx, float cy, float r, float from, float sweep) {
    int steps = Math.max(1, (int) Math.ceil(Math.abs(sweep) / 45));
    double step = Math.toRadians(sweep) / steps;
    double a = Math.toRadians(from);
    double k = 4.0 / 3 * Math.tan(step / 4);
    float sx = (float) (cx + r * Math.cos(a));
    float sy = (float) (cy + r * Math.sin(a));
    if (opCount == 0 || ops[opCount - 1] == CLOSE) move(sx, sy);
    else line(sx, sy);
    for (int i = 0; i < steps; i++) {
      double b = a + step;
      curve((float) (cx + r * (Math.cos(a) - k * Math.sin(a))), (float) (cy + r * (Math.sin(a) + k * Math.cos(a))),
          (float) (cx + r * (Math.cos(b) + k * Math.sin(b))), (float) (cy + r * (Math.sin(b) - k * Math.cos(b))),
          (float) (cx + r * Math.cos(b)), (float) (cy + r * Math.sin(b)));
      a = b;
    }
    return this;
  }

  public static Shape circle(float cx, float cy, float r) {
    return new Shape().arc(cx, cy, r, 0, 360).close();
  }

  public static Shape rect(float x, float y, float w, float h) {
    return new Shape().move(x, y).line(x + w, y).line(x + w, y + h).line(x, y + h).close();
  }

  public static Shape round(float x, float y, float w, float h, float r) {
    return new Shape().addRound(x, y, w, h, r);
  }

  public Shape addRound(float x, float y, float w, float h, float r) {
    float k = Math.max(0, Math.min(r, Math.min(w, h) / 2));
    move(x + k, y).arc(x + w - k, y + k, k, -90, 90).arc(x + w - k, y + h - k, k, 0, 90);
    return arc(x + k, y + h - k, k, 90, 90).arc(x + k, y + k, k, 180, 90).close();
  }

  public static Shape polygon(float... points) {
    Shape s = new Shape().move(points[0], points[1]);
    for (int i = 2; i < points.length; i += 2) s.line(points[i], points[i + 1]);
    return s.close();
  }

  /** left, top, right, bottom of the points. */
  public float[] bounds() {
    float[] b = {Float.MAX_VALUE, Float.MAX_VALUE, -Float.MAX_VALUE, -Float.MAX_VALUE};
    for (int i = 0; i < n; i += 2) {
      b[0] = Math.min(b[0], xy[i]);
      b[1] = Math.min(b[1], xy[i + 1]);
      b[2] = Math.max(b[2], xy[i]);
      b[3] = Math.max(b[3], xy[i + 1]);
    }
    return b;
  }

  /** The same outline, enlarged from the origin then moved. */
  public Shape placed(float dx, float dy, float scale) {
    Shape s = new Shape();
    s.ops = Arrays.copyOf(ops, ops.length);
    s.opCount = opCount;
    s.xy = Arrays.copyOf(xy, xy.length);
    s.n = n;
    for (int i = 0; i < n; i += 2) {
      s.xy[i] = xy[i] * scale + dx;
      s.xy[i + 1] = xy[i + 1] * scale + dy;
    }
    return s;
  }
}
