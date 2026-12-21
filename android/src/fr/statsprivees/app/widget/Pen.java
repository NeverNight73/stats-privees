package fr.statsprivees.app.widget;

/** What a widget is drawn with: Android's Canvas (CanvasPen), or Java2D for the previews on the PC. */
public interface Pen {
  /** Every later measure is multiplied by this. Called once, first. */
  void scale(float factor);

  void fill(Shape shape, int argb);

  void gradient(Shape shape, float x0, float y0, int from, float x1, float y1, int to);

  void stroke(Shape shape, float width, int argb);

  void text(String text, float x, float baseline, Font font, int argb);

  float width(String text, Font font);

  /** `shape` filled with the image, which covers the given box. */
  void image(Object image, float x, float y, float w, float h, Shape shape);

  /** Everything drawn until end() is cut to the shape given there. */
  void begin();

  void end(Shape mask);
}
