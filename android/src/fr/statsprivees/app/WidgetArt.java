package fr.statsprivees.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;

import fr.statsprivees.app.widget.Figures;
import fr.statsprivees.app.widget.Look;
import fr.statsprivees.app.widget.Widget;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;

/**
 * Everything the widgets are drawn from (what the engine and the page handed over, the texts, the
 * pictures) and the drawing itself, by widget/. Made once, then used for several widgets. Never on
 * the thread of the screen.
 */
final class WidgetArt {
  static final String PREFS = "widget";
  /** A refresh asked by the button is over after that, whatever happened. */
  static final long BUSY_MS = 2 * 60 * 1000;
  /** Pictures decoded for one drawing: more accounts than any widget shows. */
  private static final int PICTURES = 30;

  private final Figures figures;
  private final Look look;

  /** One drawing: the image, and where it answers to a touch (in dp). */
  static final class Drawing {
    final Bitmap image;
    final List<Widget.Area> areas;

    Drawing(Bitmap image, List<Widget.Area> areas) {
      this.image = image;
      this.areas = areas;
    }
  }

  /** @param sample invented accounts when there is none yet (the choice of a style) */
  WidgetArt(Context c, boolean sample) {
    SharedPreferences prefs = prefs(c);
    long now = System.currentTimeMillis();
    Locale locale = Locale.forLanguageTag(StatsWidget.text(c, "locale"));
    List<Figures.Account> accounts = new ArrayList<>();
    long read = 0;
    try {
      JSONArray rows = new JSONArray(prefs.getString("rows", "[]"));
      long at = prefs.getLong("at", now);
      int late = (int) Math.max(0, Math.min(400, day(now) - day(at)));
      for (int i = 0; i < rows.length(); i++) {
        JSONObject row = rows.getJSONObject(i);
        accounts.add(account(row, late));
        read = Math.max(read, time(row.optString("at")));
      }
      if (read == 0) read = at;
    } catch (JSONException e) {
      accounts.clear(); // unreadable: as before the first reading
    }
    if (accounts.isEmpty() && sample) {
      accounts = sample();
      read = now;
    }
    figures = new Figures(accounts, words(c, locale, read, now, now - prefs.getLong("busy", 0) < BUSY_MS), locale);
    look = look(c, prefs.getString("theme", null));
    pictures(c, prefs);
  }

  static SharedPreferences prefs(Context c) {
    return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
  }

  Drawing draw(Widget.Kind kind, String style, String pick, float width, float height, float density) {
    Bitmap image = Bitmap.createBitmap(Math.max(1, Math.round(width * density)), Math.max(1, Math.round(height * density)), Bitmap.Config.ARGB_8888);
    Canvas canvas = new Canvas(image);
    canvas.scale(density, density);
    return new Drawing(image, Widget.draw(new CanvasPen(canvas), kind, style, figures, pick, look, width, height));
  }

  // ---------- figures ----------

  /** Days since 1970 where the phone is. */
  private static long day(long time) {
    return (time + TimeZone.getDefault().getOffset(time)) / 86400000;
  }

