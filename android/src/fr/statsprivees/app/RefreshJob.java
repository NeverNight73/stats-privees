package fr.statsprivees.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Readings while the app is closed, so the widgets stay current and alerts can be notified. The
 * widgets ask for it about once an hour; with notifications on, a periodic job does too (not kept
 * across a reboot without RECEIVE_BOOT_COMPLETED: opening the app or a widget sets it again). The
 * engine reads only the accounts that are due (the delay chosen in Réglages). With the app open in
 * memory its own engine does it, otherwise a WebView without a screen does.
 * Everything here runs on the main thread.
 */
public class RefreshJob extends JobService {
  private static final int ID = 1;
  private static final int PERIODIC_ID = 2;
  private static final long PERIOD_MS = 60 * 60 * 1000;
  private static final long LIMIT_MS = 5 * 60 * 1000;
  private static RefreshJob running;

  private final Handler main = new Handler(Looper.getMainLooper());
  private final Runnable giveUp = new Runnable() {
    public void run() {
      finish();
    }
  };
  private JobParameters params;
  private WebView web;

  static void schedule(Context c) {
    JobScheduler scheduler = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
    if (running != null) return;
    // a delay rather than a network constraint, which would need one more permission
    scheduler.schedule(new JobInfo.Builder(ID, new ComponentName(c, RefreshJob.class))
        .setOverrideDeadline(60 * 1000)
        .build());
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
    if (running != null) return false; // both jobs share this service: one reading at a time
    params = job;
    running = this;
    main.postDelayed(giveUp, LIMIT_MS);
    try {
      MainActivity open = MainActivity.live;
      if (open != null) {
        open.web.evaluateJavascript("!!(window.__backgroundRefresh && (window.__backgroundRefresh(), true))", new ValueCallback<String>() {
          public void onReceiveValue(String started) {
            if (!"true".equals(started)) finish(); // still starting: it reads what is due by itself
          }
        });
      } else {
        startHidden();
      }
    } catch (Exception e) {
      finish(); // no WebView available right now: try again next hour
    }
    return true;
  }

  private void startHidden() {
    final EngineHost host = new EngineHost(this);
    web = new WebView(getApplicationContext());
    EngineHost.configure(web);
    web.addJavascriptInterface(host.new Bridge(), "Native");
    web.setWebViewClient(new WebViewClient() {
      @Override
      public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        return host.intercept(request);
      }

      @Override
      public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        return true; // the hidden page never leaves
      }
    });
    web.loadUrl(EngineHost.HOME + "phone/background.html");
  }

  /** From the page (window.Native.backgroundDone), on any thread. */
  static void done() {
    new Handler(Looper.getMainLooper()).post(new Runnable() {
      public void run() {
        if (running != null) running.finish();
      }
    });
  }

  /** The app is opening: stop the hidden engine first. */
  static void release() {
    if (running != null && running.web != null) running.finish();
  }

  private void stop() {
    main.removeCallbacks(giveUp);
    if (web != null) {
      web.stopLoading();
      web.destroy();
      web = null;
    }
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
