package fr.statsprivees.app.engine;

import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.function.Supplier;

/**
 * The /api/ routes of server.js answered by the Java engine: same status, same headers that matter
 * (content-type, content-disposition) and the same body bytes as server.js. The Wi-Fi access of the PC
 * (login, logout, lan) does not exist on a phone. Without readings (see Readings), request() returns
 * null for the routes that need them.
 *
 * Every access to the database holds the store's lock. The routes that read the networks (see readings)
 * take it only around the database, never while they wait for a site: the screens keep answering.
 */
public final class Api {
  /** What the database alone cannot do: readings in progress, timers, image files. */
  public interface Hooks {
    boolean isRefreshing(String id);

    void reschedule();

    /** Drop the images whose name starts with prefix, except those starting with one of keepFor. */
    void removeMedia(String prefix, List<String> keepFor);

    Hooks NONE = new Hooks() {
      @Override
      public boolean isRefreshing(String id) {
        return false;
      }

      @Override
      public void reschedule() {}

      @Override
      public void removeMedia(String prefix, List<String> keepFor) {}
    };
  }

  /** The readings of the networks (tracker.js, health.js). Blocking calls, made without the store's lock. */
  public interface Readings extends Hooks {
    Map<String, Object> addAccount(String platform, String input);

    /** @return null when the account was deleted meanwhile */
    Map<String, Object> refreshAccount(String id);

    /** Starts reading everything on another thread. @return false when that was already running */
    boolean startRefreshAll();

    Map<String, Object> status();

    Map<String, Object> addVideo(String input);

    /** @return null when the video was deleted meanwhile */
    Map<String, Object> refreshVideo(String id);

    Map<String, Object> healthInfo();

    void healthCheck();

    /** The newer release published, or null. */
    Map<String, Object> update();

    Backup backup();
  }

  /** An answer: status, lower-case headers, body text (UTF-8 when sent). */
  public static final class Response {
    public final int status;
    public final Map<String, String> headers;
    public final String body;

    Response(int status, Map<String, String> headers, String body) {
      this.status = status;
      this.headers = headers;
      this.body = body;
    }
  }

  /** Error shown to the user, like UserError in src/util.js. */
  public static final class UserError extends Errors.UserError {
    public UserError(String message) {
      super(message);
    }

    public UserError(String message, int status) {
      super(message, status);
    }
  }

  /** public/lib/version.js; the app sets it when it starts the engine. */
  public static volatile String version = "0.0.0";
  /** Math.random().toString(36).slice(2, 6) of server.js: 4 letters or digits to make ids unique. */
  public static volatile Supplier<String> randomSuffix = () -> {
    StringBuilder s = new StringBuilder(Long.toString((long) (Math.random() * 1679616L), 36));
    while (s.length() < 4) s.insert(0, '0');
    return s.toString();
  };

  private static final double DAY = 86400000.0;
  private static final double HOUR = 3600000.0;
  /** Date.UTC(2005, 0, 1): no reading can be older. */
  private static final double OLDEST = 1104537600000.0;

  private final Store store;
  private final Hooks hooks;
  /** null: database only. */
  private final Readings readings;
  /** Summaries kept until the data changes or a minute passes (see summarize in server.js). */
  private final Map<String, Object[]> summaries = new LinkedHashMap<>();

  public Api(Store store, Hooks hooks) {
    this.store = store;
    this.hooks = hooks == null ? Hooks.NONE : hooks;
    this.readings = hooks instanceof Readings ? (Readings) hooks : null;
  }

  public Store store() {
    return store;
  }

  /**
   * One request, as the page sends it to local.request(method, url, body).
   * @param body JSON text, or null when there is none
   * @return the answer, or null when this route is still answered by the JavaScript engine
   */
  public Response request(String method, String url, String body) {
    try {
      Route r = new Route(url);
      if (notHere(method, r.r0, r.r1, r.r2)) return null;
      Body b = new Body(body);
      Response read = readings == null ? null : readings(method, r, b);
      if (read != null) return read;
      synchronized (store) {
        return api(method, r, b);
      }
    } catch (RuntimeException e) {
      // onRequest in server.js: an error carrying a 4xx/5xx status answers with it and its message
      Integer s = e instanceof Errors.UserError ? (Integer) ((Errors.UserError) e).status
          : e instanceof Errors.ScrapeError ? (Integer) ((Errors.ScrapeError) e).status
          : e instanceof Net.FetchError ? ((Net.FetchError) e).status
          : null;
      int status = s != null && s >= 400 && s < 600 ? s : 500;
      return json(status, Js.obj("error", status == 500 ? "Erreur interne du serveur." : e.getMessage()));
    }
  }

