/**
 * DAY BRAKE (the owner, Dec 18 11:55 AM PT: "Yes" to adding a day brake to every live rule). On the day after a rule
 * lost money (its own net over yesterday, Las Vegas time), it bets half its usual size. It never raises a bet. Replay
 * on the money-maker's 135 real bets (Dec 10-18) from $300: today's rules $105.77 -> $150.85 with the brake; at 20% on
 * Clean hours only $217.92 -> $240.89. It caps damage on a bad stretch; it cannot predict a loss.
 */
export const DAY_BRAKE = { share: 0.5 } as const;

/** The Las Vegas day (YYYY-MM-DD) of a moment. */
export const dayLV = (ms: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

/** Yesterday's Las Vegas day relative to `nowMs`. */
export const yesterdayLV = (nowMs: number) => dayLV(Date.parse(`${dayLV(nowMs)}T12:00:00Z`) - 86_400_000);

/** Net (cents) of trades opened yesterday, Las Vegas time. */
export function yesterdayNetCents(trades: { profitCents: number; openedAt: string }[], nowMs: number): number {
  const y = yesterdayLV(nowMs);
  return trades.filter((t) => dayLV(Date.parse(t.openedAt)) === y).reduce((s, t) => s + t.profitCents, 0);
}

/** The bet after the brake: half (at least 1 cent) when yesterday lost money, else unchanged with no note. */
export function dayBraked(cents: number, yesterdayCents: number): { cents: number; note: string } {
  if (!(yesterdayCents < 0) || !(cents > 1)) return { cents, note: "" };
  return { cents: Math.max(1, Math.floor(cents * DAY_BRAKE.share)), note: ` (day brake: yesterday lost ${(-yesterdayCents / 100).toFixed(2)}; half size)` };
}
