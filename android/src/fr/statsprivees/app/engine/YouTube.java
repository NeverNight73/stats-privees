package fr.statsprivees.app.engine;

import fr.statsprivees.app.engine.Errors.ScrapeError;
import fr.statsprivees.app.engine.Errors.UserError;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** src/youtube.js: YouTube without API key (channel "/about" page + public RSS feed). */
public final class YouTube {
  private YouTube() {}

  private static final String BASE = "https://www.youtube.com";
  private static final String[] DATA_MARKERS = {"var ytInitialData = ", "window[\"ytInitialData\"] = ", "ytInitialData = "};
  private static final String[] PLAYER_MARKERS = {"var ytInitialPlayerResponse = ", "ytInitialPlayerResponse = "};
  private static final String MONTHS = "janfebmaraprmayjunjulaugsepoctnovdec";

  /** SOCS/CONSENT cookies skip the EU cookie-consent interstitial. */
  static Map<String, String> headers() {
    Map<String, String> h = new LinkedHashMap<>();
    h.put("cookie", "SOCS=CAI; CONSENT=YES+1");
    h.put("accept", "text/html,application/xhtml+xml");
    return h;
  }

  private static final Pattern CHANNEL_ID = Pattern.compile("UC[A-Za-z0-9_-]{22}");
  private static final Pattern SITE = Pattern.compile("(?:^|\\.)(?:youtube\\.com|youtu\\.be)(?:/|\\z)");
  private static final Pattern SUBDOMAIN = Pattern.compile("^(?:www|m|music)\\.");

  /** Turn whatever the user typed into a channel reference: { kind: handle|channel|custom|user|video, value }. */
  public static Map<String, Object> parseYouTubeInput(Object input) {
    String s = Js.trim(Util.text(input));
    if (s.isEmpty()) throw new UserError("Indique une chaîne YouTube (lien ou @pseudo).");
    if (Util.is(CHANNEL_ID, s)) return ref("channel", s);
    boolean looksLikeUrl = Util.hasHttp(s) || SITE.matcher(Util.asciiLower(s)).find();
    if (!looksLikeUrl) {
      String handle = Util.noAt(s);
      if (!validHandle(handle)) throw new UserError("Pseudo YouTube invalide.");
      return ref("handle", handle);
    }
    Util.Url url = Util.link(s);
    if (url == null) throw new UserError("Lien YouTube invalide.");
    String host = withoutSubdomain(url.hostname);
    List<String> parts = url.parts();
    for (int i = 0; i < parts.size(); i++) parts.set(i, safeDecode(parts.get(i)));
    String p0 = Util.at(parts, 0);
    String p1 = Util.at(parts, 1);
    if (host.equals("youtu.be")) {
      if (p0 == null) throw new UserError("Lien youtu.be incomplet.");
      return ref("video", p0);
    }
    if (!host.equals("youtube.com")) throw new UserError("Ce lien n'est pas un lien YouTube.");
    if (p0 != null) {
      if (p0.startsWith("@") && p0.length() > 1) return ref("handle", p0.substring(1));
      if (p0.equals("channel") && p1 != null) return ref("channel", p1);
      if (p0.equals("c") && p1 != null) return ref("custom", p1);
      if (p0.equals("user") && p1 != null) return ref("user", p1);
      if (p0.equals("watch")) {
        String v = url.param("v");
        if (v != null && !v.isEmpty()) return ref("video", v);
      }
      if ((p0.equals("shorts") || p0.equals("live") || p0.equals("embed")) && p1 != null) return ref("video", p1);
      boolean reserved = p0.equals("watch") || p0.equals("feed") || p0.equals("results") || p0.equals("playlist");
      if (parts.size() == 1 && !reserved) return ref("custom", p0);
    }
    throw new UserError("Lien YouTube non reconnu : colle le lien de la chaîne (ex. youtube.com/@pseudo).");
  }

  private static Map<String, Object> ref(String kind, Object value) {
    return Js.obj("kind", kind, "value", value);
  }

  /** The host without "www.", "m." or "music.". */
  static String withoutSubdomain(String host) {
    return SUBDOMAIN.matcher(host).replaceFirst("");
  }

  /** /^[^\s/?#&]{1,100}$/u: counted in whole characters (an emoji is one). */
  private static boolean validHandle(String h) {
    int n = 0;
    for (int i = 0; i < h.length(); n++) {
      int cp = h.codePointAt(i);
      if (Util.isSpace(cp) || "/?#&".indexOf(cp) >= 0) return false;
      i += Character.charCount(cp);
    }
    return n >= 1 && n <= 100;
  }

  private static String safeDecode(String p) {
    try {
      return Util.decodeURIComponent(p);
    } catch (Util.JsError e) {
      return p;
    }
  }

