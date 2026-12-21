package fr.statsprivees.app.widget;

/** One family of styles: each letter is drawn as a counter, a list and a total. */
abstract class Styles extends Painter {
  Styles(Pen pen, Figures f, Look look, float w, float h) {
    super(pen, f, look, w, h);
  }

  abstract void counter(char style, Figures.Account a);

  abstract void list(char style);

  abstract void total(char style);

  /** Height used around the rows of a list. */
  static float header(char style) {
    switch (style) {
      case 'M': return 44;
      case 'C': return 54;
      case 'F': case 'O': return 44;
      case 'G': return 44;
      case 'K': return 48;
      default: return 48;
    }
  }

  /** Smallest height of a row. */
  static float rowMin(char style) {
    switch (style) {
      case 'M': return 40;
      case 'H': return 66;
      case 'C': return 116;
      case 'O': return 66;
      case 'G': case 'F': return 55;
      case 'K': return 56;
      default: return 50;
    }
  }
}
