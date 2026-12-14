package fr.statsprivees.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Resources;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.NumberFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * Home screen widgets (this one: the list; StatsWidgetSmall: one big counter). The engine hands the
 * figures over through window.Native: while the app is open, and about once an hour (RefreshJob).
 */
public class StatsWidget extends AppWidgetProvider {
  private static final String PREFS = "widget";
  private static final int ROWS = 4;
  private static final int UP = 0xFF52D077;
  private static final int DOWN = 0xFFFF8A84;
  private static final int FLAT = 0xFF9AA2B3;

  static void store(Context context, String json) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        .putString("rows", json).putLong("at", System.currentTimeMillis()).apply();
    AppWidgetManager manager = AppWidgetManager.getInstance(context);
    int[] list = manager.getAppWidgetIds(new ComponentName(context, StatsWidget.class));
    if (list.length > 0) draw(context, manager, list, false);
    int[] small = manager.getAppWidgetIds(new ComponentName(context, StatsWidgetSmall.class));
    if (small.length > 0) draw(context, manager, small, true);
  }

  /** Accounts as last handed over by the page, biggest first. */
  static JSONArray rows(Context c) throws org.json.JSONException {
    return new JSONArray(c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("rows", "[]"));
  }

  /** Account shown by one small widget ("" = the biggest). */
  static void choose(Context c, int widgetId, String accountId) {
    c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("pick_" + widgetId, accountId).apply();
    draw(c, AppWidgetManager.getInstance(c), new int[] {widgetId}, true);
  }

  @Override
  public void onDeleted(Context c, int[] ids) {
    SharedPreferences.Editor edit = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
    for (int widgetId : ids) edit.remove("pick_" + widgetId);
    edit.apply();
  }

  @Override
  public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
    draw(context, manager, ids, this instanceof StatsWidgetSmall);
    RefreshJob.schedule(context);
  }

  private static int id(Context c, String type, String name) {
    Resources r = c.getResources();
    return r.getIdentifier(name, type, c.getPackageName());
  }

  /** Text of res/values(-en)/strings.xml, in the phone’s language. */
  static String text(Context c, String name, Object... args) {
    return c.getString(id(c, "string", name), args);
  }

  private static String count(NumberFormat nf, JSONObject row) {
    return (row.optBoolean("approx") ? "≈ " : "") + nf.format(row.optLong("followers"));
  }

  /** "+1 204", "−3", "" when unknown. */
  private static String gain(NumberFormat nf, JSONObject row) {
    if (row.isNull("gain")) return "";
    long g = row.optLong("gain");
    return (g > 0 ? "+" : "") + nf.format(g);
  }

  private static int colour(JSONObject row) {
    long g = row.isNull("gain") ? 0 : row.optLong("gain");
    return g > 0 ? UP : g < 0 ? DOWN : FLAT;
  }

  /** Way from the goal's starting count to its target; hidden without a goal. */
  private static void goalBar(RemoteViews views, int bar, JSONObject row) {
    JSONObject goal = row.optJSONObject("goal");
    views.setViewVisibility(bar, goal == null ? View.GONE : View.VISIBLE);
    if (goal == null) return;
    long start = goal.optLong("start");
    long span = goal.optLong("target") - start;
    long done = row.optLong("followers") - start;
    int progress = row.optLong("followers") >= goal.optLong("target") ? 1000 : span <= 0 ? 0 : (int) Math.max(0, Math.min(1000, done * 1000 / span));
    views.setProgressBar(bar, 1000, progress, false);
  }

  private static void draw(Context c, AppWidgetManager manager, int[] ids, boolean small) {
    if (small) {
      for (int widgetId : ids) draw(c, manager, new int[] {widgetId}, true, c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("pick_" + widgetId, ""));
    } else {
      draw(c, manager, ids, false, "");
    }
  }

  private static void draw(Context c, AppWidgetManager manager, int[] ids, boolean small, String pick) {
    RemoteViews views = new RemoteViews(c.getPackageName(), id(c, "layout", small ? "widget_small" : "widget"));
    SharedPreferences prefs = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    String json = prefs.getString("rows", null);
    if (json != null) {
      try {
        Locale locale = Locale.forLanguageTag(text(c, "locale"));
        NumberFormat nf = NumberFormat.getIntegerInstance(locale);
        JSONArray rows = new JSONArray(json);
        String when = new SimpleDateFormat(text(c, "date_time"), locale).format(new Date(prefs.getLong("at", 0)));
        if (rows.length() == 0) {
          // every account was removed: keep the default text
        } else if (small) {
          JSONObject row = rows.getJSONObject(0); // chosen account gone: the biggest
          for (int i = 0; i < rows.length(); i++) {
            if (!pick.isEmpty() && pick.equals(rows.getJSONObject(i).optString("id"))) row = rows.getJSONObject(i);
          }
          views.setTextViewText(id(c, "id", "widget_title"), row.optString("name"));
          views.setTextViewText(id(c, "id", "widget_figure"), count(nf, row));
          String g = gain(nf, row);
          views.setTextViewText(id(c, "id", "widget_gain"), g.isEmpty() ? text(c, "followers") : text(c, "gain_week", g));
          views.setTextColor(id(c, "id", "widget_gain"), colour(row));
          views.setTextViewText(id(c, "id", "widget_time"), text(c, "updated_at", when));
          goalBar(views, id(c, "id", "widget_goal"), row);
        } else {
          views.setTextViewText(id(c, "id", "widget_title"), text(c, "list_title", when));
          views.setViewVisibility(id(c, "id", "widget_empty"), View.GONE);
          for (int i = 0; i < ROWS; i++) {
            int n = i + 1;
            boolean shown = i < rows.length();
            // invisible, not gone: the rows that exist keep the same height with 1 or 4 accounts
            views.setViewVisibility(id(c, "id", "row" + n), shown ? View.VISIBLE : View.INVISIBLE);
            if (!shown) continue;
            JSONObject row = rows.getJSONObject(i);
            views.setTextViewText(id(c, "id", "name" + n), row.optString("name"));
            views.setTextViewText(id(c, "id", "count" + n), count(nf, row));
            views.setTextViewText(id(c, "id", "gain" + n), gain(nf, row));
            views.setTextColor(id(c, "id", "gain" + n), colour(row));
            goalBar(views, id(c, "id", "bar" + n), row);
          }
        }
      } catch (Exception ignored) {
        // keep the default text
      }
    }
    Intent open = new Intent(c, MainActivity.class);
    int flags = PendingIntent.FLAG_UPDATE_CURRENT | (android.os.Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
    views.setOnClickPendingIntent(id(c, "id", "widget_root"), PendingIntent.getActivity(c, 0, open, flags));
    manager.updateAppWidget(ids, views);
  }
}
