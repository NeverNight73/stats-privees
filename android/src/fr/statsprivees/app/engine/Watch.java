package fr.statsprivees.app.engine;

import fr.statsprivees.app.engine.Errors.UserError;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** src/watch.js: follow one specific video (YouTube or TikTok) from its link. */
public final class Watch {
  private Watch() {}

  private static final Pattern YT_ID = Pattern.compile("[A-Za-z0-9_-]{11}");
  private static final Pattern TT_ID = Pattern.compile("[0-9]{10,25}");
  private static final Pattern TT_VIDEO_URL = Pattern.compile("/@([A-Za-z0-9_.]+)/video/([0-9]+)");

  private static boolean ytId(String v) {
    return v != null && Util.is(YT_ID, v);
  }

  /** { platform: 'youtube', videoId, short } or { platform: 'tiktok', videoId, user } or { platform: 'tiktok', shortUrl } */
  public static Map<String, Object> parseVideoInput(Object input) {
    String s = Js.trim(Util.text(input));
    if (s.isEmpty()) throw new UserError("Colle le lien d’une vidéo YouTube ou TikTok.");
    Util.Url url = Util.link(s);
    if (url == null) throw new UserError("Lien de vidéo invalide.");
    String host = url.hostname;
    String bare = YouTube.withoutSubdomain(host);
    List<String> parts = url.parts();
    String p0 = Util.at(parts, 0);
    String p1 = Util.at(parts, 1);
    if (bare.equals("youtu.be") && ytId(p0)) return youtube(p0, false);
    if (bare.equals("youtube.com") && p0 != null) {
      if (p0.equals("watch") && ytId(url.param("v"))) return youtube(url.param("v"), false);
      if ((p0.equals("shorts") || p0.equals("live") || p0.equals("embed")) && ytId(p1)) return youtube(p1, p0.equals("shorts"));
    }
    if (TikTok.isTikTok(host)) {
      int i = parts.indexOf("video");
      String id = i >= 0 ? Util.at(parts, i + 1) : null;
      if (id != null && Util.is(TT_ID, id)) {
        String at = TikTok.atPart(parts);
        return Js.obj("platform", "tiktok", "videoId", id, "user", at != null ? Util.decodeURIComponent(at.substring(1)) : null);
      }
      if (TikTok.isShort(host, parts)) return Js.obj("platform", "tiktok", "shortUrl", url.href());
    }
    throw new UserError(
        "Lien non reconnu : colle le lien d’une vidéo YouTube (youtube.com/watch?v=…, youtu.be/…, /shorts/…) ou TikTok (tiktok.com/@pseudo/video/…).");
  }

  private static Map<String, Object> youtube(Object videoId, boolean isShort) {
    return Js.obj("platform", "youtube", "videoId", videoId, "short", isShort);
  }

  /** Read the current numbers of one video. */
  public static Map<String, Object> fetchVideo(Map<String, Object> ref, Net net) {
    if ("tiktok".equals(Util.prop(ref, "platform")) && Js.truthy(ref.get("shortUrl"))) {
      Net.Reply r = net.text(Js.string(ref.get("shortUrl")), TikTok.headers());
      Matcher m = TT_VIDEO_URL.matcher(Js.string(r.url));
      if (!m.find()) throw new UserError("Ce lien court TikTok ne mène pas à une vidéo.");
      ref = Js.obj("platform", "tiktok", "videoId", m.group(2), "user", m.group(1));
    }
    Object id = Js.get(ref, "videoId");
    if ("youtube".equals(ref.get("platform"))) {
      Map<String, Object> w = YouTube.parseYouTubeWatch(net.text("https://www.youtube.com/watch?v=" + Js.string(id) + "&hl=en&gl=US", YouTube.headers()).text());
      Object videoId = w.get("videoId");
      Object duration = w.get("duration");
      boolean isShort = Js.truthy(ref.get("short")) || (Js.truthy(w.get("shortsEligible")) && duration != null && Js.d(duration) <= 180);
      return Js.obj(
          "ref", youtube(videoId, isShort),
          "platform", "youtube",
          "videoId", videoId,
          "url", (isShort ? "https://www.youtube.com/shorts/" : "https://www.youtube.com/watch?v=") + Js.string(videoId),
          "title", Util.any(w.get("title"), "Sans titre"),
          "author", w.get("author"),
          "accountKey", w.get("channelId"),
          "published", w.get("published"),
          "duration", duration,
          "isShort", isShort,
          "thumbUrl", "https://i.ytimg.com/vi/" + Js.string(videoId) + "/mqdefault.jpg",
          "stats", Js.obj("views", w.get("views"), "likes", w.get("likes"), "comments", w.get("comments"), "shares", null, "saves", null),
          "commentsApprox", w.get("commentsApprox"));
    }
    Object user = Util.any(Js.get(ref, "user"), "tiktok");
    String page = "https://www.tiktok.com/@" + Util.encodeURIComponent(user) + "/video/" + Js.string(id);
    Map<String, Object> d = TikTok.parseTikTokVideo(net.text(page, TikTok.headers()).text());
    Object author = Util.any(d.get("author"), user);
    return Js.obj(
        "ref", Js.obj("platform", "tiktok", "videoId", d.get("id"), "user", author),
        "platform", "tiktok",
        "videoId", d.get("id"),
        "url", "https://www.tiktok.com/@" + Js.string(author) + "/video/" + d.get("id"),
        "title", TikTok.title(d.get("desc")),
        "author", Util.any(d.get("authorName"), "@" + Js.string(author)),
        "accountKey", d.get("authorId"),
        "published", d.get("createdAt"),
        "duration", d.get("duration"),
        "isShort", false,
        "thumbUrl", d.get("coverUrl"),
        "stats", d.get("stats"),
        "commentsApprox", false);
  }
}