  /** True when this request still needs the readings and there are none. */
  private boolean notHere(String m, String r0, String r1, String r2) {
    if (r0 == null) return false;
    switch (r0) {
      case "health":
      case "refresh-all":
      case "status":
      case "update":
      case "backup":
        return readings == null;
      case "accounts":
      case "videos":
        return readings == null && m.equals("POST") && (empty(r1) || "refresh".equals(r2));
      default:
        return false;
    }
  }

  /** The address split like in api() of server.js: /api/r0/r1/r2/r3?query */
  private static final class Route {
    final String r0;
    final String r1;
    final String r2;
    final String r3;
    final String query;

    Route(String url) {
      String pathPart = url;
      int hash = pathPart.indexOf('#');
      if (hash >= 0) pathPart = pathPart.substring(0, hash);
      int q = pathPart.indexOf('?');
      query = q >= 0 ? pathPart.substring(q + 1) : "";
      if (q >= 0) pathPart = pathPart.substring(0, q);
      List<String> parts = new ArrayList<>();
      for (String p : pathPart.split("/")) if (!p.isEmpty()) parts.add(p);
      if (!parts.isEmpty()) parts.remove(0); // drop "api"
      List<String> decoded = new ArrayList<>();
      try {
        for (String p : parts) decoded.add(decodeComponent(p, false));
      } catch (IllegalArgumentException e) {
        throw new UserError("Adresse invalide.");
      }
      r0 = decoded.size() > 0 ? decoded.get(0) : null;
      r1 = decoded.size() > 1 ? decoded.get(1) : null;
      r2 = decoded.size() > 2 ? decoded.get(2) : null;
      r3 = decoded.size() > 3 ? decoded.get(3) : null;
    }
  }

  /**
   * The routes that wait for the networks or for the backup folder. NOT under the store's lock: it is taken only to look at the
   * database, before and after the wait. @return null when the request is not one of them
   */
  private Response readings(String m, Route r, Body body) {
    boolean post = m.equals("POST");
    if ("accounts".equals(r.r0) && post && empty(r.r1)) {
      Map<String, Object> b = body.json();
      Map<String, Object> a = readings.addAccount(textOf(b.get("platform")), textOf(b.get("input")));
      synchronized (store) {
        return json(201, summarize(a));
      }
    }
    if ("accounts".equals(r.r0) && post && !empty(r.r1) && "refresh".equals(r.r2)) {
      synchronized (store) {
        requireAccount(r.r1);
      }
      Map<String, Object> a = readings.refreshAccount(r.r1);
      if (a == null) return json(404, Js.obj("error", "Compte supprimé."));
      synchronized (store) {
        return json(200, summarize(a));
      }
    }
    if ("videos".equals(r.r0) && post && empty(r.r1)) {
      Map<String, Object> w = readings.addVideo(textOf(body.json().get("input")));
      synchronized (store) {
        return json(201, watchSummary(w));
      }
    }
    if ("videos".equals(r.r0) && post && !empty(r.r1) && "refresh".equals(r.r2)) {
      synchronized (store) {
        if (store.getWatch(r.r1) == null) throw new UserError("Vidéo inconnue.", 404);
      }
      Map<String, Object> w = readings.refreshVideo(r.r1);
      if (w == null) return json(404, Js.obj("error", "Vidéo supprimée."));
      synchronized (store) {
        return json(200, watchSummary(w));
      }
    }
    if ("health".equals(r.r0)) {
      boolean check = "check".equals(r.r1) && post;
      if (check) readings.healthCheck();
      if (check || (empty(r.r1) && m.equals("GET"))) {
        synchronized (store) {
          return json(200, readings.healthInfo());
        }
      }
    }
    if ("backup".equals(r.r0)) {
      Backup backup = readings.backup();
      if (m.equals("PUT")) {
        Map<String, Object> patch = body.json();
        backup.update(patch);
        if (Boolean.TRUE.equals(patch.get("sync"))) backup.sync();
      } else if (post) {
        backup.run(true);
        backup.sync();
      }
      if (post || m.equals("PUT") || m.equals("GET")) return json(200, backup.status());
    }
    if ("update".equals(r.r0) && m.equals("GET")) return json(200, Js.obj("current", version, "update", readings.update()));
    if ("refresh-all".equals(r.r0) && post) return json(202, Js.obj("started", readings.startRefreshAll()));
    if ("status".equals(r.r0) && m.equals("GET")) {
      synchronized (store) {
        return json(200, readings.status());
      }
    }
    return null;
  }

