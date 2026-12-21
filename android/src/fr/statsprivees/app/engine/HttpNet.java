package fr.statsprivees.app.engine;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The real web client of the Java engine: createNet() of src/net.js (browser-like headers, timeout,
 * one retry on transient errors, same error messages), with the redirect handling of EngineHost.relay.
 * Blocking; call it from the engine's thread only.
 */
public final class HttpNet implements Net {
  private static final String UA =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  private static final int MAX_HOPS = 6;

  private final int timeoutMs;
  private final int retries;
  private final long retryDelayMs;

  public HttpNet() {
    this(20000, 1, 1200);
  }

  public HttpNet(int timeoutMs, int retries, long retryDelayMs) {
    this.timeoutMs = timeoutMs;
    this.retries = retries;
    this.retryDelayMs = retryDelayMs;
  }

  @Override
  public Reply text(String url, Map<String, String> headers) {
    return request(url, headers, false);
  }

  @Override
  public Reply buffer(String url, Map<String, String> headers) {
    return request(url, headers, true);
  }

  private Reply request(String url, Map<String, String> extra, boolean asBytes) {
    Map<String, String> headers = new LinkedHashMap<>();
    headers.put("user-agent", UA);
    headers.put("accept-language", "en-US,en;q=0.9");
    headers.put("accept", "*/*"); // like fetch(): Java would announce its own list
    if (extra != null) headers.putAll(extra);
    RuntimeException last = null;
    // decapi.me limits its requests: src/twitch.js never asks it twice
    int again = url.startsWith("https://decapi.me/") ? 0 : retries;
    for (int attempt = 0; attempt <= again; attempt++) {
      try {
        return once(url, headers, asBytes);
      } catch (FetchError e) {
        last = e;
        if (!e.retryable) break;
      } catch (IOException | RuntimeException e) {
        boolean timeout = e instanceof SocketTimeoutException;
        last = new FetchError(timeout ? "Délai dépassé (site trop lent ou injoignable)" : "Erreur réseau : " + e.getMessage(), null, url);
      }
      if (attempt == again) break;
      try {
        Thread.sleep(retryDelayMs * (attempt + 1));
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        break;
      }
    }
    throw last instanceof FetchError ? last : new FetchError("Erreur réseau : " + (last == null ? "" : last.getMessage()), null, url);
  }

  private Reply once(String target, Map<String, String> headers, boolean asBytes) throws IOException {
    if (!(target.startsWith("https://") || target.startsWith("http://"))) throw new IOException("adresse refusée");
    URL url = new URL(target);
    HttpURLConnection c = null;
    int code = 0;
    for (int hop = 0; hop <= MAX_HOPS; hop++) {
      c = (HttpURLConnection) url.openConnection();
      c.setInstanceFollowRedirects(false); // followed here, so that http -> https redirects work too
      c.setConnectTimeout(timeoutMs);
      c.setReadTimeout(timeoutMs);
      for (Map.Entry<String, String> h : headers.entrySet()) c.setRequestProperty(h.getKey(), h.getValue());
      code = c.getResponseCode();
      String location = c.getHeaderField("Location");
      if (code >= 300 && code < 400 && location != null && hop < MAX_HOPS) {
        url = new URL(url, location);
        c.disconnect();
        continue;
      }
      break;
    }
    try {
      if (code < 200 || code > 299) {
        FetchError err = new FetchError(httpMessage(code), code, target);
        // 4xx other than 429 will not get better on retry.
        err.retryable = code == 429 || code >= 500;
        throw err;
      }
      byte[] body = readAll(c.getInputStream());
      Object out = asBytes ? body : utf8Text(body);
      return new Reply(out, url.toString(), code, c.getContentType());
    } finally {
      c.disconnect();
    }
  }

  /** Response.text(): UTF-8, a leading byte order mark dropped. */
  private static String utf8Text(byte[] b) {
    String s = new String(b, StandardCharsets.UTF_8);
    return s.startsWith("\uFEFF") ? s.substring(1) : s;
  }

  private static byte[] readAll(InputStream in) throws IOException {
    try {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] buf = new byte[16384];
      int n;
      while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
      return out.toByteArray();
    } finally {
      in.close();
    }
  }

  static String httpMessage(int status) {
    if (status == 404) return "Page introuvable (404)";
    if (status == 429) return "Trop de requêtes : le site limite temporairement (429)";
    if (status == 403) return "Accès refusé par le site (403)";
    return "Le site a répondu HTTP " + status;
  }
}
