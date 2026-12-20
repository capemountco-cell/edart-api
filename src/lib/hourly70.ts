import { dayBraked } from "@/lib/daybrake";
import { btcLive } from "./btcprice";
import { balanceCents, cryptoSpendableCents, kalshi, type KalshiCredentials } from "@/lib/kalshi";
import { markHighBuy, place, type Order } from "@/lib/apitrade";
import { cashRoomCents, ladderWidthPct } from "@/lib/hourly";

/**
 * HOURLY70 LIVE TEST (the owner, Dec 17 12:30 PM PT: "Let's focus on this tied to real money with the min being $0.25").
 * The paper rule Hourly70 made real at $0.25 a bet: at :30 (30 minutes before the close) on Bitcoin's hourly ladder
 * (KXBTCD), buy the side priced 65-74% nearest 70% (YES at its ask, NO at 100 - the YES bid) and hold it to the close.
 * One bet an hour. Paper so far: 2 of 2 won ($3.00 -> $3.92); far too few to know it wins, hence the small size.
 * Limited risk: no new bets once today's (Pacific) Hourly70 results are down dayStopCents, never under the
 * balance floor or during a safety stop. Its positions (entry 60-80% on KXBTCD) are left alone by the main bot.
 */
/** Cents an Hourly70 buy may pay above the listed price (Dec 19, 2026 10:40 PM PT). */
export const HOURLY70_SLIP_CENTS = 2;
/** Dec 20, 2026 10:40 AM PT (the owner: "Yes keep money on just those two" - Hour fav and HYPE Mid50): Hourly70 places no
 * real bets. Its paper account (monemetrics-app) keeps running; set back to true only on the owner's say-so. */
export const HOURLY70_LIVE = false;
export const HOURLY70 = {
  series: "KXBTCD",
  minLeft: 1620, // 27 min
  maxLeft: 1800, // 30 min
  fromCents: 65,
  toCents: 74,
  target: 70,
  betCents: 25,
  // Dec 18 2:10 AM PT (the owner: "Yes" to $1 in calm hours): under calmWidthPct (the hour's 90%-to-10% ladder width at
  // the buy) the bet is calmCents. Replay Nov 18 - Dec 18 at :30: under 0.8% wide 84-90% won at a ~70% price (119 bets),
  // 0.8% and wider 69-70% won (416 bets).
  // Dec 18 2:50 AM PT: calm bet raised to $4 (the owner: "Go with $4 but don't skip money maker just reduce cash"). No cash
  // check here on purpose: the money-maker at :45 simply sizes from whatever cash is left.
  // Dec 18 5:55 AM PT (the owner: "Yes build it, 50% far and 10% close"): a calm-hour bet is a share of the cash, by how far
  // Bitcoin is from the line as a share of the hour's width. Replay of 93 calm, no-loss-sign :30 bets (Nov 18 - Dec 18):
  // 0.2+ of the width away 94% won (+35c per $1, 50 bets); 0.1-0.2 away 74% won (+7c per $1, 43 bets; 11 of the 14 losses).
  calmWidthPct: 0.8,
  calmFarCushionShare: 0.2,
  calmFarShare: 0.5,
  calmCloseShare: 0.1,
  // Dec 19, 2026 3:20 PM PT (the owner deposited $288 before betting $50-$200 a day): at 50% one calm bet was about $144,
  // and one loss would cost 2.5 times the 20% day stop across all rules (loose15.ts ALL_RULES_DAY_STOP), which can't stop a
  // single bet. No Hourly70 bet costs more than this share of the cash, so one loss stays inside the day stop.
  // Dec 19, 2026 3:35 PM PT (the owner: "stop betting at this size"): 5% of the cash at most.
  calmMaxShare: 0.05,
  // Dec 19, 2026 3:42 PM PT (the owner: "$5 bets"): never more than $5 a bet.
  calmMaxCents: 500,
  // No new bets once today's Hourly70 results are down this much (the owner, Dec 18 2:15 AM PT: "Let's go with $2", was $1).
  dayStopCents: 200,
  // Positions and fills priced in this band on the series are this test's (the money-maker buys at 85%+). Wide on the
  // low side: a fill can come in well under the order's price (Dec 17 6:30 PM: ordered 65%, filled 59%).
  ownLo: 30,
  ownHi: 80,
} as const;

/**
 * Dec 18 2 AM PT (the owner: "Forecast when that would occur and reduce the net"): Hourly70's loss signs, from a replay of
 * 549 :30 bets over Nov 18 - Dec 18 (Kalshi 1-minute prices, Coinbase Bitcoin). Bets with either sign won 55-68% at a
 * ~70% price (-5 to -22c per $1); the rest won 75-76% (+6c per $1), in the first 20 days and in the last 10 alike, and at
 * :25 and :35 too. With a sign the test skips the hour.
 * - against: Bitcoin moved againstPct% or more away from our side over the last 5 complete minutes.
 * - close: Bitcoin is less than minCushionShare of the hour's width (90%-to-10% ladder) from the line, or past it.
 */
