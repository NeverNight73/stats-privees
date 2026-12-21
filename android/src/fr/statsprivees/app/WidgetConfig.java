package fr.statsprivees.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import fr.statsprivees.app.widget.Look;
import fr.statsprivees.app.widget.Widget;

import org.json.JSONArray;
import org.json.JSONException;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * How one widget looks: its style, by category, and for the counter its account. Opened by Android
 * when a widget is placed or changed. Opened by the app's settings without a widget: the widgets in
 * place, and the ones that can be added.
 */
public class WidgetConfig extends Activity {
  private static final String[] NAMES = {"counter", "list", "total"};

  private int widgetId;
  /** null = the list of the widgets */
  private Widget.Kind kind;
  private String style;
  private String account;
  private Look look;
  private float dp;
  private LinearLayout page;
  private volatile boolean closed;
  private final Map<String, View> cards = new LinkedHashMap<>();
  private final Map<String, ImageView> images = new LinkedHashMap<>();

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    widgetId = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
    if (widgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
      kind = StatsWidget.kind(this, widgetId);
      if (kind == null) { // the screen is reachable by the home screen app: only for our own widgets
        setResult(RESULT_CANCELED);
        finish();
        return;
      }
      style = StatsWidget.style(this, widgetId);
      account = StatsWidget.pick(this, widgetId);
      // leaving without a choice keeps the widget as it is; Android leaves its first drawing to us
      setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId));
      StatsWidget.choose(getApplicationContext(), widgetId, style, account);
      if (state != null) {
        style = state.getString("style", style);
        account = state.getString("account", account);
      }
    }
    dp = getResources().getDisplayMetrics().density;
    look = WidgetArt.look(this, WidgetArt.prefs(this).getString("theme", null));
    getWindow().setStatusBarColor(look.panel);
    boolean light = Look.luminance(look.panel) > .3;
    // before Android 8 the buttons at the bottom are always white
    getWindow().setNavigationBarColor(light && Build.VERSION.SDK_INT < 26 ? 0xFF000000 : look.panel);
    getWindow().getDecorView().setSystemUiVisibility(!light ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | (Build.VERSION.SDK_INT >= 26 ? View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0));

    LinearLayout root = column();
    root.setBackgroundColor(look.panel);
    root.setFitsSystemWindows(true);
    page = column();
    page.setPadding(px(16), px(12), px(16), px(24));
    ScrollView scroll = new ScrollView(this);
    scroll.addView(page);
    root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
    if (kind != null) {
      one();
      TextView save = button(text("widget_save"), true);
      save.setOnClickListener(v -> {
        StatsWidget.choose(getApplicationContext(), widgetId, style, account);
        finish();
      });
      LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(-1, -2);
      at.setMargins(px(16), px(8), px(16), px(12));
      root.addView(save, at);
    }
    setContentView(root);
  }

  @Override
  protected void onResume() {
    super.onResume();
    if (kind != null || page == null) return;
    page.removeAllViews(); // a widget may have been added or changed meanwhile
    images.clear();
    all();
  }

  @Override
  protected void onSaveInstanceState(Bundle state) {
    super.onSaveInstanceState(state);
    state.putString("style", style);
    state.putString("account", account);
  }

  @Override
  protected void onDestroy() {
    closed = true;
    super.onDestroy();
  }

  // ---------- one widget ----------

  private void one() {
    title(text("widget_style_title"));
    if (kind == Widget.Kind.COUNTER) accounts();
    // two counters, or one wide widget, across a phone; more on a tablet
    boolean small = kind == Widget.Kind.COUNTER;
    float width = getResources().getConfiguration().screenWidthDp - 32;
    int across = Math.max(1, (int) ((width + 12) / (small ? 162 : 320)));
    float cell = (width - 12 * (across - 1)) / across;
    float w = cell - 28; // edges of the card and of the wallpaper
    float h = small ? w : w * .56f;
    for (int f = 0; f < Widget.FAMILIES.length; f++) {
      heading(text("widget_family_" + (f + 1)), text("widget_family_" + (f + 1) + "_about"));
      LinearLayout line = null;
      String letters = Widget.FAMILIES[f];
      for (int i = 0; i < letters.length(); i++) {
        if (i % across == 0) {
          line = new LinearLayout(this);
          LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(-1, -2);
          at.topMargin = px(12);
          page.addView(line, at);
        }
        String s = letters.substring(i, i + 1);
        String name = "widget_style_" + s.toLowerCase(Locale.ROOT);
        View card = card(s, h, text(name), text(name + "_about"));
        card.setOnClickListener(v -> {
          style = s;
          mark();
        });
        cards.put(s, card);
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(px(cell), -2);
        if (i % across > 0) at.leftMargin = px(12);
        line.addView(card, at);
      }
    }
    mark();
    previews(w, h);
  }

  /** The account of a counter, chosen in a list. */
  private void accounts() {
    List<String> ids = new ArrayList<>();
    List<String> names = new ArrayList<>();
    ids.add("");
    names.add(text("biggest_account"));
    try {
      JSONArray rows = new JSONArray(WidgetArt.prefs(this).getString("rows", "[]"));
      for (int i = 0; i < rows.length(); i++) {
        ids.add(rows.getJSONObject(i).optString("id"));
        names.add(rows.getJSONObject(i).optString("name"));
      }
    } catch (JSONException e) {
      // unreadable: only the automatic choice
    }
    heading(text("which_account"), ids.size() == 1 ? text("open_app_first") : null);
    if (!ids.contains(account)) account = "";
    TextView current = button(names.get(ids.indexOf(account)), false);
    current.setOnClickListener(v -> new AlertDialog.Builder(this)
        .setTitle(text("which_account"))
        .setSingleChoiceItems(names.toArray(new String[0]), ids.indexOf(account), (dialog, i) -> {
          account = ids.get(i);
          current.setText(names.get(i));
          previews(previewWidth, previewHeight);
          dialog.dismiss();
        })
        .show());
    LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(-1, -2);
    at.topMargin = px(10);
    page.addView(current, at);
  }

  /** A preview on something like a wallpaper, for the styles that let it show, and its name. */
  private View card(String key, float height, String name, String about) {
    LinearLayout card = column();
    card.setPadding(px(4), px(4), px(4), px(4));
    ImageView image = new ImageView(this);
    image.setScaleType(ImageView.ScaleType.FIT_CENTER);
    image.setPadding(px(10), px(10), px(10), px(10));
    GradientDrawable back = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[] {0xFF7A4B52, 0xFF35508F});
    back.setCornerRadius(px(14));
    image.setBackground(back);
    card.addView(image, new LinearLayout.LayoutParams(-1, px(height + 20)));
    images.put(key, image);
    TextView v = label(name, 15, look.ink, true);
    v.setPadding(px(6), px(8), px(6), 0);
    card.addView(v);
    v = label(about, 13, look.ink2, false);
    v.setPadding(px(6), px(2), px(6), px(6));
    card.addView(v);
    return card;
  }

  private void mark() {
    for (Map.Entry<String, View> e : cards.entrySet()) {
      boolean on = e.getKey().equals(style);
      GradientDrawable frame = new GradientDrawable();
      frame.setColor(on ? look.tone : look.panel);
      frame.setCornerRadius(px(18));
      if (on) frame.setStroke(px(2), look.accent);
      e.getValue().setBackground(ripple(frame));
      e.getValue().setSelected(on);
    }
  }

  private float previewWidth;
  private float previewHeight;
  /** Which order of previews is the last: the older ones are given up. */
  private volatile int order;

  /** Every style with the real figures, one after the other. */
  private void previews(float w, float h) {
    previewWidth = w;
    previewHeight = h;
    int mine = ++order;
    String pick = account;
    Context c = getApplicationContext();
    List<String> styles = new ArrayList<>(images.keySet());
    background(() -> {
      WidgetArt art = new WidgetArt(c, true);
      for (String s : styles) {
        if (closed || mine != order) return;
        show(s, art.draw(kind, s, pick, w, h, Math.min(dp, 2.5f)).image, mine);
      }
    });
  }

  private void show(String key, Bitmap image, int from) {
    runOnUiThread(() -> {
      ImageView v = from == order ? images.get(key) : null;
      if (v != null) v.setImageBitmap(image);
    });
  }

  private static void background(Runnable r) {
    new Thread(() -> {
      try {
        r.run();
      } catch (RuntimeException e) {
        Log.e("StatsWidget", "preview", e);
      }
    }, "stats-preview").start();
  }

  // ---------- all of them ----------

  private void all() {
    title("Widgets");
    int mine = ++order;
    float width = Math.min(480, getResources().getConfiguration().screenWidthDp - 32);
    Context c = getApplicationContext();
    WidgetArt[] art = new WidgetArt[1];
    List<Runnable> work = new ArrayList<>();
    for (int k = 0; k < NAMES.length; k++) {
      Widget.Kind of = StatsWidget.KINDS[k];
      boolean small = of == Widget.Kind.COUNTER;
      float w = small ? 150 : width - 28;
      float h = small ? 150 : w * .56f;
      for (int id : StatsWidget.ids(this, StatsWidget.PROVIDERS[k])) {
        if (work.isEmpty()) heading(text("widget_placed"), text("widget_placed_about"));
        String its = StatsWidget.style(this, id);
        View card = card(String.valueOf(id), h, text("widget_kind_" + NAMES[k]), text("widget_style_" + its.toLowerCase(Locale.ROOT)));
        card.setBackground(ripple(new GradientDrawable()));
        card.setOnClickListener(v -> startActivity(new Intent(this, WidgetConfig.class).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)));
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(px(w + 28), -2);
        at.topMargin = px(12);
        page.addView(card, at);
        work.add(() -> show(String.valueOf(id), art[0].draw(of, its, StatsWidget.pick(c, id), w, h, Math.min(dp, 2.5f)).image, mine));
      }
    }
    if (!work.isEmpty()) background(() -> {
      art[0] = new WidgetArt(c, true);
      for (Runnable r : work) if (!closed && mine == order) r.run();
    });
    AppWidgetManager manager = AppWidgetManager.getInstance(this);
    boolean pin = Build.VERSION.SDK_INT >= 26 && manager.isRequestPinAppWidgetSupported();
    heading(text("widget_add"), text(pin ? "widget_add_about" : "widget_add_by_hand"));
    if (!pin) return;
    for (int k = 0; k < NAMES.length; k++) {
      ComponentName provider = new ComponentName(this, StatsWidget.PROVIDERS[k]);
      TextView add = button(text("widget_kind_" + NAMES[k]), false);
      add.setOnClickListener(v -> manager.requestPinAppWidget(provider, null, null));
      LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(-1, -2);
      at.topMargin = px(10);
      page.addView(add, at);
    }
  }

  // ---------- pieces ----------

  private String text(String name) {
    return StatsWidget.text(this, name);
  }

  private int px(float value) {
    return Math.round(value * dp);
  }

  private LinearLayout column() {
    LinearLayout l = new LinearLayout(this);
    l.setOrientation(LinearLayout.VERTICAL);
    return l;
  }

  private RippleDrawable ripple(GradientDrawable shape) {
    GradientDrawable mask = new GradientDrawable();
    mask.setColor(0xFFFFFFFF);
    mask.setCornerRadius(px(18));
    return new RippleDrawable(ColorStateList.valueOf(Look.alpha(look.accent, .25)), shape, mask);
  }

  private TextView label(String s, float size, int colour, boolean bold) {
    TextView v = new TextView(this);
    v.setText(s);
    v.setTextSize(size);
    v.setTextColor(colour);
    if (bold) v.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
    return v;
  }

  private void title(String s) {
    page.addView(label(s, 24, look.ink, true));
  }

  private void heading(String s, String about) {
    TextView v = label(s, 18, look.ink, true);
    v.setPadding(0, px(22), 0, 0);
    page.addView(v);
    if (about == null) return;
    v = label(about, 14, look.ink2, false);
    v.setPadding(0, px(2), 0, 0);
    page.addView(v);
  }

  private TextView button(String s, boolean main) {
    TextView v = label(s, 16, main ? look.on : look.ink, true);
    v.setGravity(Gravity.CENTER);
    v.setMinHeight(px(48));
    v.setPadding(px(16), px(10), px(16), px(10));
    GradientDrawable back = new GradientDrawable();
    back.setCornerRadius(px(18));
    back.setColor(main ? look.fill : look.tone);
    v.setBackground(ripple(back));
    return v;
  }
}
