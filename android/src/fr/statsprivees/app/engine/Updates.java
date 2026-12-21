package fr.statsprivees.app.engine;

import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Port of src/update.js: is there a newer Statistique Réseaux? Asks GitHub for the latest published
 * release; nothing about the user is sent. The download stays manual: the app only shows the link.
 */
public final class Updates {
  private static final String REPO = "NeverNight73/stats-privees";
  private static final String LATEST = "https://api.github.com/repos/" + REPO + "/releases/latest";
  private static final String DOWNLOADS = "https://github.com/" + REPO + "/releases/";
  private static final long TTL = 6 * 3600000L;
  private static final Pattern TAG = Pattern.compile("v?([0-9]+\\.[0-9]+\\.[0-9]+)");
  private static final Pattern NUMBER = Pattern.compile("[0-9]+");

  private final Net net;
  private final String current;
  private final Log log;
  private Map<String, Object> cache;
  private long at;

  public Updates(Net net, String current, Log log) {
    this.net = net;
    this.current = current;
    this.log = log == null ? Log.NONE : log;
  }

  private static double part(String[] parts, int i) {
    if (i >= parts.length) return 0;
    Matcher m = NUMBER.matcher(parts[i]);
    return m.lookingAt() ? Double.parseDouble(m.group()) : 0;
  }

  /** True when version a ("1.10.0") is higher than b ("1.9.2"). */
  static boolean isNewer(String a, String b) {
    String[] x = a.split("\\.", -1);
    String[] y = b.split("\\.", -1);
    for (int i = 0; i < 3; i++) if (part(x, i) != part(y, i)) return part(x, i) > part(y, i);
    return false;
  }

  private static String ours(Object url) {
    return url instanceof String && ((String) url).startsWith(DOWNLOADS) ? (String) url : null;
  }

  private static String asset(Object release, String name) {
    List<Object> assets = Js.arr(Js.get(release, "assets"));
    if (assets != null) for (Object a : assets) if (name.equals(Js.get(a, "name"))) return ours(Js.get(a, "browser_download_url"));
    return null;
  }

  /** {version, page, exe, apk} when the release is newer; only links of this repository are kept. */
  static Map<String, Object> parseRelease(Object release, String current) {
    Object tag = Js.get(release, "tag_name");
    Matcher m = TAG.matcher(tag instanceof String ? (String) tag : "");
    if (!m.matches() || Js.truthy(Js.get(release, "draft")) || Js.truthy(Js.get(release, "prerelease")) || !isNewer(m.group(1), current)) return null;
    String page = ours(Js.get(release, "html_url"));
    return Js.obj("version", m.group(1), "page", page != null ? page : DOWNLOADS + "latest", "exe", asset(release, "StatsPrivees.exe"), "apk", asset(release, "StatsPrivees.apk"));
  }

  /** The newer release or null; asks GitHub at most every 6 h, never throws. Blocks: no lock held. */
  public Map<String, Object> check() {
    synchronized (this) {
      if (at != 0 && Js.now() - at < TTL) return cache;
      at = Js.now();
    }
    Map<String, Object> found;
    try {
      found = parseRelease(Json.parse(net.text(LATEST, Collections.singletonMap("accept", "application/vnd.github+json")).text()), current);
    } catch (RuntimeException e) {
      log.warn("[update] " + e.getMessage()); // offline or no release yet: try again later
      synchronized (this) {
        return cache;
      }
    }
    synchronized (this) {
      cache = found;
      return cache;
    }
  }
}
