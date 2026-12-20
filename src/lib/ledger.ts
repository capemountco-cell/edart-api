// Today's trades and profit, rebuilt from Kalshi's own records (fills and
// settlements, fees included), so the app's "profit today" always matches
// the account. Pure reconstruction plus one network reader.

import { COINS, kalshi, type KalshiCredentials } from "./kalshi";
import { ruleOfFill } from "./loose15";

/** A fill as Kalshi returns it (only the fields used here). */
export type RawFill = {
  ticker?: string;
  market_ticker?: string;
  order_id?: string;
  book_side?: "bid" | "ask";
  outcome_side?: "yes" | "no";
  count_fp?: string;
  yes_price_dollars?: string;
  fee_cost?: string;
  created_time?: string;
};

/** A settlement as Kalshi returns it (only the fields used here). */
export type RawSettlement = {
  ticker?: string;
  market_result?: string;
  yes_count_fp?: string;
  no_count_fp?: string;
  revenue?: number;
  fee_cost?: string;
  settled_time?: string;
};

export type Trade = {
  coin: string;
  ticker: string;
  side: "up" | "down";
  contracts: number;
  /** Average price paid per contract for the side bought (cents). */
  boughtAtCents: number;
  /** Average price received per contract when sold, or 100/0 when it settled (cents). */
  soldAtCents: number;
  /** Paid for the contracts, fees on the buys included (cents). */
  costCents: number;
  /** Received for them: sales, or the settlement payout (cents). */
  proceedsCents: number;
  /** Every fee on the trade (cents). */
  feesCents: number;
  /** Proceeds minus what was paid minus every fee (cents). */
  profitCents: number;
  openedAt: string;
  closedAt: string;
  how: "sold" | "settled-won" | "settled-lost";
  /** Which rule bought it, read from when it was bought and its size (see tierOf); absent when it can't be told. */
  tier?: Tier;
};

export type Tier = "high" | "medium" | "low" | "addon";

export type Today = { profitCents: number; wins: number; losses: number; trades: Trade[]; buys: number; spentCents: number };

const num = (s: string | number | undefined) => {
  const v = Number(s ?? 0);
  return Number.isFinite(v) ? v : 0;
};
const r2 = (x: number) => Math.round(x * 100) / 100;

/** The coin a ticker belongs to ("KXDOGE15M-26NOV251730-30" → "DOGE"). */
export function coinOf(ticker: string): string {
  const c = COINS.find((c) => ticker.startsWith(`${c.series}-`));
  return c ? c.coin : ticker.split("-")[0]!.replace(/^KX/, "").replace(/15M$/, "");
}

type Open = {
  side: "up" | "down";
  ticker: string;
  openedAt: string;
  /** Contracts bought (opening fills) and what they cost, per contract price summed (cents). */
  bought: number;
  boughtCents: number;
  /** Contracts sold (closing fills) and what they fetched (cents). */
  sold: number;
  soldCents: number;
  buyFeesCents: number;
  feesCents: number;
  /** Each opening fill (time, contracts, cost in cents, fee in cents), to split a round two rules bought (splitByRule). */
  buys?: { at: string; count: number; cents: number; fee: number }[];
};

/**
 * Closed trades from fills (any order) and settlements. A fill's book_side
 * says which way it moved the position (bid = toward UP, ask = toward DOWN);
 * its price for the side traded is the YES price for UP, 1 minus it for
 * DOWN. A trade opens when the position leaves zero and closes when it gets
 * back to zero, or when the market settles with contracts still held. A
 * position still open (no settlement yet) is left out.
 */
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const etHourMin = (ms: number) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(new Date(ms));

/** When a 15-minute market closes, from its ticker ("KXXRP15M-26NOV291515-15" → 3:15 PM New York time on Nov 29 2026), or null. */
export function closeMsOf(ticker: string): number | null {
  // 15-minute tickers end -YYMONDDHHMM-; hourly ones (KXBTCD-26NOV2918-T59299.99) -YYMONDDHH-, closing on the hour.
  const m = /-(\d{2})([A-Z]{3})(\d{2})(\d{2})(\d{2})?-/.exec(ticker);
  if (!m) return null;
  const mon = MONTHS.indexOf(m[2]!);
  if (mon < 0) return null;
  const mm = m[5] ?? "00";
  const [y, d, h, mi] = [2000 + Number(m[1]), Number(m[3]), Number(m[4]), Number(mm)];
  for (const off of [5, 4]) {
    const ms = Date.UTC(y, mon, d, h + off, mi);
    if (etHourMin(ms) === `${m[4]}:${mm}`) return ms;
  }
  return null;
}