  /** String(value ?? '') */
  private static String textOf(Object v) {
    return v == null || v == Js.UNDEFINED ? "" : Js.string(v);
  }

  // ---------- routes (same order as api() in server.js) ----------

  @SuppressWarnings("unchecked")
  private Response api(String m, Route route, Body body) {
    final String r0 = route.r0;
    final String r1 = route.r1;
    final String r2 = route.r2;
    final String r3 = route.r3;
    final String query = route.query;

    if ("accounts".equals(r0) && empty(r1)) {
      if (m.equals("GET")) return json(200, accounts());
    }

    if ("accounts".equals(r0) && !empty(r1)) {
      if (empty(r2)) {
        if (m.equals("GET")) {
          Map<String, Object> a = requireAccount(r1);
          List<Object> watched = new ArrayList<>();
          for (Object o : store.watchList()) {
            Map<String, Object> w = Js.map(o);
            if (Js.same(w.get("platform"), a.get("platform"))) watched.add(Js.map(w.get("ref")).get("videoId"));
          }
          String id = (String) a.get("id");
          return json(200, Js.obj("account", summarize(a), "snapshots", store.snapshots(id), "videos", store.videos(id), "watched", watched));
        }
        if (m.equals("DELETE")) {
          requireAccount(r1);
          store.removeAccount(r1);
          store.save();
          List<String> keep = new ArrayList<>();
          for (Object o : store.listAccounts()) keep.add(Js.map(o).get("id") + "_");
          hooks.removeMedia(r1 + "_", keep);
          hooks.reschedule();
          return json(204, null);
        }
      }
      if ("group".equals(r2) && m.equals("PUT")) {
        Map<String, Object> a = requireAccount(r1);
        Map<String, Object> b = body.json();
        Object group = b.containsKey("group") ? b.get("group") : Js.UNDEFINED;
        if (group != null && !"mine".equals(group) && !"rival".equals(group)) throw new UserError("Groupe inconnu.");
        a.put("group", group);
        store.save();
        return json(200, summarize(a));
      }
      if ("goal".equals(r2) && m.equals("PUT")) {
        Map<String, Object> a = requireAccount(r1);
        Map<String, Object> b = body.json();
        Object target0 = b.containsKey("target") ? b.get("target") : Js.UNDEFINED;
        if (target0 == null || "".equals(target0) || Js.toNumber(target0) == 0) {
          a.put("goal", null);
        } else {
          double target = Js.round(Js.toNumber(target0));
          if (Double.isNaN(target) || Double.isInfinite(target) || target <= 0 || target > 1e10) throw new UserError("Objectif invalide : indique un nombre d’abonnés.");
          Map<String, Object> latest = Metrics.latestValues(store.snapshots(r1));
          Object followers = latest == null ? null : latest.get("followers");
          Object current = followers == null || followers == Js.UNDEFINED ? (Object) 0L : followers;
          if (target <= Js.d(current)) throw new UserError("L’objectif doit dépasser le nombre actuel d’abonnés (" + formatFr(Js.d(current)) + ").");
          a.put("goal", Js.obj("metric", "followers", "target", Js.number(target), "start", current, "setAt", Js.nowIso(), "reachedAt", null));
        }
        store.save();
        return json(200, summarize(a));
      }
      if ("post-goal".equals(r2) && m.equals("PUT")) {
        Map<String, Object> a = requireAccount(r1);
        Object perWeek = body.json().get("perWeek");
        if (!Js.isInteger(perWeek) || Js.d(perWeek) < 0 || Js.d(perWeek) > 50) throw new UserError("Indique un nombre de vidéos par semaine entre 0 et 50.");
        a.put("postGoal", Js.obj("perWeek", Js.number(Js.d(perWeek)), "at", Js.nowIso()));
        store.save();
        return json(200, summarize(a));
      }
      if ("notes".equals(r2) && empty(r3) && m.equals("POST")) {
        Map<String, Object> a = requireAccount(r1);
        Map<String, Object> b = body.json();
        Object t0 = b.get("text");
        String text = t0 instanceof String ? Js.trim((String) t0) : "";
        if (text.isEmpty()) throw new UserError("Écris la note.");
        if (text.length() > Store.NOTE_MAX_LEN) throw new UserError("Note trop longue (" + Store.NOTE_MAX_LEN + " caractères max.).");
        Object when = b.get("t");
        double t = Js.parseDate(when == null ? (Object) Js.now() : when);
        if (Double.isNaN(t)) throw new UserError("Date invalide.");
        if (t > Js.now() + 2 * DAY) throw new UserError("La date ne peut pas être dans le futur.");
        if (t < OLDEST) throw new UserError("Date trop ancienne.");
        List<Object> notes = Js.arr(a.get("notes"));
        if (notes == null) {
          notes = new ArrayList<>();
          a.put("notes", notes);
        }
        if (notes.size() >= Store.MAX_NOTES) throw new UserError(Store.MAX_NOTES + " notes au maximum : supprime d’anciennes notes.");
        Map<String, Object> note = Js.obj("id", "n" + Long.toString(Js.now(), 36) + randomSuffix.get(), "t", Js.iso(t), "text", text);
        notes.add(note);
        notes.sort((x, y) -> Double.compare(Js.parseDate(Js.map(x).get("t")), Js.parseDate(Js.map(y).get("t"))));
        store.save();
        return json(201, note);
      }
      if ("notes".equals(r2) && !empty(r3) && m.equals("DELETE")) {
        Map<String, Object> a = requireAccount(r1);
        if (!store.removeNote((String) a.get("id"), r3)) throw new UserError("Note introuvable.", 404);
        store.save();
        return json(204, null);
      }
      if ("snapshots".equals(r2) && m.equals("POST")) {
        Map<String, Object> a = requireAccount(r1);
        Map<String, Object> snap = store.addSnapshot((String) a.get("id"), parseManualSnapshot(body.json()));
        store.save();
        return json(201, snap);
      }
      if ("snapshots".equals(r2) && m.equals("DELETE")) {
        Map<String, Object> a = requireAccount(r1);
        String t = queryParam(query, "t");
        if (!store.removeSnapshot((String) a.get("id"), t == null ? "" : t)) throw new UserError("Point introuvable.", 404);
        store.save();
        return json(204, null);
      }
      if ("snapshots.csv".equals(r2) && m.equals("GET")) {
        Map<String, Object> a = requireAccount(r1);
        List<Map<String, Object>> cols = new ArrayList<>();
        cols.add(col("date", s -> Js.map(s).get("t")));
        cols.add(col("abonnes", s -> Js.map(s).get("followers")));
        cols.add(col("abonnes_arrondi", s -> Js.truthy(Js.map(s).get("followersApprox")) ? "oui" : "non"));
        cols.add(col("vues_totales", s -> Js.map(s).get("views")));
        cols.add(col("likes_totaux", s -> Js.map(s).get("likes")));
        cols.add(col("videos", s -> Js.map(s).get("videos")));
        cols.add(col("abonnements", s -> Js.map(s).get("following")));
        cols.add(col("source", s -> Js.map(s).get("source")));
        return csv(Metrics.toCsv(store.snapshots(r1), cols), a.get("id") + "-historique.csv");
      }
      if ("videos.csv".equals(r2) && m.equals("GET")) {
        Map<String, Object> a = requireAccount(r1);
        List<Object> all = store.videos(r1);
        List<Object> current = Js.arr(Metrics.splitVideos(a, all).get("current"));
        Map<String, Object> opts = Js.obj("platform", a.get("platform"), "targets", all);
        final Map<Object, Object> scores = (Map<Object, Object>) Metrics.videoScores(current, opts).get("scores");
        List<Map<String, Object>> cols = new ArrayList<>();
        cols.add(col("publication", v -> Js.map(v).get("published")));
        cols.add(col("titre", v -> Js.map(v).get("title")));
        cols.add(col("lien", v -> Js.map(v).get("url")));
        cols.add(col("short", v -> Js.truthy(Js.map(v).get("isShort")) ? "oui" : "non"));
        cols.add(col("vues", v -> Js.map(Js.map(v).get("stats")).get("views")));
        cols.add(col("likes", v -> Js.map(Js.map(v).get("stats")).get("likes")));
        cols.add(col("commentaires", v -> Js.map(Js.map(v).get("stats")).get("comments")));
        cols.add(col("partages", v -> Js.map(Js.map(v).get("stats")).get("shares")));
        cols.add(col("favoris", v -> Js.map(Js.map(v).get("stats")).get("saves")));
        cols.add(col("engagement_pct", v -> {
          Number e = Metrics.engagementRate(Js.map(v).get("stats"));
          return e == null ? null : toFixed(e.doubleValue() * 100, 2).replace('.', ',');
        }));
        cols.add(col("vues_par_jour", v -> {
          Number x = Metrics.viewsPerDay(v);
          return x == null ? null : Js.number(Js.round(x.doubleValue()));
        }));
        cols.add(col("score", v -> {
          Map<String, Object> s = Js.map(scores.get(Js.map(v).get("id")));
          Object score = s == null ? null : s.get("score");
          return score == null || score == Js.UNDEFINED ? null : toFixed(Js.d(score), 2).replace('.', ',');
        }));
        return csv(Metrics.toCsv(all, cols), a.get("id") + "-videos.csv");
      }
    }

    // what the PC does and a phone cannot (phoneSystem in android/web/phone/boot.js)
    if ("system".equals(r0) && m.equals("GET")) return json(200, Js.obj("windows", false, "exe", false, "autostart", false, "tray", false));
    if ("autostart".equals(r0) && m.equals("POST")) {
      body.json();
      throw new UserError("Disponible uniquement sous Windows.");
    }
    // A text file the user can read and send when something goes wrong.
    if ("diagnostic".equals(r0) && m.equals("GET")) {
      Map<String, String> h = headers("text/plain; charset=utf-8");
      h.put("content-disposition", "attachment; filename=\"stats-privees-diagnostic-" + Js.nowIso().substring(0, 10) + ".txt\"");
      return new Response(200, h, Diagnostic.text(store, version));
    }
    if ("version".equals(r0) && m.equals("GET")) return json(200, Js.obj("version", version));
    if ("settings".equals(r0)) {
      if (m.equals("GET")) return json(200, store.settings());
      if (m.equals("PUT")) {
        Map<String, Object> s = store.updateSettings(body.json());
        store.save();
        hooks.reschedule();
        return json(200, s);
      }
    }
    if ("report".equals(r0) && m.equals("GET")) {
      List<Object> items = new ArrayList<>();
      for (Object o : store.listAccounts()) {
        String id = (String) Js.map(o).get("id");
        items.add(Js.obj("account", o, "snaps", store.snapshots(id), "videos", store.videos(id)));
      }
      return json(200, Metrics.weeklyReport(items));
    }
    if ("videos".equals(r0)) {
      if (empty(r1) && m.equals("GET")) {
        List<Object> out = new ArrayList<>();
        for (Object w : store.watchList()) out.add(watchSummary(Js.map(w)));
        return json(200, out);
      }
      Map<String, Object> w = !empty(r1) ? store.getWatch(r1) : null;
      if (w == null) throw new UserError("Vidéo inconnue.", 404);
      if (empty(r2) && m.equals("GET")) {
        Map<String, Object> out = watchSummary(w);
        out.put("history", w.get("history"));
        return json(200, out);
      }
      if (empty(r2) && m.equals("DELETE")) {
        store.removeWatch((String) w.get("id"));
        store.save();
        hooks.removeMedia("watch_" + w.get("id"), Collections.<String>emptyList());
        hooks.reschedule();
        return json(204, null);
      }
      if ("history.csv".equals(r2) && m.equals("GET")) {
        List<Map<String, Object>> cols = new ArrayList<>();
        cols.add(col("date", h -> Js.map(h).get("t")));
        cols.add(col("vues", h -> Js.map(h).get("views")));
        cols.add(col("likes", h -> Js.map(h).get("likes")));
        cols.add(col("commentaires", h -> Js.map(h).get("comments")));
        cols.add(col("partages", h -> Js.map(h).get("shares")));
        cols.add(col("favoris", h -> Js.map(h).get("saves")));
        return csv(Metrics.toCsv(Js.arr(w.get("history")), cols), "video-" + w.get("id") + ".csv");
      }
    }
    if ("ideas".equals(r0)) {
      if (empty(r1) && m.equals("GET")) return json(200, store.ideas());
      if (empty(r1) && m.equals("POST")) {
        Map<String, Object> idea = parseIdea(body.json());
        if (!Js.truthy(idea.get("text"))) throw new UserError("Écris l’idée.");
        if (store.ideas().size() >= Store.MAX_IDEAS) throw new UserError(Store.MAX_IDEAS + " idées au maximum : supprimes-en d’anciennes.");
        Map<String, Object> raw = Js.obj("date", null);
        raw.putAll(idea);
        raw.put("id", "i" + Long.toString(Js.now(), 36) + randomSuffix.get());
        Map<String, Object> made = store.addIdea(raw);
        store.save();
        return json(201, made);
      }
      if (!empty(r1) && m.equals("PUT")) {
        Map<String, Object> made = store.updateIdea(r1, parseIdea(body.json()));
        if (made == null) throw new UserError("Idée introuvable.", 404);
        store.save();
        return json(200, made);
      }
      if (!empty(r1) && m.equals("DELETE")) {
        if (!store.removeIdea(r1)) throw new UserError("Idée introuvable.", 404);
        store.save();
        return json(204, null);
      }
    }
    if ("alerts".equals(r0) && empty(r1) && m.equals("GET")) {
      double after = Js.toNumber(queryParam(query, "after"));
      if (Double.isNaN(after)) after = 0;
      List<Object> picked = new ArrayList<>();
      for (Object o : store.alerts()) if (Js.d(Js.map(o).get("id")) > after) picked.add(o);
      if (picked.size() > 100) picked = new ArrayList<>(picked.subList(picked.size() - 100, picked.size()));
      Collections.reverse(picked);
      List<Object> items = new ArrayList<>();
      for (Object o : picked) {
        Map<String, Object> copy = new LinkedHashMap<>(Js.map(o));
        Object accountId = copy.get("accountId");
        Map<String, Object> acc = accountId instanceof String ? store.getAccount((String) accountId) : null;
        Object name = acc == null ? null : acc.get("name");
        copy.put("accountName", name == Js.UNDEFINED ? null : name);
        items.add(copy);
      }
      return json(200, Js.obj("unread", (long) store.unreadAlerts(), "lastId", store.lastAlertId(), "items", items));
    }
    if ("alerts".equals(r0) && "read".equals(r1) && m.equals("POST")) {
      int n = store.markAlertsRead();
      if (n > 0) store.save();
      return json(200, Js.obj("marked", (long) n));
    }
    if ("export".equals(r0) && m.equals("GET")) {
      String stamp = Js.nowIso().substring(0, 10);
      Map<String, String> h = headers("application/json; charset=utf-8");
      h.put("content-disposition", "attachment; filename=\"stats-privees-" + stamp + ".json\"");
      return new Response(200, h, Json.stringify(store.exportData()));
    }
    if ("import".equals(r0) && m.equals("POST")) {
      Map<String, Object> b = body.json();
      Object data = b.get("data");
      if (!(data instanceof Map || data instanceof List)) throw new UserError("Fichier de sauvegarde invalide.");
      String mode = "replace".equals(b.get("mode")) ? "replace" : "merge";
      Map<String, Object> r = new LinkedHashMap<>(store.importData(data, mode));
      store.save();
      hooks.reschedule();
      r.put("mode", mode);
      r.put("total", (long) store.listAccounts().size());
      return json(200, r);
    }
    throw new UserError("Route inconnue.", 404);
  }

