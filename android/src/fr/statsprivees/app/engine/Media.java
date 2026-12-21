package fr.statsprivees.app.engine;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import java.util.regex.Pattern;

/**
 * Port of src/media.js, the local image cache: avatars and thumbnails are downloaded once and served
 * from disk, so the dashboard never contacts YouTube/TikTok servers from the page.
 *
 * Every method blocks (disk, and network for cache/download) and touches no shared data: never call
 * cache() or download() while holding the store's lock.
 */
public final class Media {
  private static final Pattern NAME = Pattern.compile("[A-Za-z0-9_-]{1,140}\\.img");
  private static final double DAY = 86400000.0;
  /** Thumbnails/avatars above this are refused: a table of 10 would weigh tens of MB. */
  public static final int MAX_IMAGE_BYTES = 1572864; // 1.5 MB
  private static final Map<String, String> ACCEPT = Collections.singletonMap("accept", "image/avif,image/webp,image/*,*/*;q=0.8");

  /** An image of the cache and its type. */
  public static final class Image {
    public final byte[] buf;
    public final String type;

    Image(byte[] buf, String type) {
      this.buf = buf;
      this.type = type;
    }
  }

  private final File dir;
  private final Net net;

  public Media(File dir, Net net) {
    dir.mkdirs();
    if (!dir.isDirectory()) throw new UncheckedIOException(new IOException("Dossier impossible à créer : " + dir.getPath()));
    this.dir = dir;
    this.net = net;
  }

  /** buf.toString('ascii', from, to): Node drops the high bit of each byte. */
  private static String ascii(byte[] b, int from, int to) {
    StringBuilder s = new StringBuilder(to - from);
    for (int i = from; i < to; i++) s.append((char) (b[i] & 0x7f));
    return s.toString();
  }

  /** Image type from its first bytes, or null. */
  public static String sniffImage(byte[] b) {
    if (b == null || b.length < 12) return null;
    if ((b[0] & 0xff) == 0xff && (b[1] & 0xff) == 0xd8 && (b[2] & 0xff) == 0xff) return "image/jpeg";
    if ((b[0] & 0xff) == 0x89 && b[1] == 0x50 && b[2] == 0x4e && b[3] == 0x47) return "image/png";
    String head = ascii(b, 0, 4);
    if (head.equals("GIF8")) return "image/gif";
    String brand = ascii(b, 8, 12);
    if (head.equals("RIFF") && brand.equals("WEBP")) return "image/webp";
    if (ascii(b, 4, 8).equals("ftyp") && (brand.equals("avif") || brand.equals("avis"))) return "image/avif";
    return null;
  }

