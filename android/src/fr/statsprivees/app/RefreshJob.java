package fr.statsprivees.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

/**
 * Readings while the app is closed, so the widgets stay current and alerts can be notified. The
 * widgets ask for it about once an hour; with notifications on, a periodic job does too (not kept
 * across a reboot without RECEIVE_BOOT_COMPLETED: opening the app or a widget sets it again). The
 * engine reads only the accounts that are due (the delay chosen in Réglages); it is the same one as
 * the open app's (LocalEngine). The callbacks run on the main thread, the reading on its own.
 */
public class RefreshJob extends JobService {
  private static final int ID = 1;
  private static final int PERIODIC_ID = 2;
  /** Asked by the arrow of a widget: at once, every account. */
  private static final int NOW_ID = 3;
  private static final long PERIOD_MS = 60 * 60 * 1000;
  private static final long LIMIT_MS = 5 * 60 * 1000;
  private static RefreshJob running;

  private final Handler main = new Handler(Looper.getMainLooper());
  private final Runnable giveUp = this::finish;
  private JobParameters params;

  static void schedule(Context c) {
    JobScheduler scheduler = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
    if (running != null) return;
    // a delay rather than a network constraint, which would need one more permission
    scheduler.schedule(new JobInfo.Builder(ID, new ComponentName(c, RefreshJob.class))
        .setOverrideDeadline(60 * 1000)
        .build());
  }

  static void now(Context c) {
    JobScheduler scheduler = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
    ComponentName service = new ComponentName(c, RefreshJob.class);
    if (android.os.Build.VERSION.SDK_INT >= 31) {
      try {
        // Android may refuse when too much was asked that way today: the ordinary way below
        if (scheduler.schedule(new JobInfo.Builder(NOW_ID, service).setExpedited(true).build()) == JobScheduler.RESULT_SUCCESS) return;
      } catch (RuntimeException e) {
        Log.w("StatsEngine", e);
      }
    }
    scheduler.schedule(new JobInfo.Builder(NOW_ID, service).setOverrideDeadline(0).build());
  }

  /** About hourly while notifications are on, so they work without a widget; cancelled otherwise. */
  static void periodic(Context c) {
    JobScheduler scheduler = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
    if (!"on".equals(Notifier.state(c))) {
      scheduler.cancel(PERIODIC_ID);
    } else if (scheduler.getPendingJob(PERIODIC_ID) == null) { // scheduling again would restart the hour
      scheduler.schedule(new JobInfo.Builder(PERIODIC_ID, new ComponentName(c, RefreshJob.class))
          .setPeriodic(PERIOD_MS)
          .build());
    }
  }

  @Override
  public boolean onStartJob(JobParameters job) {
    boolean asked = job.getJobId() == NOW_ID;
    if (running != null) { // the jobs share this service: one reading at a time
      if (asked) main.post(() -> jobFinished(job, true)); // a little later
      return asked;
    }
    params = job;
    running = this;
    main.postDelayed(giveUp, LIMIT_MS);
    final Context app = getApplicationContext();
    new Thread(() -> {
      try {
        String rows = LocalEngine.get(app).background(asked);
        if (rows != null) StatsWidget.store(app, rows);
      } catch (Throwable e) {
        Log.e("StatsEngine", "background", e); // try again next hour
      }
      if (asked) StatsWidget.refreshed(app);
      main.post(this::finish);
    }, "stats-background").start();
    return true;
  }

  private void stop() {
    main.removeCallbacks(giveUp);
    if (running == this) running = null;
  }

  private void finish() {
    if (running != this) return;
    stop();
    jobFinished(params, false);
  }

  @Override
  public boolean onStopJob(JobParameters job) {
    if (params != null && params.getJobId() == job.getJobId()) stop();
    return false;
  }
}
