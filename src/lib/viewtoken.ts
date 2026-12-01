// Read-only viewer token (Dec 1, the user: "Yes" to a view-only key for the iPhone app). The app build carries
// EDART_VIEW_TOKEN so nothing has to be pasted; it is accepted ONLY by GET /api/kalshi/history. Every route that
// trades or changes something (tick, sell, check, api-level, agent step, trading limits) checks EDART_APP_TOKEN alone,
// so the viewer token is refused there. Keep it that way: never read EDART_VIEW_TOKEN in a route that places, cancels
// or changes anything (viewtoken.test.ts enforces this).

/** Constant-time string compare; false for an empty token. */
export function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i % (x.length || 1)] ?? 0) ^ (y[i % (y.length || 1)] ?? 0);
  return diff === 0 && x.length > 0;
}

/** Whether `token` may read history: the full app token, or the viewer token (32+ characters, so a short or unset one never matches). */
export function canViewHistory(token: string, env: { appToken?: string | undefined; viewToken?: string | undefined }): boolean {
  if (env.appToken && safeEqual(token, env.appToken)) return true;
  if (env.viewToken && env.viewToken.length >= 32 && safeEqual(token, env.viewToken)) return true;
  return false;
}
