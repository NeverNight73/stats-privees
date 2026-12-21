package fr.statsprivees.app.engine;

import fr.statsprivees.app.engine.Errors.ScrapeError;
import fr.statsprivees.app.engine.Errors.UserError;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * src/social.js: Bluesky, Mastodon and Telegram channels. Followers only, read from public pages and APIs
 * that need no key and no login. Every answer is checked before it reaches the database.
 */
public final class Social {
  private Social() {}

  private static final String BSKY_API = "https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile";
  /** Dotted name, tested on lower case; its length is checked apart (see dotted). */
  private static final Pattern DOTTED = Pattern.compile("(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?");
  private static final Pattern DID = Pattern.compile("did:(?:plc|web):[a-z0-9._:%-]{4,200}");
  private static final Pattern USER = Pattern.compile("[A-Za-z0-9_.-]{1,64}");
  private static final Pattern PRIVATE_HOST = Pattern.compile("(?:^|\\.)(?:localhost|local|internal|lan|home|test|invalid|example)\\z");
  private static final Pattern TG_NAME = Pattern.compile("[A-Za-z][A-Za-z0-9_]{4,31}");
  /** t.me paths that are not channel names (invites, stickers, share links...). */
  private static final Set<String> TG_RESERVED = new HashSet<>(Arrays.asList("joinchat", "addstickers", "addemoji", "addtheme", "share", "proxy", "socks",
      "login", "contact", "setlanguage", "confirmphone", "invoice", "boost", "giftcode"));

  private static final Pattern BSKY_API_HOST = Pattern.compile("public\\.api\\.bsky\\.app");
  private static final Pattern BSKY_CDN_HOST = Pattern.compile("cdn\\.bsky\\.app");
  private static final Pattern BSKY_HOST = Pattern.compile("(?:(?:www|m)\\.)?bsky\\.app");
  private static final Pattern TG_HOST = Pattern.compile("(?:www\\.)?(?:t|telegram)\\.me");
  private static final Pattern TG_IMAGE_HOST = Pattern.compile("(?:.*\\.)?(?:telesco\\.pe|cdn-telegram\\.org)");

  private static boolean dotted(String s, int min) {
    return s.length() >= min && s.length() <= 253 && Util.is(DOTTED, Util.asciiLower(s));
  }

  private static boolean isHandle(String s) {
    return dotted(s, 3);
  }

  private static boolean isDid(String s) {
    return Util.is(DID, Util.asciiLower(s));
  }

  /** A public server name: never an address (its last part starts with a letter), "localhost" or a private suffix of this machine or network. */
  private static boolean isHost(String h) {
    return dotted(h, 4) && !PRIVATE_HOST.matcher(Util.asciiLower(h)).find();
  }

  private static Util.Url urlOf(String s, Pattern hosts, String what) {
    Util.Url url = Util.link(s);
    if (url == null) throw new UserError("Lien " + what + " invalide.");
    if (hosts != null && !Util.is(hosts, url.hostname)) throw new UserError("Ce lien n'est pas un lien " + what + ".");
    return url;
  }

  private static Object count(Object v) {
    return Js.isInteger(v) && Js.d(v) >= 0 && Js.d(v) <= 1e11 ? v : null;
  }

  private static String text(Object v, int n) {
    if (!(v instanceof String)) return null;
    String t = Js.trim((String) v);
    return t.isEmpty() ? null : Js.slice(t, n);
  }

  /** An https address on a given host family (or on any public server name when `hosts` is null). */
  private static String safeUrl(String url, Pattern hosts) {
    Util.Url u = Util.Url.parse(url);
    if (u == null || !u.protocol.equals("https:") || !u.username.isEmpty() || !u.password.isEmpty()) return null;
    return (hosts != null ? Util.is(hosts, u.hostname) : isHost(u.hostname)) ? u.href() : null;
  }

  /**
   * GET through the shared client, then refuse the answer if a redirect ended it outside the
   * expected site (Mastodon: any non-public server name, such as this machine or the local network).
   */
  private static String get(Net net, String url, String accept, Pattern hosts) {
    Net.Reply res = net.text(url, Collections.singletonMap("accept", accept));
    if (res.url != null && !res.url.isEmpty() && safeUrl(res.url, hosts) == null) throw new ScrapeError("Le site a redirigé vers une adresse refusée.");
    return res.text();
  }