export const HOURLY70_SIGNS = { againstPct: 0.15, minCushionShare: 0.1 } as const;

export function hourly70Signs(o: { outcome: "yes" | "no"; strike: number | null; spot: number | null; move5: number | null; widthPct: number | null }): string[] {
  const out: string[] = [];
  const sg = o.outcome === "yes" ? 1 : -1;
  if (o.move5 !== null && Number.isFinite(o.move5) && sg * o.move5 * 100 <= -HOURLY70_SIGNS.againstPct) out.push(`Bitcoin moved ${Math.abs(o.move5 * 100).toFixed(2)}% against the side in 5 min`);
  if (o.strike !== null && o.spot && o.widthPct && o.widthPct > 0) {
    const cushion = (sg * (o.spot - o.strike) / o.spot) * 100;
    if (cushion / o.widthPct < HOURLY70_SIGNS.minCushionShare) out.push(`line close for the width (${cushion.toFixed(2)}% of ${o.widthPct.toFixed(2)}%)`);
  }
  return out;
}

/** How far Bitcoin is on our side of the line, as a share of the hour's width (negative: past the line); null without data. */
export function hourly70CushionShare(o: { outcome: "yes" | "no"; strike: number | null; spot: number | null; widthPct: number | null }): number | null {
  if (o.strike === null || !o.spot || !o.widthPct || o.widthPct <= 0) return null;
  const sg = o.outcome === "yes" ? 1 : -1;
  return ((sg * (o.spot - o.strike)) / o.spot) * 100 / o.widthPct;
}

/**
 * The bet. In an hour under calmWidthPct wide: calmFarShare of the cash when Bitcoin is calmFarCushionShare of the width or
 * more from the line, calmCloseShare when closer; never more than the cash can pay with the fee. Otherwise (or when the
 * width, the cushion or the cash can't be read) betCents.
 */
export function hourly70BetCents(widthPct: number | null, cashCents: number | null, cushionShare: number | null, priceCents: number, t = HOURLY70): { cents: number; note: string } {
  const calm = widthPct !== null && widthPct > 0 && widthPct < t.calmWidthPct;
  if (!calm || cashCents === null || !(cashCents > 0) || cushionShare === null) return { cents: t.betCents, note: calm ? "calm, but cash or cushion unread: small bet" : "not calm" };
  const far = cushionShare >= t.calmFarCushionShare;
  const share = far ? t.calmFarShare : t.calmCloseShare;
  const cents = Math.min(Math.floor(cashCents * Math.min(share, t.calmMaxShare)), t.calmMaxCents, cashRoomCents(cashCents, priceCents));
  return { cents, note: `calm, ${far ? "far from" : "close to"} the line (${cushionShare.toFixed(2)} of the width): ${Math.min(share, t.calmMaxShare) * 100}% of the cash` };
}

/** Bitcoin now (live ticker) and its log move over about the last 5 minutes (btcprice.ts: candles run 2-3 minutes behind). */
async function btcNow(): Promise<{ spot: number | null; move5: number | null }> {
  return btcLive().catch(() => ({ spot: null, move5: null }));
}

type Quote = { ticker: string; yb: number | null; ya: number | null };

const cents = (d?: string): number | null => (d == null || d === "" ? null : Math.round(Number(d) * 100));

/** The side priced in the band nearest 70%: YES at its ask, NO at 100 - the YES bid. Lines with no two-sided book are skipped. */
export function pick70(quotes: Quote[], t = HOURLY70): { ticker: string; outcome: "yes" | "no"; priceCents: number } | null {
  let best: { ticker: string; outcome: "yes" | "no"; priceCents: number } | null = null;
  for (const q of quotes) {
    if (q.yb === null || q.ya === null || q.yb <= 0 || q.ya >= 100) continue;
    for (const [outcome, p] of [["yes", q.ya], ["no", 100 - q.yb]] as const) {
      if (p < t.fromCents || p > t.toCents) continue;
      if (!best || Math.abs(p - t.target) < Math.abs(best.priceCents - t.target)) best = { ticker: q.ticker, outcome, priceCents: p };
    }
  }
  return best;
}

/** A KXBTCD position or fill that belongs to this test (priced 60-80%). */
export function isHourly70Position(ticker: string, p: { side: string; entryCents: number }): boolean {
  return ticker.startsWith(`${HOURLY70.series}-`) && p.side !== "none" && p.entryCents >= HOURLY70.ownLo && p.entryCents <= HOURLY70.ownHi;
}