  // ---------- pieces of server.js ----------

  /** GET /api/accounts. Under the store's lock. */
  List<Object> accounts() {
    List<Object> out = new ArrayList<>();
    for (Object a : store.listAccounts()) out.add(summarize(Js.map(a)));
    return out;
  }

  private Map<String, Object> requireAccount(String id) {
    Map<String, Object> a = store.getAccount(id);
    if (a == null) throw new UserError("Compte inconnu.", 404);
    return a;
  }

  /** The account, whether it is being read now, and its figures (kept until the data changes). */
  private Map<String, Object> summarize(Map<String, Object> a) {
    long now = Js.now();
    String id = (String) a.get("id");
    Object[] hit = summaries.get(id);
    long revision = store.revision();
    if (hit == null || (Long) hit[0] != revision || hit[1] != a || now - (Long) hit[2] > 60000) {
      hit = new Object[] {revision, a, now, Metrics.accountSummary(a, store.snapshots(id), store.videos(id))};
      summaries.remove(id);
      summaries.put(id, hit);
      if (summaries.size() > 200) summaries.remove(summaries.keySet().iterator().next());
    }
    Map<String, Object> out = new LinkedHashMap<>(a);
    out.put("refreshing", hooks.isRefreshing(id));
    out.put("summary", hit[3]);
    return out;
  }