  private static final Pattern LINE_TAGS = Pattern.compile("<[bB][rR][" + Util.WS + "]*/?>|</[pP]>");
  private static final Pattern TAGS = Pattern.compile("<[^>]*>");

  private static String stripHtml(Object html) {
    return Js.trim(Util.decodeEntities(TAGS.matcher(LINE_TAGS.matcher(Util.text(html)).replaceAll("\n")).replaceAll("")));
  }

  private static boolean fetchError(RuntimeException e, int status) {
    return e instanceof Net.FetchError && Util.hasStatus(e, status);
  }

  /** The stats of a reading with followers only. */
  private static Map<String, Object> stats(Object followers, Object approx, Object following) {
    return Js.obj("followers", followers, "followersApprox", approx, "views", null, "likes", null, "videos", null, "following", following);
  }

  // ---------- Bluesky ----------

  private static final Pattern BSKY_LINK = Pattern.compile("(?:(?:www|m)\\.)?bsky\\.app/");

  public static Map<String, Object> parseBlueskyInput(Object input) {
    String s = Js.trim(Util.text(input));
    if (s.isEmpty()) throw new UserError("Indique un compte Bluesky (lien ou @pseudo).");
    String name = Util.noAt(s);
    // "bsky.app" alone is a handle (the official account); with a path it is a profile link.
    if (Util.hasHttp(s) || BSKY_LINK.matcher(Util.asciiLower(s)).lookingAt()) {
      List<String> parts = urlOf(s, BSKY_HOST, "Bluesky").parts();
      name = "profile".equals(Util.at(parts, 0)) ? Util.text(Util.at(parts, 1)) : "";
    }
    name = Util.lower(name);
    if (isDid(name)) return Js.obj("kind", "did", "value", name);
    if (!isHandle(name)) throw new UserError("Pseudo Bluesky invalide (exemple : nom.bsky.social).");
    return Js.obj("kind", "handle", "value", name);
  }

  public static Map<String, Object> fetchBluesky(Object input, Net net) {
    Map<String, Object> ref = input instanceof String ? parseBlueskyInput(input) : Js.map(input);
    Object d;
    try {
      d = Json.parse(get(net, BSKY_API + "?actor=" + Util.encodeURIComponent(Util.prop(ref, "value")), "application/json", BSKY_API_HOST));
    } catch (Json.ParseException err) {
      throw new ScrapeError("Réponse de Bluesky illisible.");
    } catch (RuntimeException err) {
      if (fetchError(err, 400) || fetchError(err, 404)) throw new UserError("Compte Bluesky introuvable.", 404);
      throw err;
    }
    Object id = Js.get(d, "did");
    Object followers = count(Js.get(d, "followersCount"));
    if (!(id instanceof String) || !isDid((String) id) || followers == null) throw new ScrapeError("Réponse de Bluesky illisible.");
    Object given = Js.get(d, "handle");
    String handle = given instanceof String && isHandle((String) given) ? Util.lower((String) given) : null;
    Object avatar = Js.get(d, "avatar");
    return Js.obj(
        "platform", "bluesky",
        "key", id,
        // the identifier survives a change of handle
        "ref", Js.obj("kind", "did", "value", id),
        "name", Util.or(text(Js.get(d, "displayName"), 100), handle, id),
        "handle", handle != null ? "@" + handle : id,
        "url", "https://bsky.app/profile/" + (handle != null ? handle : id),
        "avatarUrl", avatar instanceof String ? safeUrl((String) avatar, BSKY_CDN_HOST) : null,
        "meta", Js.obj("joined", Js.isoOrNull(Js.get(d, "createdAt")), "description", Util.or(text(Js.get(d, "description"), 5000), "")),
        "stats", stats(followers, false, count(Js.get(d, "followsCount"))),
        "videos", new ArrayList<Object>(),
        "live", null,
        "warning", null);
  }

  // ---------- Mastodon ----------

  private static final Pattern MASTODON_LINK = Pattern.compile("[^@/" + Util.WS + "]+\\.[^@/" + Util.WS + "]+/");

