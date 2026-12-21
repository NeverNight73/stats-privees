package fr.statsprivees.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.IOException;
import java.io.OutputStream;

/**
 * Statistique Réseaux on the phone, standalone: the same screens as on the PC (public/) run inside
 * this WebView, from the APK's assets/web/. The engine is Java (engine/, LocalEngine) and works on its
 * own threads, so that readings, saves and exchanges never hold the screen. Here:
 *  - the page and its requests to the engine (EngineHost);
 *  - window.Native: what needs the user (saving a file, choosing a folder, notifications).
 */
public class MainActivity extends Activity {
  static final int PICK_FILE = 42;
  static final int SAVE_FILE = 43;
  private static final int PICK_BACKUP_FOLDER = 4711;
  static final String BG = "#0f141d";

  WebView web;
  private EngineHost host;
  private ValueCallback<Uri[]> fileCallback;
  private byte[] pendingSave;
  private int versionCode = 0;
  private boolean closed;

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    try {
      PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
      versionCode = info.versionCode;
    } catch (Exception ignored) {
      // keep 0
    }
    getWindow().setStatusBarColor(Color.parseColor(BG));
    getWindow().setNavigationBarColor(Color.parseColor(BG));

    LocalEngine.get(this).start(this);
    host = new EngineHost(this, id -> runOnUiThread(() -> {
      if (!closed) web.evaluateJavascript("window.__engineAnswer && window.__engineAnswer('" + id + "')", null);
    }));
    web = new WebView(this);
    setContentView(web);
    EngineHost.configure(web);

    web.addJavascriptInterface(new Native(), "Native");
    web.setWebViewClient(new Client());
    web.setWebChromeClient(new Chrome());
    String account = state == null ? account(getIntent()) : null;
    web.loadUrl(EngineHost.HOME + (account == null ? "" : "#/compte/" + Uri.encode(account)));
  }

  /** Account touched on a widget (StatsWidget); null for an ordinary start, or a return from the recent apps. */
  private static String account(Intent i) {
    Uri u = i == null || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0 ? null : i.getData();
    return u != null && "statsprivees".equals(u.getScheme()) && "compte".equals(u.getHost()) ? u.getLastPathSegment() : null;
  }

  @Override
  protected void onNewIntent(Intent i) {
    super.onNewIntent(i);
    String account = account(i);
    if (account != null) web.evaluateJavascript("location.hash = '#/compte/' + encodeURIComponent(" + JSONObject.quote(account) + ")", null);
  }

  @Override
  protected void onDestroy() {
    closed = true;
    LocalEngine.get(this).stop(this);
    web.destroy();
    super.onDestroy();
  }

  @Override
  protected void onStop() {
    super.onStop();
    LocalEngine.get(this).flush();
  }

  // ---------- the app's files and pages ----------

  private class Client extends WebViewClient {
    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
      return host.intercept(request);
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
      Uri u = request.getUrl();
      if (EngineHost.HOST.equals(u.getHost())) return false;
      openExternal(u); // YouTube/TikTok links open in the browser or their app
      return true;
    }
  }

  // ---------- window.Native ----------

  private class Native extends EngineHost.Bridge {
    Native() {
      host.super();
    }

    /** Backups, CSV exports, report image: Android asks where to save them. */
    @JavascriptInterface
    public void saveFile(final String name, final String mime, String base64) {
      pendingSave = Base64.decode(base64, Base64.DEFAULT);
      runOnUiThread(new Runnable() {
        public void run() {
          Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
          i.addCategory(Intent.CATEGORY_OPENABLE);
          i.setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
          i.putExtra(Intent.EXTRA_TITLE, name);
          try {
            startActivityForResult(i, SAVE_FILE);
          } catch (ActivityNotFoundException e) {
            Toast.makeText(MainActivity.this, StatsWidget.text(MainActivity.this, "cannot_save_here"), Toast.LENGTH_LONG).show();
          }
        }
      });
    }

    /** Automatic backup (BackupFolder). */
    @JavascriptInterface
    public void backupChoose() {
      runOnUiThread(new Runnable() {
        public void run() {
          Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
          i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
          try {
            startActivityForResult(i, PICK_BACKUP_FOLDER);
          } catch (ActivityNotFoundException e) {
            Toast.makeText(MainActivity.this, StatsWidget.text(MainActivity.this, "cannot_pick_folder"), Toast.LENGTH_LONG).show();
          }
        }
      });
    }

    /** Only when the person turns notifications on, never at startup. */
    @JavascriptInterface
    public void askNotifications() {
      runOnUiThread(new Runnable() {
        public void run() {
          if (!Notifier.ask(MainActivity.this)) notificationsChanged();
        }
      });
    }

    @JavascriptInterface
    public void setNotifications(boolean on) {
      Notifier.set(MainActivity.this, on);
    }

    /** The widgets in place and their styles (WidgetConfig). */
    @JavascriptInterface
    public void widgetSettings() {
      runOnUiThread(() -> startActivity(new Intent(MainActivity.this, WidgetConfig.class)));
    }

    @JavascriptInterface
    public int version() {
      return versionCode;
    }
  }

  private void notificationsChanged() {
    web.evaluateJavascript("window.__notificationsChanged && window.__notificationsChanged()", null);
  }

  @Override
  public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
    if (request != Notifier.PERMISSION_REQUEST) return;
    RefreshJob.periodic(this);
    notificationsChanged();
  }

  @Override
  protected void onResume() {
    super.onResume();
    RefreshJob.periodic(this); // lost on reboot, or allowed again in Android's settings
  }

  // ---------- file picker (import a backup), back button ----------

  private class Chrome extends WebChromeClient {
    @Override
    public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
      if (fileCallback != null) fileCallback.onReceiveValue(null);
      fileCallback = callback;
      try {
        startActivityForResult(params.createIntent(), PICK_FILE);
        return true;
      } catch (ActivityNotFoundException e) {
        fileCallback = null;
        return false;
      }
    }
  }

  @Override
  protected void onActivityResult(int request, int result, Intent data) {
    if (request == PICK_FILE && fileCallback != null) {
      fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
      fileCallback = null;
      return;
    }
    if (request == SAVE_FILE) {
      byte[] bytes = pendingSave;
      pendingSave = null;
      if (result == RESULT_OK && data != null && data.getData() != null && bytes != null) {
        try (OutputStream o = getContentResolver().openOutputStream(data.getData())) {
          o.write(bytes);
          Toast.makeText(this, StatsWidget.text(this, "file_saved"), Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
          Toast.makeText(this, StatsWidget.text(this, "save_failed"), Toast.LENGTH_LONG).show();
        }
      }
      return;
    }
    if (request == PICK_BACKUP_FOLDER) {
      if (result == RESULT_OK && data != null && data.getData() != null) {
        try {
          BackupFolder.remember(this, data.getData());
          web.evaluateJavascript("window.__backupChosen && window.__backupChosen()", null);
        } catch (SecurityException e) {
          Toast.makeText(this, StatsWidget.text(this, "folder_refused"), Toast.LENGTH_LONG).show();
        }
      }
      return;
    }
    super.onActivityResult(request, result, data);
  }

  @Override
  public void onBackPressed() {
    if (web.canGoBack()) web.goBack();
    else super.onBackPressed();
  }

  // ---------- helpers ----------

  private void openExternal(Uri u) {
    try {
      startActivity(new Intent(Intent.ACTION_VIEW, u));
    } catch (ActivityNotFoundException e) {
      Toast.makeText(this, StatsWidget.text(this, "no_app_for_link"), Toast.LENGTH_SHORT).show();
    }
  }

}
