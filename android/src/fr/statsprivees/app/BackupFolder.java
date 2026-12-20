package fr.statsprivees.app;

import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * Automatic backup into a folder the user picked in Android. Two files: the last backup and the one
 * before it. The previous copy is written first, so one good file exists at every moment.
 */
final class BackupFolder {
  private static final String PREFS = "backup";
  private static final String CURRENT = "stats-privees-auto.json";
  private static final String PREVIOUS = "stats-privees-auto-precedente.json";

  /** Sync files of the devices (src/backup.js): the only names list, read and write accept. */
  private static final String SYNC_NAME = "stats-privees-sync-[^/\\\\]*\\.json";
  private static final int MAX_SYNC_BYTES = 64 * 1024 * 1024;

  private BackupFolder() {}

  /** Keep access to the picked folder across restarts. */
  static void remember(Context c, Uri tree) {
    int access = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    c.getContentResolver().takePersistableUriPermission(tree, access);
    // give back the previous folder: Android limits how many an app can hold
    String before = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("tree", null);
    if (before != null && !before.equals(tree.toString())) {
      try {
        c.getContentResolver().releasePersistableUriPermission(Uri.parse(before), access);
      } catch (SecurityException ignored) {
        // already withdrawn
      }
    }
    c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("tree", tree.toString()).apply();
  }

  private static Uri tree(Context c) {
    String saved = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("tree", null);
    if (saved == null) return null;
    Uri uri = Uri.parse(saved);
    for (android.content.UriPermission p : c.getContentResolver().getPersistedUriPermissions()) {
      if (p.getUri().equals(uri) && p.isWritePermission()) return uri;
    }
    return null; // the access was withdrawn
  }

  private static Uri folder(Uri tree) {
    return DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
  }

  /** Name of the picked folder, or "" when there is none (or no longer any). */
  static String name(Context c) {
    Uri tree = tree(c);
    if (tree == null) return "";
    try (Cursor q = c.getContentResolver().query(folder(tree), new String[] {DocumentsContract.Document.COLUMN_DISPLAY_NAME}, null, null, null)) {
      return q != null && q.moveToFirst() ? q.getString(0) : "";
    } catch (Exception e) {
      return "";
    }
  }

  private static Uri find(Context c, Uri tree, String name) {
    Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
    String[] columns = {DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME};
    try (Cursor q = c.getContentResolver().query(children, columns, null, null, null)) {
      while (q != null && q.moveToNext()) {
        if (name.equals(q.getString(1))) return DocumentsContract.buildDocumentUriUsingTree(tree, q.getString(0));
      }
    }
    return null;
  }

  private static void write(Context c, Uri tree, String name, byte[] bytes) throws Exception {
    Uri file = find(c, tree, name);
    // "octet-stream": some folders would add ".json" a second time to a JSON document
    if (file == null) file = DocumentsContract.createDocument(c.getContentResolver(), folder(tree), "application/octet-stream", name);
    if (file == null) throw new IllegalStateException("création refusée");
    try (OutputStream o = c.getContentResolver().openOutputStream(file, "rwt")) {
      o.write(bytes);
    }
  }

  /** "" when written, otherwise the message to show. */
  static String save(Context c, byte[] bytes) {
    Uri tree = tree(c);
    if (tree == null) return "Choisis d’abord un dossier (l’accès à l’ancien n’est plus possible).";
    try {
      Uri current = find(c, tree, CURRENT);
      if (current != null) {
        ByteArrayOutputStream old = new ByteArrayOutputStream();
        try (InputStream in = c.getContentResolver().openInputStream(current)) {
          byte[] chunk = new byte[65536];
          for (int n; (n = in.read(chunk)) > 0; ) old.write(chunk, 0, n);
        }
        if (old.size() > 0) write(c, tree, PREVIOUS, old.toByteArray());
      }
      write(c, tree, CURRENT, bytes);
      return "";
    } catch (Exception e) {
      return "Écriture impossible dans ce dossier.";
    }
  }

  /** Names of the sync files in the folder, as a JSON array ("[]" when the folder cannot be read). */
  static String list(Context c) {
    org.json.JSONArray names = new org.json.JSONArray();
    Uri tree = tree(c);
    if (tree == null) return names.toString();
    Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
    String[] columns = {DocumentsContract.Document.COLUMN_DISPLAY_NAME};
    try (Cursor q = c.getContentResolver().query(children, columns, null, null, null)) {
      while (q != null && q.moveToNext()) {
        String name = q.getString(0);
        if (name != null && name.matches(SYNC_NAME)) names.put(name);
      }
    } catch (Exception e) {
      return "[]";
    }
    return names.toString();
  }

  /**
   * The sync files of the folder with their "size:date", as a JSON object, in one query and without
   * reading any file (null when the folder cannot be read). A file the folder gives no size or date
   * for gets null: the engine then reads it every time.
   */
  static String stamps(Context c) {
    Uri tree = tree(c);
    if (tree == null) return null;
    Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
    String[] columns = {DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_SIZE, DocumentsContract.Document.COLUMN_LAST_MODIFIED};
    org.json.JSONObject out = new org.json.JSONObject();
    try (Cursor q = c.getContentResolver().query(children, columns, null, null, null)) {
      while (q != null && q.moveToNext()) {
        String name = q.getString(0);
        if (name == null || !name.matches(SYNC_NAME)) continue;
        if (q.isNull(1) || q.isNull(2)) out.put(name, org.json.JSONObject.NULL);
        else out.put(name, q.getLong(1) + ":" + q.getLong(2));
      }
    } catch (Exception e) {
      return null;
    }
    return out.toString();
  }

  /** A sync file in base64, or null (not a sync file, too big, or not readable now). */
  static String read(Context c, String name) {
    Uri tree = tree(c);
    if (tree == null || name == null || !name.matches(SYNC_NAME)) return null;
    try {
      Uri file = find(c, tree, name);
      if (file == null) return null;
      ByteArrayOutputStream bytes = new ByteArrayOutputStream();
      try (InputStream in = c.getContentResolver().openInputStream(file)) {
        byte[] chunk = new byte[65536];
        for (int n; (n = in.read(chunk)) > 0; ) {
          bytes.write(chunk, 0, n);
          if (bytes.size() > MAX_SYNC_BYTES) return null;
        }
      }
      return android.util.Base64.encodeToString(bytes.toByteArray(), android.util.Base64.NO_WRAP);
    } catch (Exception | OutOfMemoryError e) {
      return null;
    }
  }

  /** Writes this device's sync file. "" when written, otherwise the message to show. */
  static String write(Context c, String name, byte[] bytes) {
    Uri tree = tree(c);
    if (tree == null) return "Choisis d’abord un dossier (l’accès à l’ancien n’est plus possible).";
    if (name == null || !name.matches(SYNC_NAME)) return "Écriture impossible dans ce dossier.";
    try {
      write(c, tree, name, bytes);
      return "";
    } catch (Exception e) {
      return "Écriture impossible dans ce dossier.";
    }
  }
}
