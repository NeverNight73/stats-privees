package fr.statsprivees.app.widget;

/** Size and look of a text, with the fonts every Android has. */
public final class Font {
  public final float size;
  /** 300, 400, 500, 700 or 900. */
  public final int weight;
  public final boolean condensed;
  public final boolean italic;
  /** Added between letters, as a part of the size. */
  public final float spacing;
  /** Dark halo, for a text laid straight on the wallpaper. */
  public final boolean halo;

  private Font(float size, int weight, boolean condensed, boolean italic, float spacing, boolean halo) {
    this.size = size;
    this.weight = weight;
    this.condensed = condensed;
    this.italic = italic;
    this.spacing = spacing;
    this.halo = halo;
  }

  public static Font of(float size, int weight) {
    return new Font(size, weight, false, false, 0, false);
  }

  public Font condensed() {
    return new Font(size, weight, true, italic, spacing, halo);
  }

  public Font italic() {
    return new Font(size, weight, condensed, true, spacing, halo);
  }

  public Font spacing(float em) {
    return new Font(size, weight, condensed, italic, em, halo);
  }

  public Font halo() {
    return new Font(size, weight, condensed, italic, spacing, true);
  }

  public Font size(float value) {
    return new Font(value, weight, condensed, italic, spacing, halo);
  }
}
