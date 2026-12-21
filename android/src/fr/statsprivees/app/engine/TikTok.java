package fr.statsprivees.app.engine;

import fr.statsprivees.app.engine.Errors.ScrapeError;
import fr.statsprivees.app.engine.Errors.UserError;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/** src/tiktok.js: TikTok without API key (public profile page, embed profile with the latest videos, video pages). */
public final class TikTok {
  private TikTok() {}

  private static final String BASE = "https://www.tiktok.com";
  private static final Pattern USERNAME = Pattern.compile("[A-Za-z0-9_.]{1,24}");
  private static final String BLOCKED_MSG = "TikTok a renvoyé une page inattendue (captcha ou limitation). Réessaie dans quelques minutes.";

  static Map<String, String> headers() {
    Map<String, String> h = new LinkedHashMap<>();
    h.put("accept", "text/html,application/xhtml+xml");
    return h;
  }

  private static final Pattern SITE = Pattern.compile("(?:^|\\.)tiktok\\.com(?:/|\\z)");

  /** { kind: 'user', value } or { kind: 'short', value: link } */
  public static Map<String, Object> parseTikTokInput(Object input) {
    String s = Js.trim(Util.text(input));
    if (s.isEmpty()) throw new UserError("Indique un compte TikTok (lien ou @pseudo).");
    boolean looksLikeUrl = Util.hasHttp(s) || SITE.matcher(Util.asciiLower(s)).find();
    if (!looksLikeUrl) {
      String name = Util.noAt(s);
      if (!Util.is(USERNAME, name)) throw new UserError("Pseudo TikTok invalide (lettres, chiffres, _ et . uniquement).");
      return ref("user", name);
    }
    Util.Url url = Util.link(s);
    if (url == null) throw new UserError("Lien TikTok invalide.");
    if (!isTikTok(url.hostname)) throw new UserError("Ce lien n'est pas un lien TikTok.");
    List<String> parts = url.parts();
    if (isShort(url.hostname, parts)) return ref("short", url.href());
    String at = atPart(parts);
    if (at != null) {
      String name = Util.decodeURIComponent(at.substring(1));
      if (Util.is(USERNAME, name)) return ref("user", name);
    }
    throw new UserError("Lien TikTok non reconnu : colle le lien du profil (ex. tiktok.com/@pseudo).");
  }

  private static Map<String, Object> ref(String kind, Object value) {
    return Js.obj("kind", kind, "value", value);
  }

  static boolean isTikTok(String host) {
    return host.equals("tiktok.com") || host.endsWith(".tiktok.com");
  }

  /** Share links: vm.tiktok.com/..., vt.tiktok.com/... and tiktok.com/t/... */
  static boolean isShort(String host, List<String> parts) {
    return host.equals("vm.tiktok.com") || host.equals("vt.tiktok.com") || "t".equals(Util.at(parts, 0));
  }

  /** The first "@..." part of a link. */
  static String atPart(List<String> parts) {
    for (String p : parts) if (p.startsWith("@")) return p;
    return null;
  }

  private static final Pattern USER_IN_URL = Pattern.compile("/@([A-Za-z0-9_.]{1,24})");

  /** Resolve short links (vm.tiktok.com/...) by following the redirect. */
  public static Map<String, Object> resolveTikTokRef(Map<String, Object> ref, Net net) {
    if ("user".equals(Util.prop(ref, "kind"))) return ref;
    Net.Reply res = net.text(Js.string(Js.get(ref, "value")), headers());
    String user = Util.group1(USER_IN_URL, Js.string(res.url));
    if (user == null) throw new UserError("Ce lien court TikTok ne mène pas à un profil.");
    return ref("user", user);
  }

  /** Video ids encode their creation time in the top 32 bits. */
  public static String tiktokIdToDate(Object id) {
    BigInteger n = bigInt(id);
    if (n == null) return null;
    double secs = n.shiftRight(32).doubleValue();
    if (secs < 1400000000.0 || secs > 4000000000.0) return null;
    return Js.iso(secs * 1000);
  }

