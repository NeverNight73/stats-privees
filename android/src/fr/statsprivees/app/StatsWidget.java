package fr.statsprivees.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Resources;
import android.net.Uri;
import android.os.Bundle;
import android.util.DisplayMetrics;
import android.util.Log;
import android.widget.RemoteViews;

import fr.statsprivees.app.widget.Widget;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Home screen widgets (this one: the list; StatsWidgetSmall: one account; StatsWidgetTotal: the sum).
 * Each is an image drawn by WidgetArt with transparent places over it: an account opens its page, the
 * arrow reads everything again. The engine hands the figures over while the app is open, and about
 * once an hour otherwise (RefreshJob).
 */
public class StatsWidget extends AppWidgetProvider {
  private static final String REFRESH = "fr.statsprivees.app.WIDGET_REFRESH";
  static final Class<?>[] PROVIDERS = {StatsWidgetSmall.class, StatsWidget.class, StatsWidgetTotal.class};
  static final Widget.Kind[] KINDS = {Widget.Kind.COUNTER, Widget.Kind.LIST, Widget.Kind.TOTAL};
  private static final ExecutorService DRAWING = Executors.newSingleThreadExecutor(r -> {
    Thread t = new Thread(r, "stats-widget");
    t.setDaemon(true);
    return t;
  });

  // ---------- what the widgets are drawn from ----------

  /** New figures. Draws before it returns: never on the thread of the screen. */
  static void store(Context c, String rows) {
    WidgetArt.prefs(c).edit().putString("rows", rows).putLong("at", System.currentTimeMillis()).apply();
    drawAll(c);
  }

  /** Colours of the app's theme. */
  static void theme(Context c, String json) {
    WidgetArt.prefs(c).edit().putString("theme", json).apply();
    later(() -> drawAll(c));
  }

  /** Style and account of one widget (`account` "" = the biggest). */
  static void choose(Context c, int widgetId, String style, String account) {
    WidgetArt.prefs(c).edit().putString("style_" + widgetId, style).putString("pick_" + widgetId, account).apply();
    later(() -> draw(c, new int[] {widgetId}));
  }

  static String style(Context c, int widgetId) {
    return WidgetArt.prefs(c).getString("style_" + widgetId, Widget.DEFAULT);
  }

  static String pick(Context c, int widgetId) {
    return WidgetArt.prefs(c).getString("pick_" + widgetId, "");
  }

  /** The reading asked by the arrow is over. Draws before it returns. */
  static void refreshed(Context c) {
    WidgetArt.prefs(c).edit().remove("busy").apply();
    drawAll(c);
  }

  /** null = not one of our widgets */
  static Widget.Kind kind(Context c, int widgetId) {
    AppWidgetProviderInfo info = AppWidgetManager.getInstance(c).getAppWidgetInfo(widgetId);
    if (info == null || !c.getPackageName().equals(info.provider.getPackageName())) return null;
    for (int i = 0; i < PROVIDERS.length; i++) if (PROVIDERS[i].getName().equals(info.provider.getClassName())) return KINDS[i];
    return null;
  }

