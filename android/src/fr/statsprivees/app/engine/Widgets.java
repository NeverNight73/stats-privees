package fr.statsprivees.app.engine;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Port of public/lib/widget.js: rows of the Android home screen widgets, from the accounts list
 * (GET /api/accounts). Biggest account first: the small widget shows only that one.
 */
public final class Widgets {
  private Widgets() {}

  private static Object latest(Object account) {
    return Js.get(Js.get(account, "summary"), "latest");
  }

  private static boolean none(Object v) {
    return v == null || v == Js.UNDEFINED;
  }

  public static List<Object> rows(List<Object> accounts) {
    List<Object> list = new ArrayList<>();
    for (Object a : accounts) if (!none(Js.get(latest(a), "followers"))) list.add(a);
    list.sort((a, b) -> Double.compare(Js.d(Js.get(latest(b), "followers")), Js.d(Js.get(latest(a), "followers"))));
    List<Object> out = new ArrayList<>();
    for (Object a : list.subList(0, Math.min(30, list.size()))) {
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
          "goal", Js.toNumber(Js.get(goal, "target")) > 0 ? Js.obj("target", Js.get(goal, "target"), "start", none(start) ? (Object) 0L : start) : null);
      out.add(row);
    }
    return out;
  }
}