/** Most a low-confidence buy costs (flat 10c bet, +2c for rounding, +1c of fees). */
const LOW_MAX_COST_CENTS = 13;

/**
 * Which rule bought a trade, from how long before the close it was bought and what it cost:
 * a flat ~10c bet is low confidence; otherwise 3-5 min left is the add-on test, 5-10 min left
 * high confidence, and 10+ min left medium confidence (the windows in rules.json's confidence).
 */
export function tierOf(t: Pick<Trade, "ticker" | "openedAt" | "costCents">): Tier | undefined {
  const close = closeMsOf(t.ticker);
  const opened = Date.parse(t.openedAt);
  if (close === null || !Number.isFinite(opened)) return undefined;
  if (t.costCents <= LOW_MAX_COST_CENTS) return "low";
  const left = (close - opened) / 1000;
  if (left < 0) return undefined;
  if (left < 300) return "addon";
  if (left <= 600) return "high";
  return "medium";
}

/**
 * Dec 20, 2026 4:15 AM PT (the owner: History showed "HYPE Early55, bet $21" for a round HYPE Early55 bought for $5 and
 * HYPE Mid50 for $15): a 15-minute round held to the close by more than one live rule is one trade per rule, each with its
 * own buys, so History shows each rule's own bet. Rules are told apart the bot's way (ruleOfFill: seconds left and price).
 */
export function splitByRule(o: Open): Open[] {
  if (!/15M-/.test(o.ticker) || !o.buys || o.buys.length < 2) return [o];
  const groups = new Map<string, NonNullable<Open["buys"]>>();
  for (const b of o.buys) {
    const price = b.count > 0 ? b.cents / b.count : 0;
    const yesCents = o.side === "up" ? price : 100 - price;
    const rule = ruleOfFill({ ticker: o.ticker, created_time: b.at, outcome_side: o.side === "up" ? "yes" : "no", yes_price_dollars: String(yesCents / 100), no_price_dollars: String((100 - yesCents) / 100) });
    (groups.get(rule) ?? groups.set(rule, []).get(rule)!).push(b);
  }
  if (groups.size < 2) return [o];
  return [...groups.values()].map((list) => {
    const fee = list.reduce((a, b) => a + b.fee, 0);
    return { side: o.side, ticker: o.ticker, openedAt: list[0]!.at, bought: list.reduce((a, b) => a + b.count, 0), boughtCents: list.reduce((a, b) => a + b.cents, 0), sold: 0, soldCents: 0, buyFeesCents: fee, feesCents: fee, buys: list };
  });
}