  private static final Pattern DECIMAL = Pattern.compile("[+-]?[0-9]+");
  private static final Pattern HEX = Pattern.compile("0[xX][0-9a-fA-F]+");
  private static final Pattern OCTAL = Pattern.compile("0[oO][0-7]+");
  private static final Pattern BINARY = Pattern.compile("0[bB][01]+");

  /** BigInt(v), null when JS would throw. */
  private static BigInteger bigInt(Object v) {
    if (v instanceof Number) return Js.isInteger(v) ? new BigDecimal(Js.d(v)).toBigInteger() : null;
    if (v instanceof Boolean || Util.nullish(v)) return null; // false and true: far from any date
    String s = Js.trim(Js.string(v));
    if (Util.is(DECIMAL, s)) return new BigInteger(s.charAt(0) == '+' ? s.substring(1) : s);
    if (Util.is(HEX, s)) return new BigInteger(s.substring(2), 16);
    if (Util.is(OCTAL, s)) return new BigInteger(s.substring(2), 8);
    if (Util.is(BINARY, s)) return new BigInteger(s.substring(2), 2);
    return null;
  }

  private static Object scope(String html) {
    return Js.get(Util.extractScriptJson(html, "__UNIVERSAL_DATA_FOR_REHYDRATION__"), "__DEFAULT_SCOPE__");
  }

  private static RuntimeException statusError(Object code, String what) {
    double c = code instanceof Number ? Js.d(code) : 0;
    if (c == 10202 || c == 10221) return new UserError(what + " introuvable ou banni sur TikTok.", 404);
    if (c == 10222) return new UserError(what + " privé : statistiques non publiques.", 403);
    if (c == 10204 || c == 10216) return new UserError(what + " introuvable ou supprimé.", 404);
    return new ScrapeError("TikTok a refusé la demande (code " + Js.string(code) + ").");
  }

  /** The `key` part of the page's data, checked. */
  private static Object detail(String html, String key, String what) {
    Object sc = scope(html);
    if (!Js.truthy(sc)) throw new ScrapeError(BLOCKED_MSG);
    Object detail = Js.get(sc, key);
    if (!Js.truthy(detail)) throw new ScrapeError(BLOCKED_MSG);
    Object code = Js.get(detail, "statusCode");
    if (Js.truthy(code)) throw statusError(code, what);
    return detail;
  }

  /** { ...(a ?? {}), ...(b ?? {}) } */
  private static Map<String, Object> merge(Object a, Object b) {
    Map<String, Object> out = new LinkedHashMap<>();
    if (a instanceof Map) out.putAll(Js.map(a));
    if (b instanceof Map) out.putAll(Js.map(b));
    return out;
  }

  public static Map<String, Object> parseTikTokProfile(String html) {
    Object detail = detail(html, "webapp.user-detail", "Compte");
    Object info = Js.get(detail, "userInfo");
    Object u = Js.get(info, "user");
    Object uniqueId = Js.get(u, "uniqueId");
    if (!Js.truthy(uniqueId)) throw new UserError("Compte TikTok introuvable.", 404);
    // statsV2 carries exact numbers as strings; stats is rounded for big accounts.
    Map<String, Object> st = merge(Js.get(info, "stats"), Js.get(info, "statsV2"));
    Object created = Js.get(u, "createTime");
    return Js.obj(
        "userId", Util.text(Js.get(u, "id")),
        "uniqueId", uniqueId,
        "nickname", Util.any(Js.get(u, "nickname"), uniqueId),
        "avatarUrl", Util.any(Js.get(u, "avatarLarger"), Js.get(u, "avatarMedium"), Js.get(u, "avatarThumb"), null),
        "verified", Js.truthy(Js.get(u, "verified")),
        "signature", Util.or(Js.get(u, "signature"), ""),
        "privateAccount", Js.truthy(Js.get(u, "privateAccount")),
        "createdAt", Js.truthy(created) ? Js.slice(Util.isoDate(Js.toNumber(created) * 1000), 10) : null,
        "stats", Js.obj(
            "followers", Util.toInt(Js.get(st, "followerCount")),
            "following", Util.toInt(Js.get(st, "followingCount")),
            "likes", Util.toInt(Util.or(Js.get(st, "heartCount"), Js.get(st, "heart"))),
            "videos", Util.toInt(Js.get(st, "videoCount"))));
  }

