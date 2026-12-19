// One reading for the widgets and notifications while the app is closed (RefreshJob.java).

export function createBackgroundRefresh({ app, accounts, widgetRows, native }) {
  let running = null;
  async function once() {
    try {
      // 0: automatic readings switched off; the folder sync and the day's reminders still run
      const result = app.store.settings.autoRefreshHours ? await app.tracker.refreshAll({ onlyDue: true }) : null;
      if (result) await app.store.flush();
      // a folder out of reach must not cost the widgets their reading
      const synced = await Promise.resolve(app.sync?.()).catch((err) => console.warn(err));
      // no timers in the hidden page: evening recap and ideas of the day are checked here
      if (app.tracker.checkDaily) {
        await app.tracker.checkDaily();
        await app.store.flush();
      }
      // nothing new (no reading, nothing from the other device): the widgets keep their reading time
      if (result?.ok || synced?.added) native?.setWidget?.(JSON.stringify(widgetRows(await accounts())));
    } finally {
      native?.backgroundDone?.();
    }
  }
  return () => (running ??= once().catch((err) => console.warn(err)).finally(() => (running = null)));
}