type Fill = { ticker?: string; market_ticker?: string; outcome_side?: string; side?: string; count_fp?: string; yes_price_dollars?: string; no_price_dollars?: string; fee_cost?: string };
type Settlement = { ticker?: string; revenue?: number };

function fillPrice(f: Fill): number {
  return Number((f.outcome_side ?? f.side) === "no" ? f.no_price_dollars : f.yes_price_dollars) * 100;
}
export function isHourly70Fill(f: Fill): boolean {
  const t = f.ticker ?? f.market_ticker ?? "";
  const p = fillPrice(f);
  return t.startsWith(`${HOURLY70.series}-`) && p >= HOURLY70.ownLo && p <= HOURLY70.ownHi;
}

/** Today's net on settled Hourly70 bets, in cents (what came back minus what was paid, fees included). */
export function dayNet70(fills: Fill[], setts: Settlement[]): number {
  const cost = new Map<string, number>();
  for (const f of fills) {
    if (!isHourly70Fill(f)) continue;
    const t = f.ticker ?? f.market_ticker ?? "";
    cost.set(t, (cost.get(t) ?? 0) + Number(f.count_fp ?? 0) * fillPrice(f) + Number(f.fee_cost ?? 0) * 100);
  }
  let net = 0;
  for (const s of setts) if (s.ticker && cost.has(s.ticker)) net += Number(s.revenue ?? 0) - cost.get(s.ticker)!;
  return net;
}

let lastTry = 0;
const boughtHours = new Set<number>();

type OrderRow = { ticker?: string; created_time?: string; status?: string; fill_count_fp?: string };
/** This hour's Hourly70 order: any KXBTCD order placed 25-31 minutes before the close that filled or is resting. The
 * money-maker buys at 15 minutes, so the time alone tells them apart, whatever price the fill came in at (Dec 17: a
 * fill at 59% fell outside the price band and the test bought a second line a minute later). */
export function boughtThisHour(orders: OrderRow[], closeSec: number): boolean {
  return orders.some((o) => {
    if (!(o.ticker ?? "").startsWith(`${HOURLY70.series}-`)) return false;
    const at = Date.parse(o.created_time ?? "") / 1000;
    if (!(at >= closeSec - 1860 && at <= closeSec - 1500)) return false;
    return Number(o.fill_count_fp ?? 0) > 0 || o.status === "resting" || o.status === "executed";
  });
}

