package fr.statsprivees.app.engine;

import java.util.Arrays;
import java.util.List;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * translateAlert() of public/lib/i18n-server.js, for the notifications: the engine writes its alerts in
 * French, they are translated when shown. An unknown text is returned unchanged.
 */
public final class AlertText {
  private AlertText() {}

  /** Language of the interface, "fr" or "en" (the page tells it, see EngineHost). */
  public static volatile String language = "fr";

  private static final class Rule {
    final Pattern pattern;
    final Function<Matcher, String> make;

    Rule(String source, Function<Matcher, String> make) {
      this.pattern = Pattern.compile(source.replace("{n}", "([0-9\\u00a0\\u202f ]+(?:,[0-9]+)?)").replace("{s}", "([^" + Util.WS + "]+)").replace("{d}", "([0-9]+)"), Pattern.DOTALL);
      this.make = make;
    }
  }

  private static String apply(List<Rule> rules, String text) {
    for (Rule r : rules) {
      Matcher m = r.pattern.matcher(text);
      if (m.matches()) return r.make.apply(m);
    }
    return text;
  }

  private static final Pattern DECIMAL = Pattern.compile("([0-9]),([0-9])");
  private static final Pattern GROUP = Pattern.compile("([0-9])[\\u00a0\\u202f ](?=[0-9]{3}(?![0-9]))");

  /** "12 345" and "2,5" (fr-FR, narrow spaces) → "12,345" and "2.5". */
  private static String num(String s) {
    return GROUP.matcher(DECIMAL.matcher(s).replaceAll("$1.$2")).replaceAll("$1,");
  }

  private static final List<String> MONTHS = Arrays.asList("janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre");
  private static final String[] EN_MONTHS = {"January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"};
  private static final Pattern SLASH = Pattern.compile("([0-9]{2})/([0-9]{2})/([0-9]{4})");
  private static final Pattern LONG = Pattern.compile("(1er|[0-9]{1,2}) ([^" + Util.WS + "]+)");

  /** "5 mars" → "March 5", "05/03/2026" → "3/5/2026". */
  private static String frDate(String s) {
    Matcher m = SLASH.matcher(s);
    if (m.matches()) return Integer.parseInt(m.group(2)) + "/" + Integer.parseInt(m.group(1)) + "/" + m.group(3);
    m = LONG.matcher(s);
    int month = m.matches() ? MONTHS.indexOf(m.group(2)) : -1;
    return month < 0 ? s : EN_MONTHS[month] + " " + ("1er".equals(m.group(1)) ? 1 : Integer.parseInt(m.group(1)));
  }

  private static String or(String s, String other) {
    return s == null ? other : s;
  }

  /** The reader messages an alert can quote (the ScrapeErrors of YouTube.java, TikTok.java, Health.java). */
  private static final List<Rule> READER = Arrays.asList(
      new Rule("YouTube affiche une page de consentement cookies au lieu de la chaîne\\.", m -> "YouTube shows a cookie consent page instead of the channel."),
      new Rule("YouTube affiche une page de consentement cookies au lieu de la vidéo\\.", m -> "YouTube shows a cookie consent page instead of the video."),
      new Rule("Page YouTube illisible \\(structure inattendue\\)\\.", m -> "Unreadable YouTube page (unexpected structure)."),
      new Rule("Page vidéo YouTube illisible \\(structure inattendue\\)\\.", m -> "Unreadable YouTube video page (unexpected structure)."),
      new Rule("Identifiant de chaîne YouTube introuvable dans la page\\.", m -> "YouTube channel identifier not found in the page."),
      new Rule("Vidéo TikTok illisible\\.", m -> "Unreadable TikTok video."),
      new Rule("TikTok a renvoyé une page inattendue \\(captcha ou limitation\\)\\. Réessaie dans quelques minutes\\.", m -> "TikTok returned an unexpected page (captcha or rate limit). Try again in a few minutes."),
      new Rule("TikTok a refusé la demande \\(code (.+)\\)\\.", m -> "TikTok refused the request (code " + m.group(1) + ")."),
      new Rule("nom du compte introuvable dans la page", m -> "account name not found in the page"),
      new Rule("nombre d’abonnés illisible", m -> "unreadable follower count"),
      new Rule("liste des vidéos vide", m -> "empty video list"),
      new Rule("Compte de référence {s} : (.+)", m -> "Reference account " + m.group(1) + ": " + reader(m.group(2))));

  private static String reader(String text) {
    return apply(READER, text);
  }

