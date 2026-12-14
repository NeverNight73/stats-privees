// One reading for the home screen widgets while the app is closed (RefreshJob.java).

export function createBackgroundRefresh({ app, accounts, widgetRows, native }) {
  let running = null;
  async function once() {
    try {
      if (!app.store.settings.autoRefreshHours) return; // automatic readings switched off
      const result = await app.tracker.refreshAll({ onlyDue: true });
      await app.store.flush();
      // nothing new: the widgets keep their reading time
      if (result.ok) native?.setWidget?.(JSON.stringify(widgetRows(await accounts())));
    } finally {
      native?.backgroundDone?.();
    }
  }
  return () => (running ??= once().catch((err) => console.warn(err)).finally(() => (running = null)));
}