  /** Latest videos listed on the embeddable profile (up to ~10, views only). */
  public static List<Object> parseTikTokEmbedProfile(String html) {
    List<Object> out = new ArrayList<>();
    Object data = Js.get(Js.get(Util.extractScriptJson(html, "__FRONTITY_CONNECT_STATE__"), "source"), "data");
    List<Object> entries = data instanceof Map ? Util.values(Js.map(data)) : Js.arr(data);
    if (entries == null) return out;
    for (Object entry : entries) {
      List<Object> list = Js.arr(Js.get(entry, "videoList"));
      if (list == null) continue;
      for (Object v : list) {
        if (!Js.truthy(Js.get(v, "id")) || Js.truthy(Js.get(v, "privateItem"))) continue;
        out.add(Js.obj(
            "id", Js.string(Js.get(v, "id")),
            "desc", Util.or(Js.get(v, "desc"), ""),
            // originCover is the lighter variant; coverUrl can be a multi-MB full-size image.
            "coverUrl", Util.or(Js.get(v, "originCoverUrl"), Js.get(v, "coverUrl"), null),
            "views", Util.toInt(Js.get(v, "playCount"))));
      }
      return out;
    }
    return out;
  }

  public static Map<String, Object> parseTikTokVideo(String html) {
    Object detail = detail(html, "webapp.video-detail", "Vidéo");
    Object it = Js.get(Js.get(detail, "itemInfo"), "itemStruct");
    Object id = Js.get(it, "id");
    if (!Js.truthy(id)) throw new ScrapeError("Vidéo TikTok illisible.");
    Map<String, Object> st = merge(Js.get(it, "stats"), Js.get(it, "statsV2"));
    Object created = Js.get(it, "createTime");
    Object video = Js.get(it, "video");
    Object author = Js.get(it, "author");
    Object authorId = Js.get(author, "id");
    Object zoom = Js.get(video, "zoomCover");
    return Js.obj(
        "id", Js.string(id),
        "desc", Util.or(Js.get(it, "desc"), ""),
        "createdAt", Js.truthy(created) ? Util.isoDate(Js.toNumber(created) * 1000) : tiktokIdToDate(id),
        "duration", Util.toInt(Js.get(video, "duration")),
        "author", Util.or(Js.get(author, "uniqueId"), null),
        "authorId", Js.truthy(authorId) ? Js.string(authorId) : null,
        "authorName", Util.or(Js.get(author, "nickname"), null),
        // zoomCover["240"] is ~10 KB, plenty for a table thumbnail.
        "coverUrl", Util.or(Js.get(zoom, "240"), Js.get(zoom, "480"), Js.get(video, "originCover"), Js.get(video, "cover"), null),
        "stats", Js.obj(
            "views", Util.toInt(Js.get(st, "playCount")),
            "likes", Util.toInt(Js.get(st, "diggCount")),
            "comments", Util.toInt(Js.get(st, "commentCount")),
            "shares", Util.toInt(Js.get(st, "shareCount")),
            "saves", Util.toInt(Js.get(st, "collectCount"))));
  }

  /** desc.trim() || '(sans description)' */
  static String title(Object desc) {
    String t = Js.trim(Util.str(desc, "trim"));
    return t.isEmpty() ? "(sans description)" : t;
  }

