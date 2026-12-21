package fr.statsprivees.app;

import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.Shader;
import android.graphics.Typeface;

import fr.statsprivees.app.widget.Font;
import fr.statsprivees.app.widget.Pen;
import fr.statsprivees.app.widget.Shape;

import java.util.HashMap;
import java.util.Map;

/** The widgets' Pen on an Android Canvas. One for each drawing. */
final class CanvasPen implements Pen {
  private static final Map<String, Typeface> FACES = new HashMap<>();

  private final Canvas canvas;
  private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
  private final Paint letters = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG | Paint.LINEAR_TEXT_FLAG);

  CanvasPen(Canvas canvas) {
    this.canvas = canvas;
  }

  @Override
  public void scale(float factor) {
    canvas.scale(factor, factor);
  }

  private static Path path(Shape s) {
    Path p = new Path();
    float[] c = s.xy;
    int n = 0;
    for (int i = 0; i < s.opCount; i++) {
      switch (s.ops[i]) {
        case Shape.MOVE:
          p.moveTo(c[n], c[n + 1]);
          n += 2;
          break;
        case Shape.LINE:
          p.lineTo(c[n], c[n + 1]);
          n += 2;
          break;
        case Shape.CURVE:
          p.cubicTo(c[n], c[n + 1], c[n + 2], c[n + 3], c[n + 4], c[n + 5]);
          n += 6;
          break;
        default:
          p.close();
      }
    }
    return p;
  }

  private Paint plain(Paint.Style style, int argb) {
    paint.setShader(null);
    paint.setStyle(style);
    paint.setColor(argb);
    return paint;
  }

  private void shaded(Shape shape, Shader shader) {
    paint.setStyle(Paint.Style.FILL);
    paint.setColor(0xFF000000);
    paint.setShader(shader);
    canvas.drawPath(path(shape), paint);
    paint.setShader(null);
  }

  @Override
  public void fill(Shape shape, int argb) {
    canvas.drawPath(path(shape), plain(Paint.Style.FILL, argb));
  }

  @Override
  public void gradient(Shape shape, float x0, float y0, int from, float x1, float y1, int to) {
    shaded(shape, new LinearGradient(x0, y0, x1, y1, from, to, Shader.TileMode.CLAMP));
  }

  @Override
  public void stroke(Shape shape, float width, int argb) {
    Paint p = plain(Paint.Style.STROKE, argb);
    p.setStrokeWidth(width);
    p.setStrokeCap(Paint.Cap.ROUND);
    p.setStrokeJoin(Paint.Join.ROUND);
    canvas.drawPath(path(shape), p);
  }

  /** The families every Android has. */
  private static synchronized Typeface face(Font f) {
    String family = f.condensed ? "sans-serif-condensed" : f.weight <= 300 ? "sans-serif-light" : f.weight == 500 ? "sans-serif-medium" : f.weight >= 900 ? "sans-serif-black" : "sans-serif";
    int style = (f.weight == 700 ? Typeface.BOLD : 0) | (f.italic ? Typeface.ITALIC : 0);
    String key = family + style;
    Typeface t = FACES.get(key);
    if (t == null) FACES.put(key, t = Typeface.create(family, style));
    return t;
  }

  private Paint letters(Font f) {
    letters.setTypeface(face(f));
    letters.setTextSize(f.size);
    letters.setLetterSpacing(f.spacing);
    return letters;
  }

  @Override
  public void text(String text, float x, float baseline, Font font, int argb) {
    Paint p = letters(font);
    p.setColor(argb);
    if (font.halo) p.setShadowLayer(4, 0, 1, 0x99000000);
    canvas.drawText(text, x, baseline, p);
    p.clearShadowLayer();
  }

  @Override
  public float width(String text, Font font) {
    return letters(font).measureText(text);
  }

  @Override
  public void image(Object image, float x, float y, float w, float h, Shape shape) {
    Bitmap b = (Bitmap) image;
    float k = Math.max(w / b.getWidth(), h / b.getHeight());
    Matrix m = new Matrix();
    m.setScale(k, k);
    m.postTranslate(x + (w - b.getWidth() * k) / 2, y + (h - b.getHeight() * k) / 2);
    BitmapShader shader = new BitmapShader(b, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
    shader.setLocalMatrix(m);
    shaded(shape, shader);
  }

  @Override
  public void begin() {
    canvas.saveLayer(null, null);
  }

  /** The mask is laid on a second layer, which keeps only what it covers: smooth edges, unlike clipPath. */
  @Override
  public void end(Shape mask) {
    Paint keep = new Paint();
    keep.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.DST_IN));
    canvas.saveLayer(null, keep);
    fill(mask, 0xFF000000);
    canvas.restore();
    canvas.restore();
  }
}
