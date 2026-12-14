package fr.statsprivees.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.res.Resources;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.NumberFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * Home screen widget: followers of the followed accounts, as of the last time the app was open
 * (the engine only runs inside the app). The page hands the figures over through window.Native.
 */
public class StatsWidget extends AppWidgetProvider {
  private static final String PREFS = "widget";

  static void store(Context context, String json) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        .putString("rows", json).putLong("at", System.currentTimeMillis()).apply();
    AppWidgetManager manager = AppWidgetManager.getInstance(context);
    int[] ids = manager.getAppWidgetIds(new ComponentName(context, StatsWidget.class));
    if (ids.length > 0) draw(context, manager, ids);
  }

  @Override
  public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
    draw(context, manager, ids);
  }

  private static int id(Context c, String type, String name) {
    Resources r = c.getResources();
    return r.getIdentifier(name, type, c.getPackageName());
  }

  private static void draw(Context c, AppWidgetManager manager, int[] ids) {
    RemoteViews views = new RemoteViews(c.getPackageName(), id(c, "layout", "widget"));
    String json = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("rows", null);
    long at = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong("at", 0);
    if (json != null) {
      try {
        NumberFormat nf = NumberFormat.getIntegerInstance(Locale.FRANCE);
        JSONArray rows = new JSONArray(json);
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < rows.length() && i < 6; i++) {
          JSONObject row = rows.getJSONObject(i);
          if (text.length() > 0) text.append('\n');
          text.append(row.optString("name")).append("  ").append(nf.format(row.optLong("followers")));
          if (!row.isNull("gain")) {
            long gain = row.optLong("gain");
            text.append("  (").append(gain > 0 ? "+" : "").append(nf.format(gain)).append(" /7 j)");
          }
        }
        if (text.length() > 0) views.setTextViewText(id(c, "id", "widget_rows"), text);
        views.setTextViewText(id(c, "id", "widget_title"),
            "Stats Privées · " + new SimpleDateFormat("d MMM HH:mm", Locale.FRANCE).format(new Date(at)));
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
