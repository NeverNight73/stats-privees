package fr.statsprivees.app.engine;

import fr.statsprivees.app.engine.Errors.ScrapeError;
import fr.statsprivees.app.engine.Errors.UserError;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * src/twitch.js: Twitch through decapi.me, a public third-party service (no key). Plain-text answers, and
 * errors such as "User not found: x" come back with HTTP 200: every answer is checked.
 * Requests go one after the other and must never be retried (the service allows 100 in a window): the JS side
 * passes { retries: 0 }, here the Net given to fetchTwitch has to do so for this address.
 */
public final class Twitch {
  private Twitch() {}

  private static final String API = "https://decapi.me/twitch";
  private static final Pattern LOGIN = Pattern.compile("[A-Za-z0-9_]{3,25}");
  private static final String DURATION = "[0-9]+ (?:year|month|week|day|hour|minute|second)s?";
  private static final Pattern UPTIME = Pattern.compile(DURATION + "(?:(?:, | and |,? )" + DURATION + ")*");
  private static final Pattern UPTIME_PART = Pattern.compile("([0-9]+) (year|month|week|day|hour|minute|second)");
  private static final Pattern SITE = Pattern.compile("(?:^|\\.)twitch\\.tv(?:/|\\z)");
  private static final Pattern HOST = Pattern.compile("(?:(?:www|m)\\.)?twitch\\.tv");
  private static final Pattern NOT_FOUND = Pattern.compile("user not found|no user with");
  private static final Pattern OFFLINE = Pattern.compile("[^" + Util.WS + "]+ is offline\\.?");
  private static final Pattern ERROR_TEXT = Pattern.compile(
      "user not found|no user with|invalid (?:user|channel)|an error (?:has )?occurred|too many requests|rate limit|error" + Util.END_WORD + "|\\[error");
  private static final Pattern AVATAR = Pattern.compile("https://static-cdn\\.jtvnw\\.net/[^" + Util.WS + "]+");

  public static Map<String, Object> parseTwitchInput(Object input) {
    String s = Js.trim(Util.text(input));
    if (s.isEmpty()) throw new UserError("Indique un compte Twitch (lien ou @pseudo).");
    String name = Util.noAt(s);
    if (Util.hasHttp(s) || SITE.matcher(Util.asciiLower(s)).find()) {
      Util.Url url = Util.link(s);
      if (url == null) throw new UserError("Lien Twitch invalide.");
      if (!Util.is(HOST, url.hostname)) throw new UserError("Ce lien n'est pas un lien Twitch.");
      name = Util.text(Util.at(url.parts(), 0));
    }
    if (!Util.is(LOGIN, name)) throw new UserError("Pseudo Twitch invalide (3 à 25 lettres, chiffres ou _).");
    return Js.obj("kind", "login", "value", Util.lower(name));
  }

  /** Followers: digits only. */
  public static Number parseFollowCount(Object text) {
    String s = Js.trim(Util.text(text));
    if (digits(s, 12)) return Long.parseLong(s);
    if (NOT_FOUND.matcher(Util.asciiLower(s)).find()) throw new UserError("Compte Twitch introuvable.", 404);
    throw new ScrapeError("Réponse de decapi.me illisible.");
  }

  private static boolean digits(String s, int max) {
    if (s.isEmpty() || s.length() > max) return false;
    for (int i = 0; i < s.length(); i++) if (s.charAt(i) < '0' || s.charAt(i) > '9') return false;
    return true;
  }

  /** Seconds since the stream started, null when offline. */
  public static Number parseUptime(Object text) {
    String s = Js.trim(Util.text(text));
    if (Util.is(OFFLINE, Util.asciiLower(s))) return null;
    if (!Util.is(UPTIME, s)) throw new ScrapeError("Réponse de decapi.me illisible.");
    double sum = 0;
    Matcher m = UPTIME_PART.matcher(s);
    while (m.find()) sum += Js.toNumber(m.group(1)) * seconds(m.group(2));
    return Js.number(sum);
  }

  private static double seconds(String unit) {
    switch (unit) {
      case "year": return 31536000;
      case "month": return 2592000;
      case "week": return 604800;
      case "day": return 86400;
      case "hour": return 3600;
      case "minute": return 60;
      default: return 1;
    }
  }

  /** Free text (title, category); null when the service answered with an error message instead. */
  public static String parseText(Object text) {
    String s = Js.trim(Util.text(text));
    String low = Util.asciiLower(s);
    if (s.isEmpty() || ERROR_TEXT.matcher(low).lookingAt() || Util.is(OFFLINE, low)) return null;
    return Js.slice(s, 300);
  }

  /** Only Twitch's own image servers: the address comes from a third party. */
  public static String parseAvatar(Object text) {
    String s = Js.trim(Util.text(text));
    return Util.is(AVATAR, s) ? s : null;
  }

  private static String get(Net net, String path, Object login) {
    return net.text(API + "/" + path + "/" + Util.encodeURIComponent(login), Collections.singletonMap("accept", "text/plain")).text();
  }

  /**
   * One reading: followers, then whether the channel is live; viewers, title and category only
   * when it is. A failure after the followers keeps them and leaves the live state unknown.
   * @param opts may be null: avatar (default true) = also ask for the picture (once a day is enough)
   */
  public static Map<String, Object> fetchTwitch(Object input, Net net, Map<String, Object> opts) {
    boolean avatar = Js.truthy(Util.opt(opts, "avatar", true));
    Map<String, Object> ref = input instanceof String ? parseTwitchInput(input) : Js.map(input);
    Object login = Util.prop(ref, "value");

    Number followers = parseFollowCount(get(net, "followcount", login));
    Map<String, Object> live = null;
    String warning = null;
    String avatarUrl = null;
    try {
      Number seconds = parseUptime(get(net, "uptime", login));
      double at = Js.now();
      if (seconds == null) live = Js.obj("online", false, "at", Js.iso(at));
      else {
        live = Js.obj("online", true, "at", Js.iso(at), "since", Util.isoDate(at - Js.d(seconds) * 1000), "viewers", null, "title", null, "category", null);
        String viewers = Js.trim(get(net, "viewercount", login));
        live.put("viewers", digits(viewers, 9) ? Long.parseLong(viewers) : null);
        live.put("title", parseText(get(net, "title", login)));
        live.put("category", parseText(get(net, "game", login)));
      }
      if (avatar) avatarUrl = parseAvatar(get(net, "avatar", login));
    } catch (RuntimeException err) {
      warning = "État du direct indisponible cette fois.";
    }

    return Js.obj(
        "platform", "twitch",
        "key", login,
        "ref", ref,
        "name", login,
        "handle", "@" + Js.string(login),
        "url", "https://www.twitch.tv/" + Js.string(login),
        "avatarUrl", avatarUrl,
        "meta", Js.obj(),
        "stats", Js.obj("followers", followers, "followersApprox", false, "views", null, "likes", null, "videos", null, "following", null),
        "videos", new ArrayList<Object>(),
        "live", live,
        "warning", warning);
  }
}