  /** A followed video without its full history, plus the figures the list needs. */
  private Map<String, Object> watchSummary(Map<String, Object> w) {
    List<Object> history = Js.arr(w.get("history"));
    Map<String, Object> out = new LinkedHashMap<>(w);
    out.remove("history");
    long now = Js.now();
    Map<Long, Object> hourly = new LinkedHashMap<>();
    for (Object o : history) {
      Map<String, Object> h = Js.map(o);
      Object views = h.get("views");
      double t = Js.parseDate(h.get("t"));
      if (views != null && views != Js.UNDEFINED && now - t <= 2 * DAY) hourly.put((long) Math.floor(t / HOUR), views);
    }
    Object accountId = null;
    for (Object o : store.listAccounts()) {
      Map<String, Object> a = Js.map(o);
      if (Js.same(a.get("platform"), w.get("platform")) && Js.string(a.get("key")).equals(Js.string(w.get("accountKey")))) {
        accountId = a.get("id");
        break;
      }
    }
    out.put("points", (long) history.size());
    out.put("gain1h", Metrics.delta(history, "views", HOUR));
    out.put("gain24h", Metrics.delta(history, "views", DAY));
    out.put("rate", Metrics.recentViewRate(w, now));
    out.put("spark", new ArrayList<Object>(hourly.values()));
    out.put("accountId", accountId);
    out.put("refreshing", hooks.isRefreshing("video:" + w.get("id")));
    return out;
  }