  /** SHA-256 in hex. */
  public static String imageHash(byte[] bytes) {
    try {
      StringBuilder s = new StringBuilder(64);
      for (byte b : MessageDigest.getInstance("SHA-256").digest(bytes)) {
        s.append(Character.forDigit((b >> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
      }
      return s.toString();
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }

  /** String(v).replace(/[^\w-]/g, '_'), one "_" per UTF-16 unit like JS. */
  static String clean(Object v) {
    char[] c = Js.string(v).toCharArray();
    for (int i = 0; i < c.length; i++) {
      char x = c[i];
      if (!((x >= 'a' && x <= 'z') || (x >= 'A' && x <= 'Z') || (x >= '0' && x <= '9') || x == '_' || x == '-')) c[i] = '_';
    }
    return new String(c);
  }

  private static String base(Object key) {
    return Js.slice(clean(key), 136);
  }

  public String fileFor(Object key) {
    return base(key) + ".img";
  }

  private static byte[] readAll(File f) throws IOException {
    InputStream in = new FileInputStream(f);
    try {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] buf = new byte[16384];
      int n;
      while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
      return out.toByteArray();
    } finally {
      in.close();
    }
  }

  private static final AtomicInteger TEMP = new AtomicInteger();

  /**
   * Written aside then renamed: a screen reading the image meanwhile, or Android killing the app, never
   * sees or leaves half an image (which would then be kept as the good one).
   */
  private static void write(File f, byte[] body) throws IOException {
    File tmp = new File(f.getParentFile(), "." + TEMP.incrementAndGet() + ".tmp");
    try {
      OutputStream out = new FileOutputStream(tmp);
      try {
        out.write(body);
      } finally {
        out.close();
      }
      if (tmp.renameTo(f)) return;
      // Windows does not rename over an existing file
      if (f.delete() && tmp.renameTo(f)) return;
      throw new IOException("Écriture impossible : " + f.getPath());
    } finally {
      tmp.delete(); // no-op once renamed
    }
  }

  /** The bytes of an image on the web, or null (error, not an image, too big). */
  public byte[] download(Object url) {
    try {
      byte[] body = net.buffer(Js.string(url), ACCEPT).bytes();
      return sniffImage(body) != null && body.length <= MAX_IMAGE_BYTES ? body : null;
    } catch (RuntimeException e) {
      return null;
    }
  }

  /** cache() without an age limit. */
  public String cache(Object url, Object key) {
    return cache(url, key, Double.POSITIVE_INFINITY);
  }

  /**
   * Download `url` under `key` unless a fresh copy exists.
   * @return file name usable at /media/(name), or null.
   */
  public String cache(Object url, Object key, double maxAgeMs) {
    String name = fileFor(key);
    File file = new File(dir, name);
    boolean have = file.exists();
    // An oversized cached image (old full-size TikTok cover) is replaced by a lighter one.
    if (have && Js.now() - file.lastModified() < maxAgeMs && file.length() <= MAX_IMAGE_BYTES) return name;
    if (!Js.truthy(url)) return have ? name : null;
    byte[] body = download(url);
    if (body == null) return have ? name : null;
    try {
      write(file, body);
      return name;
    } catch (IOException e) {
      return have ? name : null;
    }
  }

  /** Store already downloaded bytes under `key`. @return file name, or null. */
  public String save(Object key, byte[] body) {
    String name = fileFor(key);
    try {
      write(new File(dir, name), body);
      return name;
    } catch (IOException e) {
      return null;
    }
  }

  /** The image called `name`, or null. */
  public Image read(Object name) {
    String n = Js.string(name);
    if (!NAME.matcher(n).matches()) return null;
    try {
      byte[] buf = readAll(new File(dir, n));
      String type = sniffImage(buf);
      return new Image(buf, type == null ? "application/octet-stream" : type);
    } catch (IOException e) {
      return null;
    }
  }

  /** Without reading it: called for every video at every reading. */
  public boolean has(Object name) {
    String n = Js.string(name);
    return NAME.matcher(n).matches() && new File(dir, n).exists();
  }

  private String[] files() {
    String[] list = dir.list();
    if (list == null) return new String[0];
    Arrays.sort(list); // File.list promises no order
    return list;
  }

  public void removeByPrefix(Object prefix) {
    removeByPrefix(prefix, Collections.<String>emptyList());
  }

  /**
   * Delete the files whose name starts with `prefix`. `keepFor`: longer prefixes of other owners
   * (account "foo_bar" next to account "foo"): their files are never taken for this one's.
   */
  public void removeByPrefix(Object prefix, Collection<String> keepFor) {
    String safe = base(prefix);
    List<String> others = new ArrayList<>();
    for (String k : keepFor) {
      String p = base(k);
      if (p.length() > safe.length() && p.startsWith(safe)) others.add(p);
    }
    for (String f : files()) if (f.startsWith(safe) && !startsWithAny(f, others)) new File(dir, f).delete();
  }

  private static boolean startsWithAny(String f, List<String> prefixes) {
    for (String p : prefixes) if (f.startsWith(p)) return true;
    return false;
  }

  /** removeOrphans() with the default age: one day. */
  public int removeOrphans(Set<?> keep, Collection<String> keepPrefixes, BooleanSupplier abort) {
    return removeOrphans(keep, keepPrefixes, DAY, abort);
  }

  /**
   * Delete video thumbnails nothing refers to any more. Avatars and unknown files are left alone,
   * as is anything younger than `minAgeMs` or of unknown age.
   * @param keep referenced file names
   * @param keepPrefixes keys whose files are all kept (followed videos)
   * @param abort asked before each deletion
   * @return files deleted
   */
  public int removeOrphans(Set<?> keep, Collection<String> keepPrefixes, double minAgeMs, BooleanSupplier abort) {
    int removed = 0;
    for (String f : files()) {
      if (!NAME.matcher(f).matches() || !(f.contains("_v_") || f.startsWith("watch_")) || keep.contains(f)) continue;
      boolean followed = false;
      for (String p : keepPrefixes) {
        String b = base(p);
        if (f.equals(b + ".img") || f.startsWith(b + "_")) followed = true;
      }
      if (followed) continue;
      File file = new File(dir, f);
      long modified = file.lastModified(); // 0 = unknown
      if (!(modified > 0) || !(Js.now() - modified > minAgeMs)) continue;
      if (abort.getAsBoolean()) break;
      if (file.delete()) removed++;
    }
    return removed;
  }
}
