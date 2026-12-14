// Rows of the Android home screen widgets, from the accounts list (GET /api/accounts).
// Biggest account first: the small widget shows only that one.
export function widgetRows(accounts) {
  return accounts
    .filter((a) => a.summary?.latest?.followers != null)
    .sort((a, b) => b.summary.latest.followers - a.summary.latest.followers)
    .slice(0, 30)
    .map((a) => ({
      id: a.id,
      name: a.name || a.handle,
      platform: a.platform,
      followers: a.summary.latest.followers,
      approx: a.summary.latest.followersApprox === true,
      gain: a.summary.deltas?.followers?.d7?.abs ?? null,
      goal: a.goal?.target > 0 ? { target: a.goal.target, start: a.goal.start ?? 0 } : null,
    }));
}