  public static String aboutUrl(Map<String, Object> ref) {
    String v = Util.encodeURIComponent(Util.prop(ref, "value"));
    Object kind = ref.get("kind");
    String path;
    if ("handle".equals(kind)) path = "/@";
    else if ("channel".equals(kind)) path = "/channel/";
    else if ("custom".equals(kind)) path = "/c/";
    else if ("user".equals(kind)) path = "/user/";
    else throw new UserError("Référence de chaîne invalide.");
    return BASE + path + v + "/about?hl=en&gl=US";
  }

  private static final Pattern JOINED = Pattern.compile("([A-Za-z]{3})[a-z]*\\.? ([0-9]{1,2}), ([0-9]{4})");

  private static String parseJoined(Object text) {
    Matcher m = JOINED.matcher(Js.truthy(text) ? Js.string(text) : "");
    if (!m.find()) return null;
    int at = MONTHS.indexOf(Util.asciiLower(m.group(1)));
    if (at < 0 || at % 3 != 0) return null;
    int year = Integer.parseInt(m.group(3));
    if (year < 100) year += 1900; // Date.UTC does so
    return Js.iso(Js.daysFromCivil(year, at / 3 + 1, Integer.parseInt(m.group(2))) * 86400000.0).substring(0, 10);
  }

  /** YouTube text fields are plain strings, {content}, {simpleText} or {runs:[{text}]} depending on the layout. */
  public static String textOf(Object v) {
    if (v instanceof String) return (String) v;
    Object content = Js.get(v, "content");
    if (content instanceof String) return (String) content;
    Object simple = Js.get(v, "simpleText");
    if (simple instanceof String) return (String) simple;
    List<Object> runs = Js.arr(Js.get(v, "runs"));
    if (runs == null) return null;
    StringBuilder b = new StringBuilder();
    for (Object r : runs) b.append(Util.text(Js.get(r, "text")));
    return b.toString();
  }

  private static final Pattern CONSENT = Pattern.compile("consent\\.(?:youtube|google)\\.com");
  private static final Pattern VIDEOS_WORD = Pattern.compile("(?<![A-Za-z0-9_])videos?" + Util.END_WORD);
  private static final Pattern HANDLE_IN_URL = Pattern.compile("/@([^/?#]+)");

  /** Parse a channel page (ideally /about) into channel info + counters. */
  public static Map<String, Object> parseChannelPage(String html) {
    Object data = Util.extractJsonAfter(html, DATA_MARKERS);
    if (data == null) {
      if (CONSENT.matcher(html).find()) throw new ScrapeError("YouTube affiche une page de consentement cookies au lieu de la chaîne.");
      throw new ScrapeError("Page YouTube illisible (structure inattendue).");
    }
    Object meta = Js.get(Js.get(data, "metadata"), "channelMetadataRenderer");
    if (Util.nullish(meta)) meta = Util.findKey(data, "channelMetadataRenderer");
    Object about = Util.findKey(data, "aboutChannelViewModel");
    if (!Js.truthy(meta) && !Js.truthy(about)) throw new UserError("Chaîne YouTube introuvable.", 404);

    Map<String, Object> subscribers = Util.parseCount(textOf(Js.get(about, "subscriberCountText")));
    Map<String, Object> videos = Util.parseCount(textOf(Js.get(about, "videoCountText")));
    Map<String, Object> views = Util.parseCount(textOf(Js.get(about, "viewCountText")));
    if (subscribers == null || videos == null) {
      // Fallback: header rows ("528M subscribers", "1K videos").
      List<Object> texts = headerTexts(Util.findKey(data, "pageHeaderViewModel"));
      for (Object t : texts) {
        if (subscribers != null || !Util.asciiLower(Js.string(t)).contains("subscriber")) continue;
        subscribers = Util.parseCount(t);
        break;
      }
      for (Object t : texts) {
        if (videos != null || !VIDEOS_WORD.matcher(Util.asciiLower(Js.string(t))).find()) continue;
        videos = Util.parseCount(t);
        break;
      }
    }

    Object channelId = Util.or(Js.get(about, "channelId"), Js.get(meta, "externalId"), null);
    if (!Js.truthy(channelId)) throw new ScrapeError("Identifiant de chaîne YouTube introuvable dans la page.");
    String canonical = Util.str(Util.or(Js.get(about, "canonicalChannelUrl"), Js.get(meta, "vanityChannelUrl"), ""), "match");
    String inUrl = Util.group1(HANDLE_IN_URL, canonical);
    String handle = inUrl == null ? null : "@" + safeDecode(inUrl);
    Object thumbs = Js.get(Js.get(meta, "avatar"), "thumbnails");

    return Js.obj(
        "channelId", channelId,
        "name", Util.or(Js.get(meta, "title"), handle, channelId),
        "handle", handle,
        "avatarUrl", lastUrl(thumbs),
        "description", Util.or(Js.get(about, "description"), Js.get(meta, "description"), ""),
        "country", Util.or(Js.get(about, "country"), null),
        "joined", parseJoined(Js.get(Js.get(about, "joinedDateText"), "content")),
        "subscribers", subscribers,
        "views", views,
        "videos", videos);
  }