  /** "2026-12-21T13:05:00.000Z"; 0 when absent. */
  private static long time(String iso) {
    if (iso == null || iso.length() < 19) return 0;
    SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.ROOT);
    f.setTimeZone(TimeZone.getTimeZone("UTC"));
    try {
      return f.parse(iso.substring(0, 19)).getTime();
    } catch (ParseException e) {
      return 0;
    }
  }

  /** @param late days gone by since the rows were made: nothing is known about them */
  private static Figures.Account account(JSONObject row, int late) {
    Figures.Account a = new Figures.Account();
    a.id = row.optString("id");
    a.name = row.optString("name");
    a.platform = row.optString("platform");
    a.followers = row.optLong("followers");
    a.approx = row.optBoolean("approx");
    a.gain = row.isNull("gain") ? null : (Long) row.optLong("gain");
    a.rival = row.optBoolean("rival");
    JSONObject goal = row.optJSONObject("goal");
    if (goal != null) {
      a.goalStart = goal.optLong("start");
      a.goalTarget = goal.optLong("target");
    }
    JSONArray days = row.optJSONArray("days");
    int count = days == null ? 0 : days.length();
    a.days = new long[count];
    for (int i = late; i < count; i++) a.days[i - late] = days.optLong(i, 0); // null before the first reading
    a.image = row.isNull("avatar") ? null : row.optString("avatar"); // its name, until pictures()
    return a;
  }

  private static List<Figures.Account> sample() {
    Object[][] all = {{"youtube", "Studio Nova", 128450, 172}, {"tiktok", "nova.clips", 86310, 410}, {"twitch", "NovaLive", 12940, -5}, {"bluesky", "nova.bsky", 4215, 8}, {"telegram", "Nova infos", 960, 1}};
    int[] wave = {55, 80, 67, 118, 99, 132, 149};
    List<Figures.Account> list = new ArrayList<>();
    for (Object[] s : all) {
      Figures.Account a = new Figures.Account();
      a.platform = (String) s[0];
      a.id = a.platform;
      a.name = (String) s[1];
      a.followers = (Integer) s[2];
      a.days = new long[161];
      long gain = 0;
      for (int i = 0; i < 161; i++) {
        a.days[i] = Math.round((Integer) s[3] * wave[(i * 5 + i / 7) % 7] / 100.0 * (.3 + i / 230.0));
        if (i >= 154) gain += a.days[i];
      }
      a.gain = gain;
      list.add(a);
    }
    return list;
  }

  // ---------- pictures ----------

  /** The pictures kept by the engine, for the accounts a widget may show. */
  private void pictures(Context c, SharedPreferences prefs) {
    List<String> picked = new ArrayList<>();
    for (Map.Entry<String, ?> e : prefs.getAll().entrySet()) if (e.getKey().startsWith("pick_")) picked.add(String.valueOf(e.getValue()));
    File dir = new File(c.getFilesDir(), "data/media");
    for (int i = 0; i < figures.accounts.size(); i++) {
      Figures.Account a = figures.accounts.get(i);
      String name = a.image == null ? "" : (String) a.image;
      name = name.substring(name.lastIndexOf('/') + 1);
      a.image = (i < PICTURES || picked.contains(a.id)) && name.matches("[\\w-]{1,140}\\.img") ? picture(new File(dir, name)) : null;
    }
  }

  /** At least 200 pixels wide when the file allows it: enough for the largest place it takes. */
  private static Bitmap picture(File file) {
    BitmapFactory.Options o = new BitmapFactory.Options();
    o.inJustDecodeBounds = true;
    BitmapFactory.decodeFile(file.getPath(), o);
    int size = Math.min(o.outWidth, o.outHeight);
    if (size <= 0) return null;
    o.inJustDecodeBounds = false;
    o.inSampleSize = Math.max(1, Integer.highestOneBit(size / 200));
    return BitmapFactory.decodeFile(file.getPath(), o);
  }

  // ---------- texts and colours ----------

  private static Figures.Words words(Context c, Locale locale, long read, long now, boolean busy) {
    Figures.Words w = new Figures.Words();
    w.title = StatsWidget.text(c, "widget_title");
    w.ranking = StatsWidget.text(c, "widget_ranking");
    w.total = StatsWidget.text(c, "widget_total");
    w.week = StatsWidget.text(c, "widget_week");
    w.today = StatsWidget.text(c, "widget_today");
    w.stable = StatsWidget.text(c, "widget_stable");
    w.account = StatsWidget.text(c, "widget_account");
    w.accounts = StatsWidget.text(c, "widget_accounts");
    w.rank = StatsWidget.text(c, "widget_rank");
    w.milestone = StatsWidget.text(c, "widget_milestone");
    w.goal = StatsWidget.text(c, "widget_goal");
    w.outOf = StatsWidget.text(c, "widget_out_of");
    w.weeks = StatsWidget.text(c, "widget_weeks");
    w.empty = StatsWidget.text(c, "widget_empty");
    w.refresh = StatsWidget.text(c, "widget_refresh");
    boolean sameDay = day(read) == day(now);
    String when = new SimpleDateFormat(StatsWidget.text(c, sameDay ? "widget_time" : "widget_date"), locale).format(new Date(read));
    w.read = StatsWidget.text(c, sameDay ? "widget_read_at" : "widget_read_on").replace("{n}", when);
    if (busy) {
      w.read = StatsWidget.text(c, "widget_busy");
      w.total = w.read.substring(0, 1).toUpperCase(locale) + w.read.substring(1); // no time shown there
    }
    Calendar d = Calendar.getInstance();
    d.setTimeInMillis(now);
    d.add(Calendar.DATE, -7);
    SimpleDateFormat initial = new SimpleDateFormat("EEEEE", locale);
    for (int i = 0; i < 7; i++) {
      d.add(Calendar.DATE, 1);
      w.days[i] = initial.format(d.getTime()).toUpperCase(locale);
    }
    return w;
  }

  /** The colours of the app's theme, as the page handed them over: {mode, light: {name: colour}, dark: {…}}. */
  static Look look(Context c, String json) {
    boolean night = (c.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    if (json == null) return new Look(null, null, night);
    try {
      JSONObject t = new JSONObject(json);
      String mode = t.optString("mode");
      return new Look(colours(t.optJSONObject("light")), colours(t.optJSONObject("dark")), mode.equals("dark") || !mode.equals("light") && night);
    } catch (JSONException e) {
      return new Look(null, null, night);
    }
  }

  private static Map<String, String> colours(JSONObject o) {
    Map<String, String> out = new HashMap<>();
    if (o != null) for (Iterator<String> i = o.keys(); i.hasNext(); ) {
      String k = i.next();
      out.put(k, o.optString(k));
    }
    return out;
  }
}
