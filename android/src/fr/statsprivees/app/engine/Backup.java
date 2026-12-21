package fr.statsprivees.app.engine;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Supplier;
import java.util.regex.Pattern;

/**
 * Port of createBackup() in src/backup.js: automatic backup into a folder the user chose, and the
 * exchange with the other devices through their stats-privees-sync-(device).json files there.
 *
 * Threads: update(), run() and sync() go one at a time (this object's lock) and may wait for the folder
 * (a cloud one can be slow): never call them with the store's lock. status() never waits for them.
 */
public final class Backup {
  /** The picked folder. Methods throw IOException with the message to show. */
  public interface Target {
    String kind();

    /** Name of the folder, "" when there is none (or no longer any). */
    String folder();

    /** Write the backup, keeping the previous one. */
    void save(byte[] text) throws IOException;

    /**
     * The sync files, each with a text that changes with the file ("size:date"), or null when the folder
     * does not tell: that file is then read every time.
     */
    Map<String, String> stamps() throws IOException;

    /** Text of a sync file, or null when it cannot be read now. */
    String read(String name);

    void write(String name, byte[] text) throws IOException;
  }

  public static final Pattern SYNC_NAME = Pattern.compile("stats-privees-sync-[^\\\\/]*\\.json");
  private static final Pattern DEVICE = Pattern.compile("[a-f0-9]{16}");
  private static final List<String> MODES = Arrays.asList("off", "daily", "weekly");
  private static final long HOUR = 3600000L;
  private static final long SLACK = 2 * HOUR; // checked hourly: do not slip to the next day
  private static final String UNREADABLE = "Un fichier de synchronisation de l’autre appareil est illisible (trop gros ?).";
  private static final String NO_FOLDER = "Choisis d’abord un dossier.";

  /** randomBytes(8).toString('hex') */
  public static volatile Supplier<String> newDevice = () -> {
    byte[] b = new byte[8];
    new SecureRandom().nextBytes(b);
    StringBuilder s = new StringBuilder();
    for (byte x : b) s.append(Character.forDigit((x >> 4) & 15, 16)).append(Character.forDigit(x & 15, 16));
    return s.toString();
  };

  private final File dir;
  private final File file;
  private final Store store;
  private final Target target;
  private final Log log;
  private final Consumer<Map<String, Object>> onSynced;

  /** mode, dir, at, count, error */
  private final Map<String, Object> config = Js.obj("mode", "off", "dir", "", "at", null, "count", 0L, "error", null);
  /** device: names this one's sync file; hashes: the files already merged; ownHash: what ours holds */
  private final Map<String, Object> share = Js.obj("sync", false, "device", "", "hashes", Js.obj(), "ownHash", "", "lastImportAt", null, "added", 0L, "syncError", null);
  /** What status() shows: replaced after each change, so that it never waits for an exchange. */
  private volatile Map<String, Object> shown;
  private Integer syncedRevision;
  /** Other devices' files already merged, by stamp. Kept in memory: the first exchange reads them. */
  private final Map<String, String> seen = new HashMap<>();
  /** Sync files that could not be read, and in how many exchanges in a row (a copy under way is not an error). */
  private final Map<String, Integer> unreadable = new HashMap<>();

  /** @param onSynced another device's file brought changes in: {accounts, watch} = the ids it deleted */
  public Backup(File dataDir, Store store, Target target, Log log, Consumer<Map<String, Object>> onSynced) {
    this.dir = dataDir;
    this.file = new File(dataDir, "backup.json");
    this.store = store;
    this.target = target;
    this.log = log == null ? Log.NONE : log;
    this.onSynced = onSynced;
    load();
    publish();
  }

  private void load() {
    Object saved;
    try {
      saved = Json.parse(readFile(file));
    } catch (IOException | RuntimeException e) {
      return; // no settings yet
    }
    Object v;
    if (MODES.contains(v = Js.get(saved, "mode"))) config.put("mode", v);
    if ((v = Js.get(saved, "dir")) instanceof String) config.put("dir", v);
    if (Js.isFinite(v = Js.get(saved, "at"))) config.put("at", v);
    if (Js.isFinite(v = Js.get(saved, "count"))) config.put("count", v);
    if ((v = Js.get(saved, "error")) instanceof String) config.put("error", v);
    share.put("sync", Boolean.TRUE.equals(Js.get(saved, "sync")));
    if ((v = Js.get(saved, "device")) instanceof String && DEVICE.matcher((String) v).matches()) share.put("device", v);
    if ((v = Js.get(saved, "hashes")) instanceof Map) share.put("hashes", new LinkedHashMap<>(Js.map(v)));
    if ((v = Js.get(saved, "ownHash")) instanceof String) share.put("ownHash", v);
    if (Js.isFinite(v = Js.get(saved, "lastImportAt"))) share.put("lastImportAt", v);
    if (Js.isFinite(v = Js.get(saved, "added"))) share.put("added", v);
    if ((v = Js.get(saved, "syncError")) instanceof String) share.put("syncError", v);
  }