  /** thumbs.length ? thumbs[thumbs.length - 1].url : null */
  private static Object lastUrl(Object thumbs) {
    if (thumbs instanceof String && !((String) thumbs).isEmpty()) return Js.UNDEFINED; // a letter has no url
    List<Object> list = Js.arr(thumbs);
    return list == null || list.isEmpty() ? null : Util.prop(list.get(list.size() - 1), "url");
  }

  private static List<Object> headerTexts(Object header) {
    List<Object> texts = new ArrayList<>();
    Object rows = Js.get(Js.get(Js.get(header, "metadata"), "contentMetadataViewModel"), "metadataRows");
    if (Util.nullish(rows)) return texts;
    if (!(rows instanceof List)) throw new Util.JsError("TypeError", "metadataRows.flatMap is not a function");
    for (Object row : Js.arr(rows)) {
      Object cells = Util.prop(row, "metadataParts");
      if (Util.nullish(cells)) continue;
      List<Object> list = cells instanceof List ? Js.arr(cells) : Js.list(cells);
      for (Object p : list) texts.add(Util.or(Js.get(Util.prop(p, "text"), "content"), ""));
    }
    return texts;
  }

  private static final Pattern LIKES_TEXT = Pattern.compile("along with ([0-9,]+) other people");
  private static final Pattern LIKES_JSON = Pattern.compile("\"likeCount\":\"?([0-9]+)");
  private static final Pattern COMMENTS = Pattern.compile(
      Pattern.quote("\"title\":{\"runs\":[{\"text\":\"Comments\"}]},\"contextualInfo\":{\"runs\":[{\"text\":\"") + "([^\"]+)" + Pattern.quote("\"}]}"));

  /** Parse a watch page: exact views and likes, comments (rounded by YouTube), date, duration. */
  public static Map<String, Object> parseYouTubeWatch(String html) {
    Object player = Util.extractJsonAfter(html, PLAYER_MARKERS);
    Object vd = Js.get(player, "videoDetails");
    if (!Js.truthy(Js.get(vd, "videoId"))) {
      if (CONSENT.matcher(html).find()) throw new ScrapeError("YouTube affiche une page de consentement cookies au lieu de la vidéo.");
      Object ps = Js.get(player, "playabilityStatus");
      Object status = Js.get(ps, "status");
      if (Js.truthy(status) && !"OK".equals(status)) {
        Object reason = Js.get(ps, "reason");
        throw new UserError("Vidéo YouTube indisponible" + (Js.truthy(reason) ? " : " + Js.string(reason) : "") + ".", 404);
      }
      throw new ScrapeError("Page vidéo YouTube illisible (structure inattendue).");
    }
    Object mf = Js.get(Js.get(player, "microformat"), "playerMicroformatRenderer");
    Number likes = Util.toInt(Util.group1(LIKES_TEXT, html));
    if (likes == null) likes = Util.toInt(Util.group1(LIKES_JSON, html));
    Map<String, Object> comments = Util.parseCount(Util.group1(COMMENTS, html));
    Object published = Util.or(Js.get(mf, "publishDate"), Js.get(mf, "uploadDate"));
    double date = Js.truthy(published) ? Js.parseDate(published) : Double.NaN;
    return Js.obj(
        "videoId", Js.get(vd, "videoId"),
        "title", Util.or(Js.get(vd, "title"), ""),
        "author", Util.or(Js.get(vd, "author"), ""),
        "channelId", Util.or(Js.get(vd, "channelId"), null),
        "views", Util.toInt(Js.get(vd, "viewCount")),
        "likes", likes,
        "comments", comments == null ? null : comments.get("value"),
        "commentsApprox", comments != null && Js.truthy(comments.get("approx")),
        "duration", Util.toInt(Js.get(vd, "lengthSeconds")),
        "published", Double.isNaN(date) ? null : Js.iso(date),
        "shortsEligible", html.contains("\"isShortsEligible\":true"));
  }

  private static String tag(String xml, String name) {
    int a = xml.indexOf("<" + name + ">");
    if (a < 0) return null;
    a += name.length() + 2;
    int b = xml.indexOf("</" + name + ">", a);
    return b < 0 ? null : xml.substring(a, b);
  }

  private static final Pattern RSS_LINK = Pattern.compile("<link rel=\"alternate\" href=\"([^\"]+)\"");
  private static final Pattern RSS_VIEWS = Pattern.compile("<media:statistics views=\"([0-9]+)\"");
  private static final Pattern RSS_LIKES = Pattern.compile("<media:starRating count=\"([0-9]+)\"");

