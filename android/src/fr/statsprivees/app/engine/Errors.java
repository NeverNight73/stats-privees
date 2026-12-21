package fr.statsprivees.app.engine;

/** The error types of src/util.js; `status` is the HTTP status the API answers with. */
public final class Errors {
  private Errors() {}

  /** Error caused by bad user input (wrong link, unknown account...). */
  public static class UserError extends RuntimeException {
    public final int status;

    public UserError(String message) {
      this(message, 400);
    }

    public UserError(String message, int status) {
      super(message);
      this.status = status;
    }
  }

  /** Error caused by a page we could not read (layout change, captcha, block...). */
  public static class ScrapeError extends RuntimeException {
    public final int status = 502;

    public ScrapeError(String message) {
      super(message);
    }
  }
}