export function tradesFrom(fills: RawFill[], settlements: RawSettlement[]): Trade[] {
  const byTicker = new Map<string, RawFill[]>();
  for (const f of fills) {
    const t = f.ticker ?? f.market_ticker;
    if (!t || (f.book_side !== "bid" && f.book_side !== "ask")) continue;
    (byTicker.get(t) ?? byTicker.set(t, []).get(t)!).push(f);
  }
  const settled = new Map<string, RawSettlement>();
  for (const s of settlements) if (s.ticker) settled.set(s.ticker, s);

  const out: Trade[] = [];
  const close = (o: Open, closedAt: string, how: Trade["how"], payoutCents: number, settleFeeCents: number) => {
    const proceeds = o.soldCents + payoutCents;
    const fees = o.feesCents + settleFeeCents;
    const contracts = r2(o.bought);
    out.push({
      coin: coinOf(o.ticker),
      ticker: o.ticker,
      side: o.side,
      contracts,
      boughtAtCents: contracts > 0 ? r2(o.boughtCents / o.bought) : 0,
      soldAtCents: how === "sold" ? (o.sold > 0 ? r2(o.soldCents / o.sold) : 0) : how === "settled-won" ? 100 : 0,
      costCents: r2(o.boughtCents + o.buyFeesCents),
      proceedsCents: r2(proceeds),
      feesCents: r2(fees),
      profitCents: r2(proceeds - o.boughtCents - fees),
      openedAt: o.openedAt,
      closedAt,
      how,
    });
    const last = out[out.length - 1]!;
    const tier = tierOf(last);
    if (tier) last.tier = tier;
  };

  for (const [ticker, list] of byTicker) {
    list.sort((a, b) => Date.parse(a.created_time ?? "") - Date.parse(b.created_time ?? ""));
    let pos = 0; // YES-equivalent: + holds UP, - holds DOWN
    let open: Open | null = null;
    for (const f of list) {
      let count = num(f.count_fp);
      const yes = num(f.yes_price_dollars) * 100;
      const fee = num(f.fee_cost) * 100;
      const dir = f.book_side === "bid" ? 1 : -1;
      const at = f.created_time ?? "";
      // A fill that crosses zero is split: the part that closes, then the part that opens.
      while (count > 1e-9) {
        if (Math.abs(pos) < 1e-9) {
          open = { side: dir > 0 ? "up" : "down", ticker, openedAt: at, bought: 0, boughtCents: 0, sold: 0, soldCents: 0, buyFeesCents: 0, feesCents: 0 };
        }
        const o: Open = open!;
        const opening = (o.side === "up" && dir > 0) || (o.side === "down" && dir < 0);
        const price = o.side === "up" ? yes : 100 - yes;
        const part = opening ? count : Math.min(count, Math.abs(pos));
        const partFee = fee * (part / num(f.count_fp) || 0);
        if (opening) {
          o.bought += part;
          o.boughtCents += part * price;
          o.buyFeesCents += partFee;
          (o.buys ??= []).push({ at, count: part, cents: part * price, fee: partFee });
        } else {
          o.sold += part;
          o.soldCents += part * price;
        }
        o.feesCents += partFee;
        pos += dir * part;
        count -= part;
        if (Math.abs(pos) < 1e-9) {
          pos = 0;
          close(o, at, "sold", 0, 0);
          open = null;
        }
      }
    }
    if (open && Math.abs(pos) > 1e-9) {
      const s = settled.get(ticker);
      if (s && (s.market_result === "yes" || s.market_result === "no")) {
        const won = (open.side === "up") === (s.market_result === "yes");
        // Fees were all charged on the fills; a settlement's fee_cost repeats their total, so it is not added again.
        const how = won ? "settled-won" : "settled-lost";
        const parts = open.sold === 0 ? splitByRule(open) : [open];
        for (const part of parts) close(part, s.settled_time ?? "", how, open.bought > 0 ? num(s.revenue) * (part.bought / open.bought) : 0, 0);
      }
    }
  }
  // A sliver left over from an earlier sale (worth under a cent either way) isn't a trade anyone made: leave it out of the
  // record. A sliver is only a leftover when the same market has a bigger trade too; a lone sub-cent trade is a 1-cent
  // test's real buy (Nov 30: gold, oil and copper at 91-98% were being dropped; the 1-cent tests at 65-72% would be too).
  const bigIn = new Set(out.filter((t) => t.costCents >= 1).map((t) => t.ticker));
  return out
    .filter((t) => !(t.costCents < 1 && Math.abs(t.profitCents) < 1 && bigIn.has(t.ticker)))
    .sort((a, b) => Date.parse(b.closedAt) - Date.parse(a.closedAt));
}

/** Today from closed trades, plus buys and spending for the daily limits (every opening order counts). */
export function todayFrom(fills: RawFill[], settlements: RawSettlement[]): Today {
  const trades = tradesFrom(fills, settlements);
  const profitCents = r2(trades.reduce((s, t) => s + t.profitCents, 0));
  // Buys for the limits: orders that opened or added to a position, open ones included.
  const opened = new Map<string, number>();
  const byTicker = new Map<string, RawFill[]>();
  for (const f of fills) {
    const t = f.ticker ?? f.market_ticker;
    if (t) (byTicker.get(t) ?? byTicker.set(t, []).get(t)!).push(f);
  }
  for (const list of byTicker.values()) {
    list.sort((a, b) => Date.parse(a.created_time ?? "") - Date.parse(b.created_time ?? ""));
    let pos = 0;
    for (const f of list) {
      const dir = f.book_side === "bid" ? 1 : f.book_side === "ask" ? -1 : 0;
      const count = num(f.count_fp);
      const yes = num(f.yes_price_dollars) * 100;
      const adds = pos === 0 || Math.sign(pos) === dir;
      if (adds && dir !== 0) {
        const key = f.order_id ?? `${f.created_time}-${count}`;
        opened.set(key, (opened.get(key) ?? 0) + count * (dir > 0 ? yes : 100 - yes));
      }
      pos += dir * count;
      if (Math.abs(pos) < 1e-9) pos = 0;
    }
  }
  const spentCents = r2([...opened.values()].reduce((s, v) => s + v, 0));
  return {
    profitCents,
    wins: trades.filter((t) => t.profitCents > 0).length,
    losses: trades.filter((t) => t.profitCents <= 0).length,
    trades,
    buys: opened.size,
    spentCents,
  };
}