  private static Map<String, Object> parseIdea(Map<String, Object> body) {
    Map<String, Object> out = new LinkedHashMap<>();
    if (body.containsKey("text")) {
      Object t = body.get("text");
      String text = t instanceof String ? Js.trim((String) t) : "";
      if (text.isEmpty()) throw new UserError("Écris l’idée.");
      if (text.length() > Store.IDEA_MAX_LEN) throw new UserError("Idée trop longue (" + Store.IDEA_MAX_LEN + " caractères max.).");
      out.put("text", text);
    }
    if (body.containsKey("date")) {
      Object date = body.get("date");
      if (Js.truthy(date)) {
        // /^\d{4}-\d{2}-\d{2}$/.test(date) reads String(date), then Date.parse(date)
        boolean ok = Js.string(date).matches("[0-9]{4}-[0-9]{2}-[0-9]{2}") && !Double.isNaN(Js.parseDate(Js.string(date)));
        if (!ok) throw new UserError("Date invalide.");
      }
      out.put("date", Js.truthy(date) ? date : null);
    }
    if (body.containsKey("done")) out.put("done", Boolean.TRUE.equals(body.get("done")));
    return out;
  }

  private static final String[][] SNAPSHOT_LABELS = {
    {"followers", "abonnés"}, {"views", "vues totales"}, {"likes", "likes totaux"}, {"videos", "vidéos"}, {"following", "abonnements"},
  };