  /** Parse the channel RSS feed (last 15 uploads, with exact views + likes). */
  public static List<Object> parseYouTubeRss(Object feed) {
    String xml = Js.string(feed);
    List<Object> out = new ArrayList<>();
    int at = xml.indexOf("<entry>");
    while (at >= 0) {
      int from = at + 7;
      at = xml.indexOf("<entry>", from);
      String e = xml.substring(from, at < 0 ? xml.length() : at);
      int close = e.indexOf("</entry>");
      if (close >= 0) e = e.substring(0, close);
      String id = tag(e, "yt:videoId");
      String link = Util.decodeEntities(Util.group1(RSS_LINK, e));
      Map<String, Object> v = Js.obj(
          "id", id,
          "title", Js.trim(Util.decodeEntities(tag(e, "title"))),
          "url", !link.isEmpty() ? link : BASE + "/watch?v=" + id,
          "isShort", link.contains("/shorts/"),
          "published", tag(e, "published"),
          "thumbUrl", "https://i.ytimg.com/vi/" + id + "/mqdefault.jpg",
          "stats", Js.obj(
              "views", Util.toInt(Util.group1(RSS_VIEWS, e)),
              "likes", Util.toInt(Util.group1(RSS_LIKES, e)),
              "comments", null,
              "shares", null,
              "saves", null));
      if (id != null && !id.isEmpty()) out.add(v);
    }
    return out;
  }

  private static final Pattern CHANNEL_IN_PAGE = Pattern.compile("\"channelId\":\"(UC[A-Za-z0-9_-]{22})\"");

  private static Object channelIdFromVideo(Object videoId, Net net) {
    String body = net.text(BASE + "/watch?v=" + Util.encodeURIComponent(videoId) + "&hl=en", headers()).text();
    Object player = Util.extractJsonAfter(body, PLAYER_MARKERS);
    Object cid = Js.get(Js.get(player, "videoDetails"), "channelId");
    if (Util.nullish(cid)) cid = Util.group1(CHANNEL_IN_PAGE, body);
    if (!Js.truthy(cid)) throw new UserError("Impossible de retrouver la chaîne de cette vidéo.", 404);
    return cid;
  }

  /**
   * Fetch everything we track for one channel.
   * @param input what the user typed (String) or a { kind, value } reference
   * @param opts { withVideos } (default true); false: counters only (one request), for frequent readings. May be null.
   */
  public static Map<String, Object> fetchYouTube(Object input, Net net, Map<String, Object> opts) {
    boolean withVideos = Js.truthy(Util.opt(opts, "withVideos", true));
    Map<String, Object> ref = input instanceof String ? parseYouTubeInput(input) : Js.map(input);
    if ("video".equals(Util.prop(ref, "kind"))) ref = ref("channel", channelIdFromVideo(Js.get(ref, "value"), net));

    Net.Reply page;
    try {
      page = net.text(aboutUrl(ref), headers());
    } catch (RuntimeException err) {
      if (Util.hasStatus(err, 404)) throw new UserError("Chaîne YouTube introuvable.", 404);
      throw err;
    }
    Map<String, Object> ch = parseChannelPage(page.text());
    Object channelId = ch.get("channelId");
    Object handle = ch.get("handle");

    List<Object> videos = new ArrayList<>();
    String warning = null;
    if (withVideos) {
      try {
        videos = parseYouTubeRss(net.text(BASE + "/feeds/videos.xml?channel_id=" + Js.string(channelId), null).body);
      } catch (RuntimeException err) {
        // A channel with no uploads has no feed (404). Anything else is worth surfacing.
        if (!Util.hasStatus(err, 404)) warning = "Vidéos récentes indisponibles : " + err.getMessage();
      }
    }

    Map<String, Object> subscribers = Js.map(ch.get("subscribers"));
    Map<String, Object> views = Js.map(ch.get("views"));
    Map<String, Object> count = Js.map(ch.get("videos"));
    return Js.obj(
        "platform", "youtube",
        "key", channelId,
        "ref", ref("channel", channelId),
        "name", ch.get("name"),
        "handle", handle,
        "url", handle != null ? BASE + "/" + handle : BASE + "/channel/" + Js.string(channelId),
        "avatarUrl", ch.get("avatarUrl"),
        "meta", Js.obj("country", ch.get("country"), "joined", ch.get("joined"), "description", ch.get("description")),
        "stats", Js.obj(
            "followers", subscribers == null ? null : subscribers.get("value"),
            "followersApprox", subscribers == null ? false : subscribers.get("approx"),
            "views", views == null ? null : views.get("value"),
            "likes", null,
            "videos", count == null ? null : count.get("value"),
            "following", null),
        "videos", videos,
        "warning", warning);
  }
}