  public static Map<String, Object> parseMastodonInput(Object input) {
    String s = Js.trim(Util.text(input));
    if (s.isEmpty()) throw new UserError("Indique un compte Mastodon (@pseudo@serveur ou lien du profil).");
    String user;
    String host;
    if (Util.hasHttp(s) || MASTODON_LINK.matcher(s).lookingAt()) {
      Util.Url url = urlOf(s, null, "Mastodon");
      if (!url.username.isEmpty() || !url.password.isEmpty()) throw new UserError("Lien Mastodon invalide.");
      host = url.hostname;
      List<String> parts = url.parts();
      String first = Util.at(parts, 0);
      user = first != null && first.startsWith("@") ? first.substring(1) : "users".equals(first) ? Util.text(Util.at(parts, 1)) : "";
      if (user.indexOf('@') >= 0) {
        String[] m = user.split("@", -1);
        user = m[0];
        host = m[1];
      }
    } else {
      String[] m = Util.noAt(s).split("@", -1);
      if (m.length != 2) throw new UserError("Écris le compte sous la forme @pseudo@serveur (exemple : @Gargron@mastodon.social).");
      user = m[0];
      host = m[1];
    }
    host = Util.lower(host);
    if (!Util.is(USER, user)) throw new UserError("Pseudo Mastodon invalide.");
    if (!isHost(host)) throw new UserError("Serveur Mastodon invalide.");
    return Js.obj("kind", "acct", "value", user + "@" + host);
  }

  public static Map<String, Object> fetchMastodon(Object input, Net net) {
    Map<String, Object> ref = input instanceof String ? parseMastodonInput(input) : Js.map(input);
    String[] acct = Util.str(Util.prop(ref, "value"), "split").split("@", -1);
    String host = acct.length > 1 ? acct[1] : "undefined";
    Object d;
    try {
      d = Json.parse(get(net, "https://" + host + "/api/v1/accounts/lookup?acct=" + Util.encodeURIComponent(acct[0]), "application/json", null));
    } catch (Json.ParseException err) {
      throw new ScrapeError("Réponse de " + host + " illisible : est-ce bien un serveur Mastodon ?");
    } catch (RuntimeException err) {
      if (fetchError(err, 404)) throw new UserError("Compte Mastodon introuvable.", 404);
      if (fetchError(err, 401) || fetchError(err, 403)) throw new UserError(host + " ne laisse pas lire ses profils sans connexion.", 403);
      throw err;
    }
    Object given = Js.get(d, "username");
    String username = given instanceof String && Util.is(USER, (String) given) ? (String) given : null;
    Object followers = count(Js.get(d, "followers_count"));
    if (username == null || followers == null) throw new ScrapeError("Réponse de " + host + " illisible : est-ce bien un serveur Mastodon ?");
    Object avatar = Js.get(d, "avatar_static");
    if (!(avatar instanceof String)) avatar = Js.get(d, "avatar");
    return Js.obj(
        "platform", "mastodon",
        "key", Util.lower(username) + "@" + host,
        "ref", Js.obj("kind", "acct", "value", username + "@" + host),
        // plain text (not HTML) in the Mastodon API
        "name", Util.or(text(Js.get(d, "display_name"), 100), username),
        "handle", "@" + username + "@" + host,
        "url", "https://" + host + "/@" + username,
        "avatarUrl", avatar instanceof String ? safeUrl((String) avatar, null) : null,
        "meta", Js.obj(
            "joined", Js.isoOrNull(Js.get(d, "created_at")),
            "description", Util.or(text(stripHtml(Js.get(d, "note")), 5000), ""),
            "privateAccount", Boolean.TRUE.equals(Js.get(d, "locked"))),
        "stats", stats(followers, false, count(Js.get(d, "following_count"))),
        "videos", new ArrayList<Object>(),
        "live", null,
        "warning", null);
  }

  // ---------- Telegram channels ----------

  private static final Pattern TG_LINK = Pattern.compile("(?:www\\.)?(?:t|telegram)\\.me/");