  private static Map<String, Object> parseManualSnapshot(Map<String, Object> body) {
    Object t0 = body.get("t");
    double t = Js.truthy(t0) ? Js.parseDate(t0) : (double) Js.now();
    if (Double.isNaN(t)) throw new UserError("Date invalide.");
    if (t > Js.now() + 86400000.0) throw new UserError("La date ne peut pas être dans le futur.");
    if (t < OLDEST) throw new UserError("Date trop ancienne.");
    Map<String, Object> snap = Js.obj("t", Js.iso(t), "source", "manual");
    boolean any = false;
    for (String[] f : SNAPSHOT_LABELS) {
      Object v = body.containsKey(f[0]) ? body.get(f[0]) : Js.UNDEFINED;
      if (v == Js.UNDEFINED || v == null || "".equals(v)) {
        snap.put(f[0], null);
        continue;
      }
      double n = Js.toNumber(v);
      if (Double.isNaN(n) || Double.isInfinite(n) || n < 0 || n > 1e13) throw new UserError("Valeur invalide pour « " + f[1] + " » (nombre entier positif attendu).");
      snap.put(f[0], Js.number(Js.round(n)));
      any = true;
    }
    if (!any) throw new UserError("Renseigne au moins une valeur.");
    return snap;
  }

  // ---------- answers ----------

  private static Map<String, String> headers(String type) {
    Map<String, String> h = new LinkedHashMap<>();
    h.put("cache-control", "no-store");
    h.put("x-content-type-options", "nosniff");
    h.put("content-type", type);
    return h;
  }

  private static Response json(int status, Object data) {
    return new Response(status, headers("application/json; charset=utf-8"), status == 204 ? "" : Json.stringify(data));
  }

  private static Response csv(String text, String filename) {
    Map<String, String> h = headers("text/csv; charset=utf-8");
    h.put("content-disposition", "attachment; filename=\"" + filename + "\"");
    return new Response(200, h, text);
  }

  private static Map<String, Object> col(String label, Function<Object, Object> get) {
    return Js.obj("label", label, "get", get);
  }

  private static boolean empty(String s) {
    return s == null || s.isEmpty();
  }