/** The test's step: null when there is nothing to do; otherwise what it bought or why not. */
export async function hourly70Step(creds: KalshiCredentials, nowMs: number, okToBuy: boolean, sinceSec: number, dayRoom?: { cents: number }): Promise<string[] | null> {
  if (!HOURLY70_LIVE) return null;
  const T = HOURLY70;
  const closeSec = Math.ceil(nowMs / 3_600_000) * 3600;
  const left = closeSec - nowMs / 1000;
  if (left < T.minLeft || left > T.maxLeft) return null;
  if (boughtHours.has(closeSec) || nowMs - lastTry < 20_000) return null;
  lastTry = nowMs;
  if (!okToBuy) return ["hourly70 test: buys are paused (safety stop or balance floor)"];
  const [hour, orders, day, setts, dayY, settsY] = await Promise.all([
    kalshi<{ fills?: Fill[] }>(creds, "GET", `/portfolio/fills?min_ts=${closeSec - 3600}&limit=200`),
    kalshi<{ orders?: OrderRow[] }>(creds, "GET", `/portfolio/orders?min_ts=${closeSec - 3600}&limit=200`),
    kalshi<{ fills?: Fill[] }>(creds, "GET", `/portfolio/fills?min_ts=${sinceSec}&limit=200`),
    kalshi<{ settlements?: Settlement[] }>(creds, "GET", `/portfolio/settlements?min_ts=${sinceSec}&limit=200`),
    // Dec 18 (the owner): yesterday too, for the day brake (src/lib/daybrake.ts).
    kalshi<{ fills?: Fill[] }>(creds, "GET", `/portfolio/fills?min_ts=${sinceSec - 86400}&limit=200`).catch(() => ({ fills: [] as Fill[] })),
    kalshi<{ settlements?: Settlement[] }>(creds, "GET", `/portfolio/settlements?min_ts=${sinceSec - 86400}&limit=200`).catch(() => ({ settlements: [] as Settlement[] })),
  ]);
  // Already bought this hour: by its orders' time (any fill price), or by a fill in its price band.
  if (boughtThisHour(orders.orders ?? [], closeSec) || (hour.fills ?? []).some(isHourly70Fill)) { boughtHours.add(closeSec); return null; }
  const net = dayNet70(day.fills ?? [], setts.settlements ?? []);
  if (net <= -T.dayStopCents) return [`hourly70 test: today is down ${(-net / 100).toFixed(2)}; no more bets until tomorrow`];
  const [list, btc, cash] = await Promise.all([
    kalshi<{ markets?: { ticker: string; close_time: string; open_time: string; strike_type?: string; floor_strike?: number; yes_bid_dollars?: string; yes_ask_dollars?: string }[] }>(
      creds, "GET", `/markets?series_ticker=${T.series}&status=open&limit=1000`),
    btcNow(),
    balanceCents(creds, nowMs).then((b) => cryptoSpendableCents(b)).catch(() => null),
  ]);
  const hourMs = (list.markets ?? []).filter((m) => Date.parse(m.close_time) / 1000 === closeSec);
  const quotes = hourMs.map((m) => ({ ticker: m.ticker, yb: cents(m.yes_bid_dollars), ya: cents(m.yes_ask_dollars) }));
  const p = pick70(quotes);
  if (!p) return ["hourly70 test: no line priced 65-74% right now"];
  const strike = hourMs.find((m) => m.ticker === p.ticker)?.floor_strike ?? null;
  const widthPct = ladderWidthPct(hourMs.filter((m) => m.strike_type === "greater"));
  const signs = hourly70Signs({ outcome: p.outcome, strike, spot: btc.spot, move5: btc.move5, widthPct });
  if (signs.length) { boughtHours.add(closeSec); return [`hourly70 test: no buy (loss sign: ${signs.join("; ")}) ${p.outcome.toUpperCase()} ${p.ticker} at ${p.priceCents}c`]; }
  // Dec 18 8:35 PM PT (the owner: "remove bets that are down"): non-calm hours are off real money (2 of 4 won, -32c per $1
  // since Dec 18); calm hours still bet.
  if (!(widthPct !== null && widthPct > 0 && widthPct < HOURLY70.calmWidthPct)) { boughtHours.add(closeSec); return [`hourly70 test: no buy (not a calm hour: ${widthPct === null ? "width unknown" : `${widthPct.toFixed(2)}% wide`})`]; }
  const cushion = hourly70CushionShare({ outcome: p.outcome, strike, spot: btc.spot, widthPct });
  // Dec 18 10:05 PM PT (the owner: "every loss we study & mitigate"; 9:30 PM bet lost, Bitcoin 0.14 of the width from the
  // line): calm hours bet only when Bitcoin is far from the line. Replay of 93 calm :30 bets: close (0.1-0.2 of the width)
  // won 74% for +7c per $1 and held 11 of the 14 losses; far (0.2+) won 94% for +35c per $1.
  if (cushion !== null && cushion < HOURLY70.calmFarCushionShare) { boughtHours.add(closeSec); return [`hourly70 test: no buy (calm but Bitcoin close to the line: ${cushion.toFixed(2)} of the width)`]; }
  const sized = hourly70BetCents(widthPct, cash, cushion, p.priceCents);
  // Dec 18 (the owner): the day brake, half size the day after Hourly70 lost money (yesterday = since yesterday's start
  // minus today, Las Vegas time).
  const brake = dayBraked(sized.cents, dayNet70(dayY.fills ?? [], settsY.settlements ?? []) - net);
  // Dec 19, 2026 (loose15.ts dayRoomCents): never more than what is left under today's 20% stop, open bets counted as lost.
  const roomLeft = dayRoom?.cents ?? Infinity;
  if (roomLeft < 100 && roomLeft < brake.cents) { boughtHours.add(closeSec); return [`hourly70 test: no buy (only $${(Math.max(0, roomLeft) / 100).toFixed(2)} left under today's 20% stop)`]; }
  const betCents = Math.min(brake.cents, roomLeft);
  sized.note += brake.note;
  const count = Math.floor((betCents / p.priceCents) * 100) / 100;
  if (count < 0.01) return null;
  // Dec 19, 2026 10:40 PM PT (bug fix): the price comes from the market list, which can trail the book by seconds, and
  // the order is immediate-or-cancel, so every calm-hour buy from 5:30 to 10:30 PM filled 0. Allow up to 2c above the
  // listed price (it still fills at the best price on the book); the bet's dollars are unchanged.
  const order: Order = { ticker: p.ticker, outcome: p.outcome, action: "buy", count, priceCents: Math.min(p.priceCents + HOURLY70_SLIP_CENTS, 99) };
  const placed = await place(creds, order, "hourly70");
  if (placed.filled > 0 && dayRoom) dayRoom.cents -= placed.filled * order.priceCents;
  if (placed.filled > 0) { boughtHours.add(closeSec); markHighBuy(order.ticker, order.outcome === "yes" ? "up" : "down", nowMs); }
  return [`hourly70 test: BUY ${order.outcome.toUpperCase()} ${order.ticker} at ${order.priceCents}c, ${count} contracts (${(betCents / 100).toFixed(2)} dollar, ${widthPct === null ? "width unknown" : `${widthPct.toFixed(2)}% wide`}; ${sized.note}), filled ${placed.filled}, holding to the close`];
}