  static int[] ids(Context c, Class<?> provider) {
    return AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c, provider));
  }

  // ---------- calls from Android ----------

  @Override
  public void onUpdate(Context c, AppWidgetManager manager, int[] ids) {
    drawing(c, ids);
    RefreshJob.schedule(c);
  }

  @Override
  public void onAppWidgetOptionsChanged(Context c, AppWidgetManager manager, int widgetId, Bundle options) {
    drawing(c, new int[] {widgetId});
  }

  @Override
  public void onDeleted(Context c, int[] ids) {
    SharedPreferences.Editor edit = WidgetArt.prefs(c).edit();
    for (int widgetId : ids) edit.remove("pick_" + widgetId).remove("style_" + widgetId);
    edit.apply();
  }

  @Override
  public void onReceive(Context c, Intent intent) {
    if (!REFRESH.equals(intent.getAction())) {
      super.onReceive(c, intent);
      return;
    }
    long now = System.currentTimeMillis();
    if (Math.abs(now - WidgetArt.prefs(c).getLong("busy", 0)) < WidgetArt.BUSY_MS) return; // already at it
    WidgetArt.prefs(c).edit().putLong("busy", now).apply();
    RefreshJob.now(c);
    drawing(c, null);
  }

  /** Draws on its own thread, while Android keeps the app awake for it. @param ids null = all of them */
  private void drawing(Context c, int[] ids) {
    PendingResult call = goAsync();
    later(() -> {
      try {
        if (ids == null) drawAll(c);
        else draw(c, ids);
      } finally {
        if (call != null) call.finish();
      }
    });
  }

  private static void later(Runnable r) {
    DRAWING.execute(() -> {
      try {
        r.run();
      } catch (RuntimeException e) {
        Log.e("StatsWidget", "draw", e); // the previous image stays
      }
    });
  }

  // ---------- drawing ----------

  private static int id(Context c, String type, String name) {
    Resources r = c.getResources();
    return r.getIdentifier(name, type, c.getPackageName());
  }

  /** Text of res/values(-en)/strings.xml, in the phone’s language. */
  static String text(Context c, String name, Object... args) {
    return c.getString(id(c, "string", name), args);
  }

  private static void drawAll(Context c) {
    int count = 0;
    int[][] all = new int[PROVIDERS.length][];
    for (int i = 0; i < all.length; i++) count += (all[i] = ids(c, PROVIDERS[i])).length;
    int[] ids = new int[count];
    for (int[] some : all) for (int widgetId : some) ids[--count] = widgetId;
    draw(c, ids);
  }

  /** One at a time: the last figures handed over must be the last drawn. */
  private static synchronized void draw(Context c, int[] ids) {
    if (ids.length == 0) return;
    WidgetArt art = new WidgetArt(c, false);
    for (int widgetId : ids) {
      Widget.Kind kind = kind(c, widgetId);
      if (kind == null) continue;
      try {
        update(c, art, widgetId, kind);
      } catch (RuntimeException e) {
        Log.e("StatsWidget", "widget " + widgetId, e); // the others still get drawn
      }
    }
  }

  private static void update(Context c, WidgetArt art, int widgetId, Widget.Kind kind) {
    AppWidgetManager manager = AppWidgetManager.getInstance(c);
    Bundle o = manager.getAppWidgetOptions(widgetId);
    boolean small = kind == Widget.Kind.COUNTER;
    int minW = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
    int maxW = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 0);
    int minH = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0);
    int maxH = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
    if (minW <= 0) minW = small ? 169 : 340; // some home screens never tell
    if (minH <= 0) minH = small ? 169 : 180;
    maxW = Math.max(minW, maxW);
    maxH = Math.max(minH, maxH);
    // the narrow and high size is the portrait one, the wide and low size the landscape one
    boolean turns = maxW != minW || maxH != minH;
    RemoteViews views = views(c, art, widgetId, kind, minW, maxH, turns);
    if (turns) views = new RemoteViews(views(c, art, widgetId, kind, maxW, minH, true), views);
    manager.updateAppWidget(widgetId, views);
  }

  /** @param shared the other orientation takes its part of the memory allowed (1.5 screens) */
  private static RemoteViews views(Context c, WidgetArt art, int widgetId, Widget.Kind kind, float w, float h, boolean shared) {
    DisplayMetrics screen = c.getResources().getDisplayMetrics();
    double most = (double) screen.widthPixels * screen.heightPixels * (shared ? .6 : 1.2);
    float density = (float) Math.min(screen.density, Math.sqrt(most / (w * h)));
    WidgetArt.Drawing d = art.draw(kind, style(c, widgetId), pick(c, widgetId), w, h, density);
    RemoteViews views = new RemoteViews(c.getPackageName(), id(c, "layout", "widget"));
    int image = id(c, "id", "widget_image");
    int areas = id(c, "id", "widget_areas");
    views.setImageViewBitmap(image, d.image);
    views.setOnClickPendingIntent(image, open(c, null));
    views.removeAllViews(areas);
    float px = screen.density;
    for (Widget.Area a : d.areas) {
      RemoteViews touch = new RemoteViews(c.getPackageName(), id(c, "layout", "widget_area"));
      touch.setViewPadding(id(c, "id", "widget_area"), Math.round(a.x * px), Math.round(a.y * px), Math.round((w - a.x - a.w) * px), Math.round((h - a.y - a.h) * px));
      int button = id(c, "id", "widget_touch");
      touch.setContentDescription(button, a.label);
      touch.setOnClickPendingIntent(button, a.account == null ? refresh(c) : open(c, a.account));
      views.addView(areas, touch);
    }
    return views;
  }

  private static final int FLAGS = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

  /** The app, on the page of an account when there is one. */
  private static PendingIntent open(Context c, String account) {
    Intent i = new Intent(c, MainActivity.class);
    // different addresses: otherwise Android would take them all for the same intent
    if (account != null) i.setData(new Uri.Builder().scheme("statsprivees").authority("compte").appendPath(account).build());
    return PendingIntent.getActivity(c, 0, i, FLAGS);
  }

  private static PendingIntent refresh(Context c) {
    return PendingIntent.getBroadcast(c, 0, new Intent(c, StatsWidget.class).setAction(REFRESH), FLAGS);
  }
}