  /** Request body: read as JSON only when a route asks for it, like readJson in server.js. */
  private static final class Body {
    private final String text;
    private Map<String, Object> parsed;

    Body(String text) {
      this.text = text;
    }

    Map<String, Object> json() {
      if (parsed != null) return parsed;
      // local.request sends content-type application/json only when there is a body
      if (text == null) throw new UserError("Content-Type application/json attendu.", 415);
      Object data;
      try {
        data = Json.parse(text.isEmpty() ? "{}" : text);
      } catch (Json.ParseException e) {
        throw new UserError("JSON invalide.");
      }
      if (!(data instanceof Map)) throw new UserError("Objet JSON attendu.");
      parsed = Js.map(data);
      return parsed;
    }
  }

  // ---------- JS functions the routes rely on ----------

  /** decodeURIComponent (plus false: bad sequences throw) or URLSearchParams decoding (plus true: '+' is a space, bad sequences stay). */
  static String decodeComponent(String s, boolean plus) {
    if (s.indexOf('%') < 0 && (!plus || s.indexOf('+') < 0)) return s;
    StringBuilder out = new StringBuilder();
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    int i = 0;
    while (i < s.length()) {
      char c = s.charAt(i);
      if (c == '%' && hexAt(s, i + 1) >= 0 && hexAt(s, i + 2) >= 0) {
        bytes.reset();
        while (i < s.length() && s.charAt(i) == '%' && hexAt(s, i + 1) >= 0 && hexAt(s, i + 2) >= 0) {
          bytes.write(hexAt(s, i + 1) * 16 + hexAt(s, i + 2));
          i += 3;
        }
        out.append(utf8(bytes.toByteArray(), plus));
        continue;
      }
      if (c == '%' && !plus) throw new IllegalArgumentException("URI malformed");
      out.append(plus && c == '+' ? ' ' : c);
      i++;
    }
    return out.toString();
  }

  private static int hexAt(String s, int i) {
    return i < s.length() ? Character.digit(s.charAt(i), 16) : -1;
  }

  /** Strict for decodeURIComponent (throws on bad UTF-8), lenient (U+FFFD) for URLSearchParams. */
  private static String utf8(byte[] b, boolean lenient) {
    CharsetDecoder d = StandardCharsets.UTF_8.newDecoder();
    CodingErrorAction act = lenient ? CodingErrorAction.REPLACE : CodingErrorAction.REPORT;
    d.onMalformedInput(act).onUnmappableCharacter(act);
    try {
      return d.decode(ByteBuffer.wrap(b)).toString();
    } catch (CharacterCodingException e) {
      throw new IllegalArgumentException("URI malformed");
    }
  }

  /** new URL(...).searchParams.get(name): the first value, or null. */
  static String queryParam(String query, String name) {
    if (query.isEmpty()) return null;
    for (String pair : query.split("&", -1)) {
      if (pair.isEmpty()) continue;
      int eq = pair.indexOf('=');
      String k = decodeComponent(eq < 0 ? pair : pair.substring(0, eq), true);
      if (k.equals(name)) return eq < 0 ? "" : decodeComponent(pair.substring(eq + 1), true);
    }
    return null;
  }

  /** Number.prototype.toFixed(digits) */
  static String toFixed(double x, int digits) {
    if (Double.isNaN(x)) return "NaN";
    if (Math.abs(x) >= 1e21) return Js.string(Js.number(x));
    if (x < 0) return "-" + toFixed(-x, digits);
    return new BigDecimal(x).setScale(digits, RoundingMode.HALF_UP).toPlainString();
  }

  /** new Intl.NumberFormat('fr-FR').format(n): groups of 3 split by a narrow no-break space. */
  static String formatFr(double n) {
    BigDecimal v = new BigDecimal(Math.abs(n)).setScale(3, RoundingMode.HALF_EVEN).stripTrailingZeros();
    String plain = v.toPlainString();
    int dot = plain.indexOf('.');
    String whole = dot < 0 ? plain : plain.substring(0, dot);
    String frac = dot < 0 ? "" : plain.substring(dot + 1);
    StringBuilder b = new StringBuilder();
    int lead = whole.length() % 3 == 0 ? 3 : whole.length() % 3;
    b.append(whole, 0, lead);
    for (int k = lead; k < whole.length(); k += 3) b.append('\u202f').append(whole, k, k + 3);
    if (!frac.isEmpty()) b.append(',').append(frac);
    return (n < 0 ? "-" : "") + b;
  }
}
