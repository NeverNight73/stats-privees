// Rows of the Android home screen widget, from the accounts list (GET /api/accounts).
export function widgetRows(accounts) {
  return accounts
    .filter((a) => a.summary?.latest?.followers != null)
    .slice(0, 6)
    .map((a) => ({ name: a.name || a.handle, followers: a.summary.latest.followers, gain: a.summary.deltas?.followers?.d7?.abs ?? null }));
}
