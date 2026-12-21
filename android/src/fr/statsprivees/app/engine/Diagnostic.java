package fr.statsprivees.app.engine;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Port of src/diagnostic.js: text of the "diagnostic" file (Réglages), what is needed to understand a
 * problem, without account names, ids or addresses. The phone keeps no journal: that part stays empty.
 */
public final class Diagnostic {
  private Diagnostic() {}

  /** process.platform and process.version, as the phone runtime gave them. */
  public static volatile String platform = "android";
  public static volatile String runtime = "phone";

  private static final String WORD = "A-Za-z0-9_";
  private static final Pattern HOME = Pattern.compile("([A-Za-z]:\\\\Users\\\\|/Users/|/home/)[^\\\\/" + Util.WS + "]+");
  private static final Pattern ID = Pattern.compile("(?<![" + WORD + "])((?i:youtube|tiktok|twitch|bluesky|mastodon|telegram))-[" + WORD + "-]{3,}");
  private static final Pattern HANDLE = Pattern.compile("@[" + WORD + ".-]{2,}");
  private static final Pattern LINK = Pattern.compile("(?i:https?)://(?!127\\.0\\.0\\.1|(?i:localhost))[^" + Util.WS + "]+");
  private static final Pattern IP = Pattern.compile("(?<![" + WORD + "])(?!127\\.)[0-9]{1,3}(\\.[0-9]{1,3}){3}(?![" + WORD + "])");

  /** Removes what identifies the person or the accounts followed. */
  static String redact(Object line) {
    String s = Js.string(line);
    s = HOME.matcher(s).replaceAll("$1***");
    s = ID.matcher(s).replaceAll("$1-***");
    s = HANDLE.matcher(s).replaceAll("@***");
    s = LINK.matcher(s).replaceAll("http://***");
    return IP.matcher(s).replaceAll("*.*.*.*");
  }

  private static int count(List<Object> accounts, String platform) {
    int n = 0;
    for (Object a : accounts) if (platform.equals(Js.get(a, "platform"))) n++;
    return n;
  }

  private static String reader(Map<String, Object> health, String p) {
    Object h = Js.get(health, p);
    Object status = Js.get(h, "status");
    Object message = Js.get(h, "message");
    return p + " : " + (status == null || status == Js.UNDEFINED ? "unknown" : Js.string(status)) + (Js.truthy(message) ? " — " + redact(message) : "");
  }

  /** Under the store's lock. */
  static String text(Store store, String version) {
    List<Object> accounts = store.listAccounts();
    Map<String, Object> settings = store.settings();
    StringBuilder others = new StringBuilder();
    for (String p : new String[] {"twitch", "bluesky", "mastodon", "telegram"}) if (count(accounts, p) > 0) others.append(", ").append(count(accounts, p)).append(' ').append(p);
    List<String> lines = new ArrayList<>();
    lines.add("Statistique Réseaux — diagnostic du " + Js.nowIso());
    lines.add("Version " + version + " · " + platform + " · Node " + runtime);
    lines.add("");
    lines.add("Comptes : " + count(accounts, "youtube") + " YouTube, " + count(accounts, "tiktok") + " TikTok" + others + " · vidéos suivies : " + store.watchList().size());
    lines.add("Relevés toutes les " + Js.string(settings.get("autoRefreshHours")) + " h · historique conservé : " + (Js.truthy(settings.get("keepDays")) ? Js.string(settings.get("keepDays")) + " j" : "tout"));
    lines.add("Lecteur " + reader(store.health(), "youtube"));
    lines.add("Lecteur " + reader(store.health(), "tiktok"));
    StringBuilder errors = new StringBuilder();
    for (Object a : accounts) {
      Object e = Js.get(a, "lastError");
      if (Js.truthy(e)) errors.append("\n  ").append(Js.string(Js.get(a, "platform"))).append(" (").append(Js.string(Js.get(e, "at"))).append(") : ").append(redact(Js.get(e, "message")));
    }
    lines.add(errors.length() > 0 ? "Dernières erreurs :" + errors : "Aucune erreur sur les comptes.");
    lines.add("");
    lines.add("--- Fin du journal (100 lignes) ---");
    lines.add("");
    StringBuilder out = new StringBuilder();
    for (int i = 0; i < lines.size(); i++) out.append(i == 0 ? "" : "\r\n").append(lines.get(i));
    return out.toString();
  }
}
