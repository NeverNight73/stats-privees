package fr.statsprivees.app.widget;

import java.text.NumberFormat;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** What the widgets show: the accounts, biggest first, their total, and the words around them. */
public final class Figures {
  /** Same steps as the alerts (Alerts.MILESTONES). */
  static final double[] MILESTONES = {
      100, 250, 500, 1e3, 2.5e3, 5e3, 1e4, 2.5e4, 5e4, 1e5, 2.5e5, 5e5, 1e6, 2.5e6, 5e6, 1e7, 2.5e7, 5e7, 1e8, 2.5e8, 5e8, 1e9, 2.5e9,
  };

  public static final class Account {
    public String id = "";
    public String name = "";
    public String platform = "";
    public long followers;
    public boolean approx;
    /** Over 7 days; null when unknown. */
    public Long gain;
    /** Goal set in the app; target 0 = none. */
    public long goalStart;
    public long goalTarget;
    /** Followed for comparison: not in the total. */
    public boolean rival;
    /** Daily gains, today last. */
    public long[] days = new long[0];
    /** The profile picture as the Pen takes it, null = the initial. */
    public Object image;
    int rank;

    /** Gains of the last 7 days, zeros before the first reading. */
    long[] week() {
      return last(days, 7);
    }
  }

  /** Way to the next milestone, or to the goal set in the app. */
  static final class Way {
    final long from;
    final long to;
    final float part;
    final boolean goal;

    Way(long from, long to, long now, boolean goal) {
      this.from = from;
      this.to = to;
      this.goal = goal;
      part = Math.max(0, Math.min(1, (float) ((double) (now - from) / (to - from))));
    }
  }

  /** The words, already in the phone's language. {n} is replaced. */
  public static final class Words {
    public String title = "Abonnés";
    public String ranking = "Classement";
    public String read = "relevé à 14:05";
    public String total = "Tous mes abonnés";
    public String week = "{n} en 7 jours";
    public String today = "aujourd’hui";
    public String stable = "stable";
    public String account = "compte";
    public String accounts = "comptes";
    public String rank = "rang {n}";
    public String milestone = "palier {n}";
    public String goal = "objectif {n}";
    public String outOf = "sur {n}";
    public String weeks = "Les {n} dernières semaines";
    public String empty = "Ouvre l’app pour afficher tes abonnés.";
    public String refresh = "Actualiser";
    /** First letters of the last 7 days, today last. */
    public String[] days = {"M", "M", "J", "V", "S", "D", "L"};
  }

  public final List<Account> accounts;
  public final Words words;
  final long total;
  final boolean totalApprox;
  final long[] totalDays;
  final int totalCount;
  final List<Account> mine = new ArrayList<>();
  private final NumberFormat numbers;
  private final Locale locale;

  public Figures(List<Account> accounts, Words words, Locale locale) {
    this.accounts = accounts;
    this.words = words;
    this.locale = locale;
    numbers = NumberFormat.getIntegerInstance(locale);
    int longest = 0;
    for (int i = 0; i < accounts.size(); i++) {
      accounts.get(i).rank = i;
      if (!accounts.get(i).rival) mine.add(accounts.get(i));
    }
    if (mine.isEmpty()) mine.addAll(accounts);
    for (Account a : mine) longest = Math.max(longest, a.days.length);
    long sum = 0;
    boolean approx = false;
    totalDays = new long[longest];
    for (Account a : mine) {
      sum += a.followers;
      approx |= a.approx;
      for (int i = 0; i < a.days.length; i++) totalDays[longest - a.days.length + i] += a.days[i];
    }
    total = sum;
    totalApprox = approx;
    totalCount = mine.size();
  }

  static long[] last(long[] days, int count) {
    long[] out = new long[count];
    for (int i = 0; i < count && i < days.length; i++) out[count - 1 - i] = days[days.length - 1 - i];
    return out;
  }

  static Way way(long followers, long goalStart, long goalTarget) {
    if (goalTarget > followers && goalTarget > goalStart) return new Way(goalStart, goalTarget, followers, true);
    double from = 0;
    for (double m : MILESTONES) {
      if (followers < m) return new Way((long) from, (long) m, followers, false);
      from = m;
    }
    return new Way((long) from, Math.max((long) from * 2, followers + 1), followers, false);
  }

  Way way(Account a) {
    return way(a.followers, a.goalStart, a.goalTarget);
  }

  long today() {
    return totalDays.length == 0 ? 0 : totalDays[totalDays.length - 1];
  }

  /** "128 450"; French groups are separated by a space that never breaks. */
  String number(long n) {
    return numbers.format(n).replace('\u202f', '\u00a0');
  }

  String count(Account a) {
    return (a.approx ? "≈\u00a0" : "") + number(a.followers);
  }

  String totalText() {
    return (totalApprox ? "≈\u00a0" : "") + number(total);
  }

  /** "+1 204", "−36", "stable", "" when unknown. */
  String signed(Long n) {
    if (n == null) return "";
    if (n == 0) return words.stable;
    return (n > 0 ? "+" : "−") + number(Math.abs(n));
  }

  /** "+1 204 en 7 jours" */
  String week(Long n) {
    return n == null ? words.title.toLowerCase(locale) : words.week.replace("{n}", signed(n));
  }

  /** "2,5 k", "1 M" */
  String brief(long n) {
    double v = n >= 1000000 ? n / 1e6 : n >= 1000 ? n / 1e3 : n;
    NumberFormat f = NumberFormat.getNumberInstance(locale);
    f.setMaximumFractionDigits(1);
    return f.format(v) + (n >= 1000000 ? "\u00a0M" : n >= 1000 ? "\u00a0k" : "");
  }

  String wayText(Way w) {
    return (w.goal ? words.goal : words.milestone).replace("{n}", number(w.to));
  }
}
