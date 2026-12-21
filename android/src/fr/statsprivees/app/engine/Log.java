package fr.statsprivees.app.engine;

/** Where Health and Tracker write what went wrong (the `log` of src/tracker.js, console by default there). */
public interface Log {
  void error(String message, Throwable error);

  void warn(String message);

  void info(String message);

  Log NONE = new Log() {
    @Override
    public void error(String message, Throwable error) {}

    @Override
    public void warn(String message) {}

    @Override
    public void info(String message) {}
  };
}
