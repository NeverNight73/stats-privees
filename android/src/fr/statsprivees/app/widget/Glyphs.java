package fr.statsprivees.app.widget;

import java.util.HashMap;
import java.util.Map;

/** The networks' pictograms of public/app.js, on a 24 × 24 square, and the refresh arrow. */
final class Glyphs {
  private Glyphs() {}

  static final class Glyph {
    final Shape lines;
    final Shape filled;

    Glyph(Shape lines, Shape filled) {
      this.lines = lines;
      this.filled = filled;
    }
  }

  static final Glyph REFRESH = new Glyph(new Shape().arc(12.4f, 12, 8, 38, 315).move(20, 5).line(20, 11).line(14, 11), null);
  private static final Map<String, Glyph> NETWORKS = new HashMap<>();
  private static final Map<String, Integer> COLOURS = new HashMap<>();
  private static final Map<String, String> NAMES = new HashMap<>();

  private static void network(String id, String name, int colour, Shape lines, Shape filled) {
    NETWORKS.put(id, new Glyph(lines, filled));
    COLOURS.put(id, colour);
    NAMES.put(id, name);
  }

  static {
    network("youtube", "YouTube", 0xFFC4231D, Shape.round(3, 5, 18, 14, 3.5f), Shape.polygon(10.2f, 9.3f, 10.2f, 14.7f, 14.8f, 12));
    network("tiktok", "TikTok", 0xFF0B737B,
        new Shape().move(13.5f, 3.5f).line(13.5f, 14.5f).arc(9.75f, 14.5f, 3.75f, 0, 270).move(13.5f, 3.5f).curve(13.9f, 6.2f, 15.8f, 8.1f, 18.5f, 8.4f), null);
    Shape waves = new Shape();
    for (float r : new float[] {6, 10}) {
      Shape right = new Shape().arc(12, 12, r, -45, 90);
      Shape left = new Shape().arc(12, 12, r, 135, 90);
      waves = join(join(waves, right), left);
    }
    network("twitch", "Twitch", 0xFF7A3FD0, waves, Shape.circle(12, 12, 2.4f));
    network("bluesky", "Bluesky", 0xFF1568C9, new Shape().move(7, 18.5f).line(17, 18.5f).curve(19.2f, 18.5f, 21, 16.7f, 21, 14.5f)
        .curve(21, 12.5f, 19.5f, 10.8f, 17.6f, 10.55f).curve(17.2f, 7.8f, 14.9f, 5.7f, 12.1f, 5.7f).curve(9.8f, 5.7f, 7.8f, 7.3f, 7.1f, 9.5f)
        .curve(4.6f, 9.5f, 2.6f, 11.5f, 2.6f, 14).curve(2.6f, 16.5f, 4.5f, 18.5f, 7, 18.5f).close(), null);
    network("mastodon", "Mastodon", 0xFF5A4BC4, join(join(join(Shape.circle(12, 5.5f, 2.5f), Shape.circle(5.5f, 17.5f, 2.5f)), Shape.circle(18.5f, 17.5f, 2.5f)),
        new Shape().move(10.8f, 7.7f).line(6.7f, 15.3f).move(13.2f, 7.7f).line(17.3f, 15.3f).move(8, 17.5f).line(16, 17.5f)), null);
    network("telegram", "Telegram", 0xFF1A729F,
        new Shape().move(21, 4).line(3, 11).line(9, 13.5f).line(11.5f, 20).line(14.5f, 15.5f).line(19, 19).close().move(9, 13.5f).line(21, 4), null);
  }

  private static Shape join(Shape a, Shape b) {
    int n = 0;
    for (int i = 0; i < b.opCount; i++) {
      float[] p = b.xy;
      if (b.ops[i] == Shape.MOVE) {
        a.move(p[n], p[n + 1]);
        n += 2;
      } else if (b.ops[i] == Shape.LINE) {
        a.line(p[n], p[n + 1]);
        n += 2;
      } else if (b.ops[i] == Shape.CURVE) {
        a.curve(p[n], p[n + 1], p[n + 2], p[n + 3], p[n + 4], p[n + 5]);
        n += 6;
      } else {
        a.close();
      }
    }
    return a;
  }

  static Glyph of(String platform) {
    Glyph g = NETWORKS.get(platform);
    return g == null ? NETWORKS.get("youtube") : g;
  }

  static int colour(String platform) {
    Integer c = COLOURS.get(platform);
    return c == null ? 0xFF4B5563 : c;
  }

  static String name(String platform) {
    String n = NAMES.get(platform);
    return n == null ? platform : n;
  }
}