  private static String readFile(File f) throws IOException {
    InputStream in = new FileInputStream(f);
    try {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] buf = new byte[16384];
      int n;
      while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
      return new String(out.toByteArray(), StandardCharsets.UTF_8);
    } finally {
      in.close();
    }
  }

  private static void writeFile(File f, String text) throws IOException {
    OutputStream out = new FileOutputStream(f);
    try {
      out.write(text.getBytes(StandardCharsets.UTF_8));
    } finally {
      out.close();
    }
  }

  private void publish() {
    shown = Js.obj(
        "mode", config.get("mode"),
        "at", config.get("at"),
        "error", config.get("error"),
        "sync", Js.obj("enabled", share.get("sync"), "lastImportAt", share.get("lastImportAt"), "added", share.get("added"), "error", share.get("syncError")));
  }

  private void persist() {
    publish();
    Map<String, Object> all = new LinkedHashMap<>(config);
    all.putAll(share);
    File tmp = new File(dir, "backup.json.tmp");
    try {
      writeFile(tmp, Json.stringify(all));
      if (!tmp.renameTo(file)) { // Windows does not replace an existing file
        file.delete();
        if (!tmp.renameTo(file)) throw new IOException("backup.json");
      }
    } catch (IOException e) {
      log.warn("[backup] " + e.getMessage());
    }
  }

  public Map<String, Object> status() {
    Map<String, Object> s = shown;
    return Js.obj("kind", target.kind(), "mode", s.get("mode"), "folder", target.folder(), "at", s.get("at"), "error", s.get("error"), "suggestions", new ArrayList<Object>(), "sync", s.get("sync"));
  }

  /** Another folder: nothing there has been read or written yet. */
  private void forgetFolder() {
    seen.clear();
    share.put("hashes", Js.obj());
    share.put("ownHash", "");
    share.put("lastImportAt", null);
    share.put("added", 0L);
    share.put("syncError", null);
    syncedRevision = null;
  }

  private void nameDevice() {
    if (!Js.truthy(share.get("device"))) share.put("device", newDevice.get());
  }

  /** @param patch {sync?, mode?, reset?}: reset = another folder was picked, the next copy is due now */
  public synchronized void update(Map<String, Object> patch) {
    if (patch.containsKey("sync")) {
      share.put("sync", Boolean.TRUE.equals(patch.get("sync")));
      if (Boolean.TRUE.equals(share.get("sync"))) nameDevice();
      else share.put("syncError", null);
      syncedRevision = null;
    }
    if (patch.containsKey("mode")) {
      if (!MODES.contains(patch.get("mode"))) {
        publish();
        throw new Errors.UserError("Fréquence inconnue.");
      }
      config.put("mode", patch.get("mode"));
    }
    if (Js.truthy(patch.get("reset"))) {
      config.put("at", null);
      config.put("count", 0L);
      config.put("error", null);
      forgetFolder();
    }
    persist();
  }

  private static String message(Throwable e) {
    return e.getMessage() == null ? String.valueOf(e) : e.getMessage();
  }

  /**
   * Write a backup when one is due; `force` = the "now" button, which also accepts a shrunk list.
   * @return false when nothing was written
   */
  public synchronized boolean run(boolean force) {
    Tracker.mustNotHold(store);
    if (!force) {
      Object mode = config.get("mode");
      if ("off".equals(mode)) return false;
      long period = "daily".equals(mode) ? 24 * HOUR : 7 * 24 * HOUR;
      if (Js.truthy(config.get("at")) && Js.now() - Js.d(config.get("at")) < period - SLACK) return false;
    }
    try {
      if (target.folder().isEmpty()) throw new IOException(NO_FOLDER);
      Map<String, Object> data;
      synchronized (store) {
        data = store.exportData(); // a copy: turned into text without the lock
      }
      List<Object> accounts = Js.arr(data.get("accounts"));
      int count = accounts == null ? 0 : accounts.size();
      if (count == 0) throw new IOException("Aucun compte à sauvegarder.");
      // Half the accounts gone since last time may be an accident: keep the good copies.
      if (!force && count < Js.d(config.get("count")) / 2) {
        throw new IOException("Le nombre de comptes a fortement baissé (" + Js.string(config.get("count")) + " → " + count + ") : sauvegarde en pause. « Sauvegarder maintenant » la reprend.");
      }
      target.save(Json.stringify(data).getBytes(StandardCharsets.UTF_8));
      config.put("at", Js.now());
      config.put("count", (long) count);
      config.put("error", null);
    } catch (IOException | RuntimeException e) {
      config.put("error", message(e));
    }
    persist();
    return config.get("error") == null;
  }

  private static String digest(String text) {
    return Media.imageHash(text.getBytes(StandardCharsets.UTF_8));
  }

  /**
   * One exchange; does nothing while sync is off. Merges the other devices' files, then writes ours if
   * something changed. Theirs are never written.
   * @return {added, error}
   */
  public synchronized Map<String, Object> sync() {
    Tracker.mustNotHold(store);
    if (!Boolean.TRUE.equals(share.get("sync"))) return Js.obj("added", 0L, "error", null);
    long added = 0;
    String before = Json.stringify(share); // exchanges are frequent: write the settings file only when something changed
    try {
      if (target.folder().isEmpty()) throw new IOException(NO_FOLDER);
      nameDevice();
      String own = "stats-privees-sync-" + share.get("device") + ".json";
      Map<String, String> stamps = target.stamps();
      unreadable.keySet().retainAll(stamps.keySet());
      seen.keySet().retainAll(stamps.keySet());
      boolean imported = false;
      boolean[] copied = {false};
      Map<String, Object> removed = Js.obj("accounts", new ArrayList<Object>(), "watch", new ArrayList<Object>());
      for (Map.Entry<String, String> f : stamps.entrySet()) {
        String name = f.getKey();
        if (name.equals(own) || !SYNC_NAME.matcher(name).matches()) continue;
        // read again after an update of the app
        String stamp = f.getValue() == null || f.getValue().isEmpty() ? null : Api.version + "|" + f.getValue();
        if (stamp != null && stamp.equals(seen.get(name))) continue;
        try {
          Long n = merge(name, stamp, removed, copied);
          if (n == null) continue;
          added += n;
          imported = true;
        } catch (IOException | RuntimeException e) {
          log.warn("[sync] " + name + " : " + message(e));
        } catch (OutOfMemoryError e) {
          cannotRead(name);
        }
      }
      if (imported) {
        share.put("lastImportAt", Js.now());
        share.put("added", added);
      }
      if (added > 0) onSynced.accept(removed);
      writeOwn(own, !stamps.containsKey(own));
      boolean stuck = false;
      for (int n : unreadable.values()) if (n >= 3) stuck = true;
      share.put("syncError", stuck ? UNREADABLE : null);
    } catch (IOException | RuntimeException e) {
      share.put("syncError", message(e));
    }
    if (!Json.stringify(share).equals(before)) persist();
    return Js.obj("added", added, "error", share.get("syncError"));
  }

  private void cannotRead(String name) {
    Integer n = unreadable.get(name);
    unreadable.put(name, n == null ? 1 : n + 1);
  }

  /** Merge one file of another device. @return what it brought in, or null when it was not merged */
  private Long merge(String name, String stamp, Map<String, Object> removed, boolean[] copied) throws IOException {
    String text = target.read(name);
    if (text == null) {
      cannotRead(name);
      return null;
    }
    unreadable.remove(name);
    String hash = digest(Api.version + "\n" + text);
    Map<String, Object> hashes = Js.map(share.get("hashes"));
    if (hash.equals(hashes.get(name))) {
      if (stamp != null) seen.put(name, stamp);
      return null;
    }
    Object data = Json.parse(text); // half downloaded: throws, tried again next time
    if (!(Js.get(data, "accounts") instanceof List)) return null;
    // A device that has not written for longer than deletions are remembered: what it still holds
    // could bring back accounts deleted since (the record of the deletion is gone).
    Object at = Js.get(Js.get(data, "sync"), "at");
    double writtenAt = at instanceof String ? Js.parseDate(at) : Double.NaN;
    if (Js.now() - writtenAt > Store.DELETED_MS) {
      hashes.put(name, hash);
      if (stamp != null) seen.put(name, stamp);
      return null;
    }
    long added;
    synchronized (store) {
      if (!copied[0] && store.wouldRemove(data)) {
        // another device deleted accounts: keep what this one had, in case it was a mistake
        writeFile(new File(dir, "db.avant-sync.json"), Json.stringify(store.exportData()));
        copied[0] = true;
      }
      Map<String, Object> r = store.mergeSync(data);
      added = (long) Js.d(r.get("added"));
      if (added > 0) {
        for (String k : new String[] {"accounts", "watch"}) Js.arr(removed.get(k)).addAll(Js.arr(Js.get(r.get("removed"), k)));
        store.save();
      }
    }
    hashes.put(name, hash);
    if (stamp != null) seen.put(name, stamp);
    return added;
  }

  private void writeOwn(String own, boolean missing) throws IOException {
    int revision;
    Map<String, Object> data;
    synchronized (store) {
      revision = store.revision();
      if (syncedRevision != null && syncedRevision == revision && !missing) return;
      data = store.syncData(); // a copy
    }
    String text = Json.stringify(data);
    String hash = digest(text);
    if (!hash.equals(share.get("ownHash")) || missing) {
      String sync = Json.stringify(Js.obj("device", share.get("device"), "at", Js.nowIso()));
      target.write(own, (text.substring(0, text.length() - 1) + ",\"sync\":" + sync + "}").getBytes(StandardCharsets.UTF_8));
      share.put("ownHash", hash);
    }
    syncedRevision = revision;
  }
}