  private static final List<Rule> TITLES = Arrays.asList(
      new Rule("(.+) a passé {n} abonnés", m -> m.group(1) + " passed " + num(m.group(2)) + " followers"),
      new Rule("(.+) perd des abonnés", m -> m.group(1) + " is losing followers"),
      new Rule("Une vidéo de (.+) décolle", m -> "A video by " + m.group(1) + " is taking off"),
      new Rule("Record pour (.+) : meilleure journée", m -> "Record for " + m.group(1) + ": best day"),
      new Rule("Record pour (.+) : meilleure semaine", m -> "Record for " + m.group(1) + ": best week"),
      new Rule("Record pour (.+) : démarrage le plus rapide", m -> "Record for " + m.group(1) + ": fastest launch"),
      new Rule("Ta journée : (≈ )?([+−±]){n} abonnés", m -> "Your day: " + or(m.group(1), "") + m.group(2) + num(m.group(3)) + " followers"),
      new Rule("Vidéo prévue aujourd’hui", m -> "Video planned for today"),
      new Rule("Objectif de publication : (.+) est en retard", m -> "Publishing goal: " + m.group(1) + " is behind"),
      new Rule("(.+) est en direct", m -> m.group(1) + " is live"),
      new Rule("Les chiffres (YouTube|TikTok) s’actualisent de nouveau", m -> m.group(1) + " figures are updating again"),
      new Rule("Les chiffres (YouTube|TikTok) ne s’actualisent plus", m -> m.group(1) + " figures are no longer updating"),
      new Rule("Mise à jour {s} disponible", m -> "Update " + m.group(1) + " available"),
      new Rule("Objectif atteint : (.+) a {n} abonnés", m -> "Goal reached: " + m.group(1) + " has " + num(m.group(2)) + " followers"),
      new Rule("« (.*) » a passé {n} vues", m -> "“" + m.group(1) + "” passed " + num(m.group(2)) + " views"));

  private static final List<Rule> BODIES = Arrays.asList(
      new Rule("{n} abonnés \\(chiffre arrondi par (YouTube|Telegram)\\)\\.", m -> num(m.group(1)) + " followers (figure rounded by " + m.group(2) + ")."),
      new Rule("{n} abonnés\\.", m -> num(m.group(1)) + " followers."),
      new Rule("{d} vidéo\\(s\\) publiée\\(s\\) cette semaine, objectif : {d}\\.", m -> m.group(1) + " video(s) published this week, goal: " + m.group(2) + "."),
      new Rule("{n} abonnés, objectif fixé le {s}\\.", m -> num(m.group(1)) + " followers, goal set on " + frDate(m.group(2)) + "."),
      new Rule("−{n} abonnés en 24 h \\(−{n} %\\)\\.", m -> "−" + num(m.group(1)) + " followers in 24 h (−" + num(m.group(2)) + "%)."),
      new Rule("« (.*) » : \\+{n} vues en (environ 1 h|[0-9]+ h)(?:, {d} fois son rythme habituel)?\\.",
          m -> "“" + m.group(1) + "”: +" + num(m.group(2)) + " views in " + m.group(3).replace("environ", "about") + (m.group(4) != null ? ", " + m.group(4) + " times its usual pace" : "") + "."),
      new Rule("\\+{n} abonnés aujourd’hui\\.", m -> "+" + num(m.group(1)) + " followers today."),
      new Rule("\\+{n} abonnés en 7 jours\\.", m -> "+" + num(m.group(1)) + " followers in 7 days."),
      new Rule("« (.*) » : {n} vues en 24 h\\.", m -> "“" + m.group(1) + "”: " + num(m.group(2)) + " views in 24 h."),
      new Rule("{n} vues(, .*)?\\.", m -> num(m.group(1)) + " views" + or(m.group(2), "") + "."),
      new Rule("L’app relit (YouTube|TikTok) normalement(?: \\(en panne depuis le (.+)\\))?\\.",
          m -> "The app is reading " + m.group(1) + " normally again" + (m.group(2) != null ? " (broken since " + frDate(m.group(2)) + ")" : "") + "."),
      new Rule("(YouTube|TikTok) renvoie une page que l’app ne sait plus lire \\(« (.*) »\\)\\. Si ça dure.*",
          m -> m.group(1) + " returns a page the app can no longer read (“" + reader(m.group(2)) + "”). If it lasts more than a day, " + m.group(1)
              + " has probably changed its page: the app needs an update. Details in Settings › Reader status."),
      new Rule("Ouvre Statistique Réseaux pour la télécharger\\.", m -> "Open Statistique Réseaux to download it."));

  private static final Pattern RECAP_VIEWS = Pattern.compile("\\A([+−±][0-9\\u00a0\\u202f ]+) vues · ");
  private static final Pattern SIGNED = Pattern.compile("([+−±])([0-9][0-9\\u00a0\\u202f ]*(?:,[0-9]+)?)");

  private static String signedNumbers(String s) {
    Matcher m = SIGNED.matcher(s);
    StringBuffer out = new StringBuffer();
    while (m.find()) m.appendReplacement(out, Matcher.quoteReplacement(m.group(1) + num(m.group(2))));
    return m.appendTail(out).toString();
  }

  private static String text(Object alert, String key) {
    Object v = Js.get(alert, key);
    return v == null || v == Js.UNDEFINED ? "" : Js.string(v);
  }

  /** {title, body} of an alert. An idea's body is the person's own text: left as written. */
  public static String[] translate(Object alert) {
    String title = text(alert, "title");
    String body = text(alert, "body");
    if (!"en".equals(language)) return new String[] {title, body};
    Object type = Js.get(alert, "type");
    String translated = body;
    if ("recap".equals(type)) translated = signedNumbers(RECAP_VIEWS.matcher(body).replaceFirst("$1 views · "));
    // a stream's title and category are the streamer's own words: only the fallback is ours
    else if ("live".equals(type)) translated = body.equals("Le direct vient de commencer.") ? "The stream just started." : body;
    else if (!"idea".equals(type)) translated = apply(BODIES, body);
    return new String[] {apply(TITLES, title), translated};
  }
}
