package fr.statsprivees.app;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.ListView;
import android.widget.Toast;

import org.json.JSONArray;

import java.util.ArrayList;
import java.util.List;

/** Opened by Android when the small widget is placed (or reconfigured): which account it shows. */
public class WidgetConfig extends Activity {
  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    setResult(RESULT_CANCELED); // leaving without a choice
    final int widgetId = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
    AppWidgetProviderInfo info = AppWidgetManager.getInstance(this).getAppWidgetInfo(widgetId);
    // only for our own small widget: the screen is reachable by the home screen app
    if (info == null || !getPackageName().equals(info.provider.getPackageName())
        || !StatsWidgetSmall.class.getName().equals(info.provider.getClassName())) {
      finish();
      return;
    }
    final List<String> ids = new ArrayList<>();
    List<String> names = new ArrayList<>();
    ids.add("");
    names.add(StatsWidget.text(this, "biggest_account"));
    try {
      JSONArray rows = StatsWidget.rows(this);
      for (int i = 0; i < rows.length(); i++) {
        ids.add(rows.getJSONObject(i).optString("id"));
        names.add(rows.getJSONObject(i).optString("name"));
      }
    } catch (Exception ignored) {
      // unreadable: only the automatic choice
    }
    if (ids.size() == 1) Toast.makeText(this, StatsWidget.text(this, "open_app_first"), Toast.LENGTH_LONG).show();
    ListView list = new ListView(this);
    list.setFitsSystemWindows(true);
    list.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_list_item_1, names));
    list.setOnItemClickListener(new AdapterView.OnItemClickListener() {
      @Override
      public void onItemClick(AdapterView<?> parent, View view, int position, long rowId) {
        StatsWidget.choose(WidgetConfig.this, widgetId, ids.get(position));
        setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId));
        finish();
      }
    });
    setTitle(StatsWidget.text(this, "which_account"));
    setContentView(list);
  }
}
