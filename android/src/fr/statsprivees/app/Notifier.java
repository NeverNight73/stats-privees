package fr.statsprivees.app;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

/** The app's alerts as Android notifications. Off until the person turns them on. */
final class Notifier {
  static final int PERMISSION_REQUEST = 4712;
  private static final String PERMISSION = "android.permission.POST_NOTIFICATIONS"; // Android 13+
  private static final String CHANNEL = "alerts";

  private Notifier() {}

  private static SharedPreferences prefs(Context c) {
    return c.getSharedPreferences("notifications", Context.MODE_PRIVATE);
  }

  private static NotificationManager manager(Context c) {
    return (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
  }

  private static boolean granted(Context c) {
    return Build.VERSION.SDK_INT < 33 || c.checkSelfPermission(PERMISSION) == PackageManager.PERMISSION_GRANTED;
  }

  /** "on", "off", or "denied" (Android blocks them although they were asked for). */
  static String state(Context c) {
    SharedPreferences p = prefs(c);
    boolean blocked = !granted(c) || !manager(c).areNotificationsEnabled();
    // before the first request, Android 13+ reports them as blocked: that is only "off"
    if (blocked) return Build.VERSION.SDK_INT < 33 || p.getBoolean("asked", false) ? "denied" : "off";
    return p.getBoolean("on", false) ? "on" : "off";
  }

  static void set(Context c, boolean on) {
    prefs(c).edit().putBoolean("on", on).apply();
    RefreshJob.periodic(c);
  }

  /** The person turned them on: ask Android if needed. True when a dialog was opened. */
  static boolean ask(Activity a) {
    prefs(a).edit().putBoolean("on", true).apply();
    if (!granted(a)) {
      prefs(a).edit().putBoolean("asked", true).apply();
      a.requestPermissions(new String[] {PERMISSION}, PERMISSION_REQUEST);
      return true;
    }
    RefreshJob.periodic(a);
    return false;
  }

  /** One notification per alert key: the same alert never shows twice. */
  @SuppressWarnings("deprecation")
  static void show(Context c, String key, String title, String body) {
    if (key == null || !"on".equals(state(c))) return;
    NotificationManager nm = manager(c);
    Notification.Builder b;
    if (Build.VERSION.SDK_INT >= 26) {
      nm.createNotificationChannel(new NotificationChannel(CHANNEL, StatsWidget.text(c, "notification_channel"), NotificationManager.IMPORTANCE_DEFAULT));
      b = new Notification.Builder(c, CHANNEL);
    } else {
      b = new Notification.Builder(c);
    }
    int id = key.hashCode();
    Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    b.setSmallIcon(c.getResources().getIdentifier("ic_notification", "drawable", c.getPackageName()))
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(new Notification.BigTextStyle().bigText(body))
        .setContentIntent(PendingIntent.getActivity(c, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
        .setAutoCancel(true);
    nm.notify(id, b.build());
  }
}
