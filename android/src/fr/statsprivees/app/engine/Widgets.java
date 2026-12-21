package fr.statsprivees.app.engine;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

/**
 * Rows of the home screen widgets, from the accounts list (GET /api/accounts), checked against
 * test/widget-rows.js. Biggest account first: the counter shows only that one unless another was chosen.
 */
public final class Widgets {
  private Widgets() {}

  private static Object latest(Object account) {
    return Js.get(Js.get(account, "summary"), "latest");
  }

  private static boolean none(Object v) {
    return v == null || v == Js.UNDEFINED;
  }

  /** 23 weeks: the longest calendar a widget draws. */
  public static final int DAYS = 161;

  /** Followers gained on each of the last days, today last; null before the first reading. */
  public static List<Object> days(List<Object> snaps, double now, int count) {
    Map<String, Object> last = new LinkedHashMap<>();
    for (Object s : snaps) if (!none(Js.get(s, "followers"))) last.put(Metrics.dayKey(Js.get(s, "t")), Js.get(s, "followers"));
    double noon = Metrics.noon(now);
    List<Object> out = new ArrayList<>();
    Object value = null;
    String first = Metrics.dayKey(noon - count * (double) Metrics.DAY);
    for (Map.Entry<String, Object> e : last.entrySet()) if (e.getKey().compareTo(first) <= 0) value = e.getValue();
    for (int i = count - 1; i >= 0; i--) {
      Object v = last.get(Metrics.dayKey(noon - i * (double) Metrics.DAY));
      if (v == null) v = value;
      out.add(v == null || value == null ? null : Js.number(Js.d(v) - Js.d(value)));
      value = v;
    }
    return out;
  }

  public static List<Object> rows(List<Object> accounts, Function<Object, List<Object>> days) {
    List<Object> list = new ArrayList<>();
    for (Object a : accounts) if (!none(Js.get(latest(a), "followers"))) list.add(a);
    list.sort((a, b) -> Double.compare(Js.d(Js.get(latest(b), "followers")), Js.d(Js.get(latest(a), "followers"))));
    List<Object> out = new ArrayList<>();
    for (Object a : list.subList(0, Math.min(100, list.size()))) {
      Object name = Js.get(a, "name");
      Object gain = Js.get(Js.get(Js.get(Js.get(Js.get(a, "summary"), "deltas"), "followers"), "d7"), "abs");
      Object goal = Js.get(a, "goal");
      Object start = Js.get(goal, "start");
      Map<String, Object> row = Js.obj(
          "id", Js.get(a, "id"),
          "name", Js.truthy(name) ? name : Js.get(a, "handle"),
          "platform", Js.get(a, "platform"),
          "followers", Js.get(latest(a), "followers"),
          "approx", Boolean.TRUE.equals(Js.get(latest(a), "followersApprox")),
          "gain", none(gain) ? null : gain,
          "goal", Js.toNumber(Js.get(goal, "target")) > 0 ? Js.obj("target", Js.get(goal, "target"), "start", none(start) ? (Object) 0L : start) : null,
          "rival", "rival".equals(Js.get(a, "group")),
          "avatar", none(Js.get(a, "avatar")) ? null : Js.get(a, "avatar"),
          "at", none(Js.get(a, "lastRefresh")) ? null : Js.get(a, "lastRefresh"),
          "days", days.apply(Js.get(a, "id")));
      out.add(row);
    }
    return out;
  }
}