  public static Map<String, Object> parseTelegramInput(Object input) {
    String s = Js.trim(Util.text(input));
    if (s.isEmpty()) throw new UserError("Indique une chaîne Telegram (lien ou @nom).");
    String name = Util.noAt(s);
    if (Util.hasHttp(s) || TG_LINK.matcher(Util.asciiLower(s)).lookingAt()) {
      List<String> parts = urlOf(s, TG_HOST, "Telegram").parts();
      name = Util.text(Util.at(parts, "s".equals(Util.at(parts, 0)) ? 1 : 0));
    }
    if (!Util.is(TG_NAME, name) || TG_RESERVED.contains(Util.lower(name))) throw new UserError("Nom de chaîne Telegram invalide (5 à 32 lettres, chiffres ou _).");
    return Js.obj("kind", "channel", "value", Util.lower(name));
  }

  private static final Pattern THOUSANDS = Pattern.compile("[" + Util.WS + "]+(?=[0-9]{3}" + Util.END_WORD + ")");
  private static final Pattern TG_COUNT = Pattern.compile("([0-9]+(?:\\.[0-9]+)?)[" + Util.WS + "]*([KkMmBb])?");

  /** "9.67M", "12.3K", "1 234", "108": the page rounds big numbers. */
  public static Map<String, Object> parseTelegramCount(Object raw) {
    Matcher m = TG_COUNT.matcher(THOUSANDS.matcher(Js.trim(Util.text(raw))).replaceAll(""));
    if (!m.matches()) return null;
    String unit = m.group(2);
    double n = Js.toNumber(m.group(1)) * (unit == null ? 1 : Util.multiplier(Util.asciiLower(unit).charAt(0)));
    return Js.isFinite(n) ? Util.countOf(n, unit != null) : null;
  }

  private static final Pattern COUNTER = Pattern.compile("<div class=\"tgme_channel_info_counter\"><span class=\"counter_value\">([^<]*)</span>[" + Util.WS
      + "]*<span class=\"counter_type\">([^<]*)</span>");
  private static final Pattern SUBSCRIBERS = Pattern.compile("subscribers?|members?");
  private static final Pattern TITLE = Pattern.compile("class=\"tgme_channel_info_header_title\"[^>]*>");
  private static final Pattern DESCRIPTION = Pattern.compile("class=\"tgme_channel_info_description\"[^>]*>");
  private static final Pattern IMAGE = Pattern.compile("<meta property=\"og:image\" content=\"([^\"]+)\"");

  /** Text between the first match of `open` and the next </div>, null when absent. */
  private static String divAfter(Pattern open, String html) {
    Matcher m = open.matcher(html);
    if (!m.find()) return null;
    int end = html.indexOf("</div>", m.end());
    return end < 0 ? null : html.substring(m.end(), end);
  }

  public static Map<String, Object> fetchTelegram(Object input, Net net) {
    Map<String, Object> ref = input instanceof String ? parseTelegramInput(input) : Js.map(input);
    Object name = Util.prop(ref, "value");
    String html = get(net, "https://t.me/s/" + Util.encodeURIComponent(name), "text/html", TG_HOST);
    // A user, a bot or a missing name is sent back to the plain page, without the channel header.
    if (!html.contains("tgme_channel_info")) throw new UserError("Chaîne Telegram introuvable (ou sans page publique).", 404);
    Map<String, Object> n = null;
    Matcher m = COUNTER.matcher(html);
    while (m.find()) {
      if (!Util.is(SUBSCRIBERS, Util.lower(Js.trim(m.group(2))))) continue;
      n = parseTelegramCount(m.group(1));
      break;
    }
    if (n == null) throw new ScrapeError("Nombre d’abonnés Telegram illisible.");
    String image = Util.group1(IMAGE, html);
    return Js.obj(
        "platform", "telegram",
        "key", name,
        "ref", ref,
        "name", Util.or(text(stripHtml(divAfter(TITLE, html)), 100), name),
        "handle", "@" + Js.string(name),
        "url", "https://t.me/" + Js.string(name),
        "avatarUrl", image != null ? safeUrl(Util.decodeEntities(image), TG_IMAGE_HOST) : null,
        "meta", Js.obj("description", Util.or(text(stripHtml(divAfter(DESCRIPTION, html)), 5000), "")),
        "stats", stats(n.get("value"), n.get("approx"), null),
        "videos", new ArrayList<Object>(),
        "live", null,
        "warning", null);
  }
}
