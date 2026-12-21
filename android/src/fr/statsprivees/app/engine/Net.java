package fr.statsprivees.app.engine;

import java.util.Map;

/**
 * Web requests of the engine, like createNet() in src/net.js: net.text(url, {headers}) and
 * net.buffer(url, {headers}). Blocking: the engine runs on its own thread, never on the screen's.
 * HttpNet is the real one; the tests give a fake one.
 */
public interface Net {
  /** { body, url, status, contentType } of src/net.js. body is a String (text) or byte[] (buffer). */
  final class Reply {
    public final Object body;
    /** Address after redirects. */
    public final String url;
    public final int status;
    public final String contentType;

    public Reply(Object body, String url, int status, String contentType) {
      this.body = body;
      this.url = url;
      this.status = status;
      this.contentType = contentType == null ? "" : contentType;
    }

    public String text() {
      return (String) body;
    }

    public byte[] bytes() {
      return (byte[]) body;
    }
  }

  /** FetchError of src/net.js: status null when no answer came at all. */
  class FetchError extends RuntimeException {
    public final Integer status;
    public final String url;
    public boolean retryable;

    public FetchError(String message, Integer status, String url) {
      super(message);
      this.status = status;
      this.url = url;
    }
  }

  /** @param headers extra request headers, may be null */
  Reply text(String url, Map<String, String> headers);

  Reply buffer(String url, Map<String, String> headers);
}