async function allPages<T>(creds: KalshiCredentials, path: string, key: string, maxPages = 10): Promise<T[]> {
  const out: T[] = [];
  let cursor = "";
  for (let page = 0; page < maxPages; page++) {
    const r = await kalshi<Record<string, unknown>>(creds, "GET", `${path}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    out.push(...((r[key] as T[] | undefined) ?? []));
    cursor = (r["cursor"] as string | undefined) ?? "";
    if (!cursor) break;
  }
  return out;
}

/** An order as Kalshi returns it (only the fields used here). */
export type RawOrder = { order_id?: string; client_order_id?: string; ticker?: string };

/** Orders Monemetrics places carry a client order id starting with this (see apitrade.ts place()). */
export const OWN_ORDER_PREFIX = "edart-";

/**
 * Only Monemetrics' trading: the fills and settlements of markets where at
 * least one of its own orders filled. The account may also hold the user's
 * own trades from the Kalshi app, or older trades from before Monemetrics,
 * which are not its record. A market it traded keeps every fill, so a
 * position it opened and the user closed by hand still adds up.
 */
export function onlyOwn(fills: RawFill[], settlements: RawSettlement[], orders: RawOrder[]): { fills: RawFill[]; settlements: RawSettlement[] } {
  const own = new Set(orders.filter((o) => (o.client_order_id ?? "").startsWith(OWN_ORDER_PREFIX)).map((o) => o.order_id));
  const tickers = new Set(fills.filter((f) => f.order_id !== undefined && own.has(f.order_id)).map((f) => f.ticker ?? f.market_ticker));
  return {
    fills: fills.filter((f) => tickers.has(f.ticker ?? f.market_ticker)),
    settlements: settlements.filter((x) => tickers.has(x.ticker)),
  };
}

async function ownRecords(creds: KalshiCredentials, fromSec: number, maxPages: number) {
  const [fills, settlements, orders] = await Promise.all([
    allPages<RawFill>(creds, `/portfolio/fills?min_ts=${fromSec}&limit=1000`, "fills", maxPages),
    allPages<RawSettlement>(creds, `/portfolio/settlements?min_ts=${fromSec}&limit=1000`, "settlements", maxPages),
    allPages<RawOrder>(creds, `/portfolio/orders?min_ts=${fromSec}&limit=1000`, "orders", maxPages),
  ]);
  return onlyOwn(fills, settlements, orders);
}

/**
 * Today's ledger is read on every trading step but changes only when a trade
 * fills; reading Kalshi's fills, settlements and orders each time slowed the
 * step between seeing a price and sending the order. Kept 20 seconds (while
 * the server stays warm).
 */
const DAY_TTL_MS = 20_000;
const dayCache = new Map<number, { at: number; today: Today }>();

/** Today's trades from Kalshi (Monemetrics' own): fills and settlements since `sinceSec` (the start of the user's day). */
export async function dayLedger(creds: KalshiCredentials, sinceSec: number, nowMs = Date.now()): Promise<Today> {
  const key = Math.floor(sinceSec);
  const hit = dayCache.get(key);
  if (hit && nowMs - hit.at < DAY_TTL_MS) return hit.today;
  const { fills, settlements } = await ownRecords(creds, key, 10);
  const today = todayFrom(fills, settlements);
  dayCache.clear();
  dayCache.set(key, { at: nowMs, today });
  return today;
}

// --- Overall safety stop ------------------------------------------------------

/**
 * How far the bot's own trading has fallen from its best point: running
 * profit over `trades` (in closing order) from 0, its peak, and the drop
 * from that peak to now, also as a share of the account at the peak
 * (balance now plus the drop). Deposits and withdrawals aren't trades, so
 * they don't move it. Pure.
 */
export function drawdownFrom(trades: Pick<Trade, "profitCents" | "closedAt">[], balanceCents: number): { dropCents: number; share: number } {
  let run = 0;
  let peak = 0;
  for (const t of [...trades].sort((a, b) => a.closedAt.localeCompare(b.closedAt))) {
    run += t.profitCents;
    peak = Math.max(peak, run);
  }
  const dropCents = Math.round((peak - run) * 100) / 100;
  const base = balanceCents + dropCents;
  return { dropCents, share: base > 0 ? dropCents / base : 0 };
}

const DRAWDOWN_TTL_MS = 60_000;
let drawdownCache: { at: number; days: number; trades: Trade[] } | null = null;
// Dec 10 (audit): the hourly rule now asks for more days than the safety stop; one fetch of the longest window serves both,
// so the two callers don't refetch each other's window every tick.
let drawdownWidest = { days: 0, at: 0 };

/** The last `days` days of closed trades for the safety stop (read at most once a minute). */
export async function recentTrades(creds: KalshiCredentials, days: number, nowMs = Date.now()): Promise<Trade[]> {
  if (nowMs - drawdownWidest.at > 10 * 60_000) drawdownWidest = { days: 0, at: nowMs };
  if (days > drawdownWidest.days) drawdownWidest = { days, at: nowMs };
  const sinceMs = nowMs - days * 86_400_000;
  const keep = (ts: Trade[]) => ts.filter((t) => Date.parse(t.closedAt) >= sinceMs);
  if (drawdownCache && drawdownCache.days >= days && nowMs - drawdownCache.at < DRAWDOWN_TTL_MS) return keep(drawdownCache.trades);
  const fetchDays = Math.max(days, drawdownWidest.days);
  const fromMs = nowMs - fetchDays * 86_400_000;
  const { fills, settlements } = await ownRecords(creds, Math.floor(fromMs / 1000) - 86_400, 60);
  const trades = tradesFrom(fills, settlements).filter((t) => Date.parse(t.closedAt) >= fromMs);
  drawdownCache = { at: nowMs, days: fetchDays, trades };
  return keep(trades);
}

// --- History: closed trades over many days ---------------------------------

export type Day = { date: string; profitCents: number; feesCents: number; trades: number; wins: number; losses: number };
export type History = {
  trades: Trade[];
  days: Day[];
  totals: { profitCents: number; feesCents: number; trades: number; wins: number; losses: number };
};

/** "YYYY-MM-DD" of an instant in a time zone (falls back to UTC for an unknown zone). */
export function dateIn(iso: string, tz: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

/**
 * Closed trades that ended at or after `sinceMs`, newest first, and one row
 * per day (in `tz`) with profit, fees and wins: Kalshi's own numbers, fees
 * included. Fills from before the window may be passed in so a trade opened
 * just before it is rebuilt whole; only its close time decides the window.
 */
export function historyFrom(fills: RawFill[], settlements: RawSettlement[], sinceMs: number, tz: string): History {
  const trades = tradesFrom(fills, settlements).filter((t) => Date.parse(t.closedAt) >= sinceMs);
  const byDay = new Map<string, Day>();
  for (const t of trades) {
    const date = dateIn(t.closedAt, tz);
    const d = byDay.get(date) ?? { date, profitCents: 0, feesCents: 0, trades: 0, wins: 0, losses: 0 };
    d.profitCents = r2(d.profitCents + t.profitCents);
    d.feesCents = r2(d.feesCents + t.feesCents);
    d.trades += 1;
    if (t.profitCents > 0) d.wins += 1;
    else d.losses += 1;
    byDay.set(date, d);
  }
  const days = [...byDay.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
  const sum = (k: "profitCents" | "feesCents") => r2(days.reduce((s, d) => s + d[k], 0));
  return {
    trades,
    days,
    totals: {
      profitCents: sum("profitCents"),
      feesCents: sum("feesCents"),
      trades: trades.length,
      wins: trades.filter((t) => t.profitCents > 0).length,
      losses: trades.filter((t) => t.profitCents <= 0).length,
    },
  };
}

/** The last `days` days of closed trades from Kalshi (fills and settlements, every page). */
export async function historyLedger(creds: KalshiCredentials, days: number, tz: string, nowMs = Date.now()): Promise<History> {
  const sinceMs = nowMs - days * 86_400_000;
  // A day earlier, so trades that opened just before the window are whole.
  const from = Math.floor(sinceMs / 1000) - 86_400;
  const { fills, settlements } = await ownRecords(creds, from, 60);
  return historyFrom(fills, settlements, sinceMs, tz);
}