  /**
   * Fetch profile stats + latest videos.
   * @param input what the user typed (String) or a { kind, value } reference
   * @param opts may be null: detailed (default true) = open each video page for likes/comments/shares;
   *     delayMs (default 700) = pause before each of them; withVideos (default true), false = profile counters
   *     only (one request), for frequent readings.
   */
  public static Map<String, Object> fetchTikTok(Object input, Net net, Map<String, Object> opts) {
    boolean detailed = Js.truthy(Util.opt(opts, "detailed", true));
    double delayMs = Js.toNumber(Util.opt(opts, "delayMs", 700L));
    boolean withVideos = Js.truthy(Util.opt(opts, "withVideos", true));
    Map<String, Object> ref = resolveTikTokRef(input instanceof String ? parseTikTokInput(input) : Js.map(input), net);
    Net.Reply page = net.text(BASE + "/@" + Util.encodeURIComponent(Js.get(ref, "value")) + "?lang=en", headers());
    Map<String, Object> prof = parseTikTokProfile(page.text());
    Object user = prof.get("uniqueId");

    List<Object> list = new ArrayList<>();
    String warning = null;
    if (withVideos && !Js.truthy(prof.get("privateAccount"))) {
      try {
        list = parseTikTokEmbedProfile(net.text(BASE + "/embed/@" + Util.encodeURIComponent(user), headers()).text());
      } catch (RuntimeException err) {
        warning = "Vidéos récentes indisponibles : " + err.getMessage();
      }
    }

    String profile = BASE + "/@" + Js.string(user);
    List<Object> videos = new ArrayList<>();
    for (Object o : list) {
      Map<String, Object> v = Js.map(o);
      videos.add(Js.obj(
          "id", v.get("id"),
          "title", title(v.get("desc")),
          "url", profile + "/video/" + v.get("id"),
          "isShort", false,
          "published", tiktokIdToDate(v.get("id")),
          "thumbUrl", v.get("coverUrl"),
          "duration", null,
          "stats", Js.obj("views", v.get("views"), "likes", null, "comments", null, "shares", null, "saves", null)));
    }

    if (detailed) {
      int failures = 0;
      for (Object o : videos) {
        Map<String, Object> v = Js.map(o);
        Util.sleep((long) delayMs);
        try {
          Map<String, Object> d = parseTikTokVideo(net.text((String) v.get("url"), headers()).text());
          v.put("stats", d.get("stats"));
          v.put("duration", d.get("duration"));
          if (d.get("createdAt") != null) v.put("published", d.get("createdAt"));
          if (Js.truthy(d.get("coverUrl"))) v.put("thumbUrl", d.get("coverUrl"));
        } catch (RuntimeException err) {
          failures++;
          // Keep the view count from the embed list; skip the rest after repeated blocks.
          if (failures >= 3) break;
        }
      }
      if (failures > 0) {
        String missing = failures + " vidéo(s) sans détail (likes/commentaires) cette fois.";
        warning = warning == null ? missing : warning + " " + missing;
      }
    }

    Map<String, Object> stats = Js.map(prof.get("stats"));
    return Js.obj(
        "platform", "tiktok",
        "key", Util.any(prof.get("userId"), user),
        "ref", ref("user", user),
        "name", prof.get("nickname"),
        "handle", "@" + Js.string(user),
        "url", profile,
        "avatarUrl", prof.get("avatarUrl"),
        "meta", Js.obj(
            "verified", prof.get("verified"),
            "description", prof.get("signature"),
            "privateAccount", prof.get("privateAccount"),
            "joined", prof.get("createdAt")),
        "stats", Js.obj(
            "followers", stats.get("followers"),
            "followersApprox", false,
            "views", null,
            "likes", stats.get("likes"),
            "videos", stats.get("videos"),
            "following", stats.get("following")),
        "videos", videos,
        "warning", warning);
  }
}
