// The automatic rule check. Replays the last 48 hours of settled 15-minute
// markets for every coin with the live decision code, under the current rules
// and a few one-step alternatives, and (with --apply) changes the live rules
// only when an alternative beats them on BOTH the older and the newer half of
// the period, and by at least 10% overall. One rule changes at most per run;
// every run is logged in src/lib/rules-log.md.
//
//   bun scripts/tune.ts [--hours 48] [--apply] [--report path] [--cache dir]
//                       [--coins ZEC,BTC] [--extra '[{"stopLoss":null}]']
//
// The replay: one decision a minute, at each 1-minute Kalshi candle's close,
// with the coin's Coinbase close at that minute and the volatility from the
// 61 closes before it; buys fill at that minute's ask, sells at its bid, each
// order pays Kalshi's fee (7% x C x P x (1-P), rounded up to the cent), and a
// position still held at the close settles at the market's result. Each coin
// starts with its own $15 and compounds on its own (coins don't share money),
// so one coin's bad day can't hide another's; the score is the sum of the
// coins' final balances.

import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { decide, sigmaFromCloses, type Position } from "../src/lib/apitrade";
import { driftPerSecond } from "../src/lib/quant";
import { COINS, type Coin } from "../src/lib/kalshi";
import { parseRules, type Rules } from "../src/lib/rules";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RULES_PATH = join(ROOT, "src/lib/rules.json");
const LOG_PATH = join(ROOT, "src/lib/rules-log.md");
const KALSHI = "https://api.elections.kalshi.com/trade-api/v2";
const START_CENTS = 1500;

// --- Arguments ---------------------------------------------------------------

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const option = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const HOURS = Number(option("hours") ?? 48);
const APPLY = flag("apply");
const REPORT = option("report");
const CACHE = option("cache") ?? join(tmpdir(), "edart-tune-cache");
const ONLY = option("coins")
  ?.split(",")
  .map((c) => c.trim().toUpperCase());
const EXTRA: Partial<Rules>[] = option("extra")
  ? (JSON.parse(option("extra")!) as Partial<Rules>[])
  : [];

// --- Fetching, politely --------------------------------------------------------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let lastKalshi = 0;
async function getJson<T>(url: string, cacheKey?: string): Promise<T> {
  const file = cacheKey ? join(CACHE, cacheKey.replace(/[^A-Za-z0-9._-]/g, "_") + ".json") : null;
  if (file && existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as T;
  const isKalshi = url.startsWith(KALSHI);
  for (let attempt = 0; attempt < 12; attempt++) {
    if (isKalshi) {
      // Kalshi limits bursts hard: at most about 2.5 requests a second.
      const wait = lastKalshi + 400 - Date.now();
      if (wait > 0) await sleep(wait);
      lastKalshi = Date.now();
    }
    let res: Response;
    try {
      res = await fetch(url, { headers: { Accept: "application/json" } });
    } catch {
      await sleep(1000 * (attempt + 1));
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      await sleep(Math.min(30_000, 1500 * 2 ** attempt));
      continue;
    }
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    const body = (await res.json()) as T;
    if (file) writeFileSync(file, JSON.stringify(body));
    return body;
  }
  throw new Error(`${url}: still refused after retries`);
}

type RawMarket = {
  ticker: string;
  open_time: string;
  close_time: string;
  floor_strike?: number;
  result?: string;
};
type Candle = {
  end_period_ts: number;
  yes_bid?: { close_dollars?: string };
  yes_ask?: { close_dollars?: string };
};
type MarketData = {
  ticker: string;
  open: number;
  close: number;
  target: number;
  result: "yes" | "no";
  candles: Candle[];
};
type CoinData = { coin: Coin; markets: MarketData[]; closes: Map<number, number> };
/** Markets Kalshi kept refusing to send, left out of the replay. */
const skipped: string[] = [];

async function settledMarkets(series: string, from: number, to: number): Promise<RawMarket[]> {
  const out: RawMarket[] = [];
  let cursor = "";
  for (let page = 0; page < 20; page++) {
    const d = await getJson<{ markets?: RawMarket[]; cursor?: string }>(
      `${KALSHI}/markets?series_ticker=${series}&status=settled&limit=200${cursor ? `&cursor=${cursor}` : ""}`,
    );
    const ms = d.markets ?? [];
    out.push(...ms);
    cursor = d.cursor ?? "";
    const oldest = Math.min(...ms.map((m) => Date.parse(m.close_time) / 1000));
    if (!cursor || ms.length === 0 || oldest < from) break;
  }
  return out.filter((m) => {
    const close = Date.parse(m.close_time) / 1000;
    return (
      close > from &&
      close <= to &&
      typeof m.floor_strike === "number" &&
      (m.result === "yes" || m.result === "no")
    );
  });
}

async function coinbaseCloses(
  product: string,
  from: number,
  to: number,
): Promise<Map<number, number>> {
  const closes = new Map<number, number>();
  for (let s = from; s < to; s += 300 * 60) {
    const e = Math.min(s + 300 * 60, to);
    const url = `https://api.exchange.coinbase.com/products/${product}/candles?granularity=60&start=${new Date(s * 1000).toISOString()}&end=${new Date(e * 1000).toISOString()}`;
    // Past windows never change: cache them by product and minute.
    const done = e < Date.now() / 1000 - 600;
    const rows = await getJson<number[][]>(url, done ? `cb-${product}-${s}-${e}` : undefined);
    for (const k of rows) closes.set(k[0]!, k[4]!);
    await sleep(150);
  }
  return closes;
}

/** Batch size for Kalshi's candlestick endpoint: it serves at most 10,000 candles a request. */
const BATCH = 20;

async function load(coin: Coin, from: number, to: number): Promise<CoinData> {
  const raw = (await settledMarkets(coin.series, from, to)).sort(
    (a, b) => Date.parse(a.close_time) - Date.parse(b.close_time),
  );
  const cacheFile = (ticker: string) => join(CACHE, `k-${ticker}.json`);
  const candlesOf = new Map<string, Candle[]>();
  const missing: RawMarket[] = [];
  for (const m of raw) {
    if (existsSync(cacheFile(m.ticker)))
      candlesOf.set(m.ticker, JSON.parse(readFileSync(cacheFile(m.ticker), "utf8")) as Candle[]);
    else missing.push(m);
  }
  // Settled markets never change, so each is fetched once (20 at a time) and cached.
  for (let i = 0; i < missing.length; i += BATCH) {
    const chunk = missing.slice(i, i + BATCH);
    const start = Math.min(...chunk.map((m) => Date.parse(m.open_time) / 1000));
    const end = Math.max(...chunk.map((m) => Date.parse(m.close_time) / 1000));
    try {
      const d = await getJson<{ markets?: { market_ticker: string; candlesticks?: Candle[] }[] }>(
        `${KALSHI}/markets/candlesticks?market_tickers=${chunk.map((m) => m.ticker).join(",")}&start_ts=${start}&end_ts=${end}&period_interval=1`,
      );
      for (const m of d.markets ?? []) {
        candlesOf.set(m.market_ticker, m.candlesticks ?? []);
        writeFileSync(cacheFile(m.market_ticker), JSON.stringify(m.candlesticks ?? []));
      }
    } catch {
      // Kalshi kept refusing: leave these markets out rather than give up.
      skipped.push(...chunk.map((m) => m.ticker));
    }
  }
  const markets: MarketData[] = raw
    .filter((m) => candlesOf.has(m.ticker))
    .map((m) => ({
      ticker: m.ticker,
      open: Date.parse(m.open_time) / 1000,
      close: Date.parse(m.close_time) / 1000,
      target: m.floor_strike!,
      result: m.result as "yes" | "no",
      candles: candlesOf.get(m.ticker)!,
    }));
  const closes = await coinbaseCloses(coin.coinbase, from - 75 * 60, to);
  return { coin, markets, closes };
}

// --- The replay -----------------------------------------------------------------

const fee = (count: number, cents: number) =>
  Math.ceil(7 * count * (cents / 100) * (1 - cents / 100) - 1e-9);
type Trade = {
  coin: string;
  ticker: string;
  at: number;
  close: number;
  pnl: number;
  /** True: bought the side the coin had been moving toward over the last 15 minutes. */
  withTrend: boolean | null;
};

/** Eastern time blocks of the day the report splits results by. */
const BLOCKS = ["night 12am-6am", "morning 6am-12pm", "afternoon 12pm-6pm", "evening 6pm-12am"];
function blockOf(unix: number): string {
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(new Date(unix * 1000)));
  return BLOCKS[Math.floor((hour % 24) / 6)]!;
}
type Result = { finalCents: number; trades: Trade[] };

function replay(data: CoinData, rules: Rules): Result {
  const spotAt = (t: number) => {
    for (let m = Math.floor(t / 60) * 60 - 60; m > t - 600; m -= 60)
      if (data.closes.has(m)) return data.closes.get(m)!;
    return null;
  };
  // The coin's recent direction at t: log change per second over `minutes`.
  const driftAt = (t: number, minutes: number) => {
    const m = Math.floor(t / 60) * 60 - 60;
    return driftPerSecond(spotAt(t), data.closes.get(m - minutes * 60) ?? null, minutes);
  };
  const sigmaAt = (t: number) => {
    const xs: number[] = [];
    for (let m = Math.floor(t / 60) * 60 - 60; xs.length < 61 && m > t - 7200; m -= 60)
      if (data.closes.has(m)) xs.push(data.closes.get(m)!);
    return sigmaFromCloses(xs);
  };
  let balance = START_CENTS;
  const trades: Trade[] = [];
  const limits = { stakeCents: 1000, maxTradesPerDay: 1000, maxSpentCentsPerDay: 1e9 };
  for (const m of data.markets) {
    let held: Position = { side: "none", contracts: 0, entryCents: 0 };
    let cost = 0;
    let boughtAt = 0;
    let withTrend: boolean | null = null;
    for (const c of m.candles) {
      const t = c.end_period_ts;
      const ya = Number(c.yes_ask?.close_dollars) * 100;
      const yb = Number(c.yes_bid?.close_dollars) * 100;
      if (!(ya > 0 && yb > 0 && ya < 100)) continue;
      const spot = spotAt(t);
      if (!spot) continue;
      const market = {
        ticker: m.ticker,
        target: m.target,
        closeTime: "",
        secondsLeft: m.close - t,
        upBid: yb,
        upAsk: ya,
        downBid: 100 - ya,
        downAsk: 100 - yb,
      };
      const d = decide(
        market,
        spot,
        sigmaAt(t),
        held,
        balance,
        { buys: 0, spentCents: 0 },
        limits,
        data.coin.coin,
        rules,
        driftAt(t, rules.trendMinutes),
        { nowMs: t * 1000, dayProfitCents: null },
      );
      const o = d.order;
      if (!o) continue;
      if (o.action === "buy") {
        // Fills at the ask on offer (the order's limit may be a little higher).
        const price = Math.round(o.outcome === "yes" ? ya : 100 - yb);
        cost = o.count * price + fee(o.count, price);
        if (cost > balance) continue;
        balance -= cost;
        boughtAt = t;
        held = { side: o.outcome === "yes" ? "up" : "down", contracts: o.count, entryCents: price };
        const d15 = driftAt(t, 15);
        withTrend = d15 === 0 ? null : (held.side === "up") === d15 > 0;
      } else {
        const price = Math.floor(held.side === "up" ? yb : 100 - ya);
        const got = held.contracts * price - fee(held.contracts, price);
        balance += got;
        trades.push({
          coin: data.coin.coin,
          ticker: m.ticker,
          at: boughtAt,
          close: m.close,
          pnl: got - cost,
          withTrend,
        });
        held = { side: "none", contracts: 0, entryCents: 0 };
      }
    }
    if (held.side !== "none") {
      const won = (held.side === "up") === (m.result === "yes");
      const got = won ? held.contracts * 100 : 0;
      balance += got;
      trades.push({
        coin: data.coin.coin,
        ticker: m.ticker,
        at: boughtAt,
        close: m.close,
        pnl: got - cost,
        withTrend,
      });
    }
  }
  return { finalCents: balance, trades };
}

type Score = {
  name: string;
  rules: Rules;
  finalCents: number;
  trades: number;
  wins: number;
  olderCents: number;
  newerCents: number;
  worstDrawdown: number;
  byCoin: Record<string, number>;
  /** P&L (cents) and trade count by time of day and by trend direction. */
  byBlock: Record<string, { n: number; pnl: number }>;
  byTrend: Record<string, { n: number; pnl: number }>;
};

function score(name: string, rules: Rules, data: CoinData[], mid: number): Score {
  const all: Trade[] = [];
  const byCoin: Record<string, number> = {};
  let finalCents = 0;
  for (const d of data) {
    const r = replay(d, rules);
    finalCents += r.finalCents;
    byCoin[d.coin.coin] = r.finalCents;
    all.push(...r.trades);
  }
  all.sort((a, b) => a.close - b.close);
  let equity = START_CENTS * data.length;
  let peak = equity;
  let worst = 0;
  for (const t of all) {
    equity += t.pnl;
    peak = Math.max(peak, equity);
    worst = Math.max(worst, (peak - equity) / peak);
  }
  const sum = (ts: Trade[]) => ts.reduce((s, t) => s + t.pnl, 0);
  const tally = (key: (t: Trade) => string) => {
    const out: Record<string, { n: number; pnl: number }> = {};
    for (const t of all) {
      const k = key(t);
      out[k] = { n: (out[k]?.n ?? 0) + 1, pnl: (out[k]?.pnl ?? 0) + t.pnl };
    }
    return out;
  };
  return {
    byBlock: tally((t) => blockOf(t.at)),
    byTrend: tally((t) => (t.withTrend === null ? "no clear trend" : t.withTrend ? "with the trend" : "against the trend")),
    name,
    rules,
    finalCents,
    trades: all.length,
    wins: all.filter((t) => t.pnl > 0).length,
    olderCents: sum(all.filter((t) => t.close <= mid)),
    newerCents: sum(all.filter((t) => t.close > mid)),
    worstDrawdown: worst,
    byCoin,
  };
}

// --- Candidates ------------------------------------------------------------------

function describeChange(base: Rules, next: Rules): string {
  const parts: string[] = [];
  for (const k of Object.keys(base) as (keyof Rules)[]) {
    const a = JSON.stringify(base[k]);
    const b = JSON.stringify(next[k]);
    if (a !== b) parts.push(`${k} ${a} → ${b}`);
  }
  return parts.join(", ") || "no change";
}

function candidates(base: Rules): { name: string; rules: Rules }[] {
  const out: { name: string; rules: Rules }[] = [];
  const add = (change: Partial<Rules>) => {
    const r = parseRules({ ...base, ...change });
    const name = describeChange(base, r);
    if (name !== "no change" && !out.some((c) => c.name === name)) out.push({ name, rules: r });
  };
  add({ minEntryCents: base.minEntryCents - 5 });
  add({ minEntryCents: base.minEntryCents + 5 });
  add({ minReturn: Math.round((base.minReturn - 0.05) * 100) / 100 });
  add({ minReturn: Math.round((base.minReturn + 0.05) * 100) / 100 });
  add({ kellyFraction: 0.5 });
  add({ kellyFraction: 1 });
  add({ stopLoss: null });
  add({ stopLoss: { belowFractionOfEntry: 0.5, minSecondsLeft: 120 } });
  add({ stopLoss: { belowFractionOfEntry: 0.5, minSecondsLeft: 240 } });
  add({ exitMarketWeight: Math.max(0, Math.round((base.exitMarketWeight - 0.25) * 100) / 100) });
  add({ exitMarketWeight: Math.min(1, Math.round((base.exitMarketWeight + 0.25) * 100) / 100) });
  add({ exitMarketWeight: 0.5 });
  add({ onlyWithTrend: true });
  add({ noBuyHoursET: [6, 12] });
  add({ onlyWithTrend: true, noBuyHoursET: [6, 12] });
  add({ onlyWithTrend: true, noBuyHoursET: [6, 12], maxBetCents: 200 });
  add({ trendWeight: 0.5, trendMinutes: 15 });
  add({ trendWeight: 1, trendMinutes: 15 });
  add({ trendWeight: 2, trendMinutes: 15 });
  add({ trendWeight: 1, trendMinutes: 5 });
  add({ trendWeight: 1, trendMinutes: 30 });
  add({ maxBetFraction: 0.15 });
  add({ maxBetFraction: 0.25 });
  add({ maxBetFraction: 0.35 });
  add({ safetyPoints: base.safetyPoints - 2 });
  add({ safetyPoints: base.safetyPoints + 2 });
  for (const e of EXTRA) add(e);
  return out;
}

// --- Run -------------------------------------------------------------------------

const dollars = (c: number) => `${c < 0 ? "-" : ""}$${(Math.abs(c) / 100).toFixed(2)}`;

async function main() {
  mkdirSync(CACHE, { recursive: true });
  const to = Math.floor(Date.now() / 1000);
  const from = to - HOURS * 3600;
  const mid = from + (HOURS * 3600) / 2;
  const base = parseRules(JSON.parse(readFileSync(RULES_PATH, "utf8")));
  const coins = COINS.filter((c) => !ONLY || ONLY.includes(c.coin));
  const data: CoinData[] = [];
  for (const coin of coins) {
    const started = Date.now();
    data.push(await load(coin, from, to));
    console.error(
      `${coin.coin}: ${data.at(-1)!.markets.length} markets loaded in ${Math.round((Date.now() - started) / 1000)}s`,
    );
  }

  const current = score("current rules", base, data, mid);
  const others = candidates(base).map((c) => score(c.name, c.rules, data, mid));
  const minGain = 1.1;
  const winners = others
    .filter(
      (s) =>
        s.olderCents > current.olderCents &&
        s.newerCents > current.newerCents &&
        s.finalCents >= current.finalCents * minGain,
    )
    .sort((a, b) => b.finalCents - a.finalCents);
  const pick = winners[0] ?? null;

  const start = START_CENTS * data.length;
  const row = (s: Score) =>
    `| ${s.name} | ${s.trades} | ${s.wins} | ${dollars(s.olderCents)} | ${dollars(s.newerCents)} | ${dollars(s.finalCents)} | ${Math.round(s.worstDrawdown * 100)}% |`;
  const report = [
    `# Rule check, ${new Date(to * 1000).toISOString().slice(0, 16)}Z`,
    "",
    `Replay of the last ${HOURS} hours (${data.map((d) => `${d.coin.coin} ${d.markets.length}`).join(", ")} markets), each coin starting with ${dollars(START_CENTS)} (${dollars(start)} in all).`,
    ...(skipped.length ? [`Left out (Kalshi kept refusing): ${skipped.length} markets.`] : []),
    `Older half ends ${new Date(mid * 1000).toISOString().slice(0, 16)}Z. A change needs to beat the current rules in both halves and by 10% overall.`,
    "",
    "| Rules | Trades | Won | Older half | Newer half | Final (all coins) | Worst drop |",
    "|---|---|---|---|---|---|---|",
    row(current),
    ...others.map(row),
    "",
    `Current rules by coin: ${Object.entries(current.byCoin)
      .map(([c, v]) => `${c} ${dollars(v)}`)
      .join(", ")}`,
    "",
    `Current rules by time of day (Eastern): ${BLOCKS.map((b) => `${b}: ${current.byBlock[b]?.n ?? 0} trades, ${dollars(current.byBlock[b]?.pnl ?? 0)}`).join("; ")}`,
    `Current rules by direction: ${Object.entries(current.byTrend)
      .map(([k, v]) => `${k}: ${v.n} trades, ${dollars(v.pnl)}`)
      .join("; ")}`,
    ...others
      .filter((o) => o.rules.trendWeight > 0)
      .map((o) => `${o.name} by time of day: ${BLOCKS.map((b) => `${b.split(" ")[0]} ${dollars(o.byBlock[b]?.pnl ?? 0)}`).join(", ")}`),
    "",
    pick
      ? `**Change: ${pick.name}.** ${dollars(pick.finalCents)} against ${dollars(current.finalCents)}; older half ${dollars(pick.olderCents)} vs ${dollars(current.olderCents)}, newer half ${dollars(pick.newerCents)} vs ${dollars(current.newerCents)}.`
      : "**Rules kept**: no alternative beat them in both halves by 10%.",
  ].join("\n");
  console.log(report);
  if (REPORT) writeFileSync(REPORT, report + "\n");

  if (APPLY) {
    const stamp = new Date(to * 1000).toISOString().slice(0, 16).replace("T", " ");
    if (pick) {
      writeFileSync(RULES_PATH, JSON.stringify(pick.rules, null, 2) + "\n");
      appendFileSync(
        LOG_PATH,
        `- ${stamp} UTC: **changed** ${pick.name}. Last ${HOURS} h replay: ${dollars(pick.finalCents)} vs ${dollars(current.finalCents)} (older half ${dollars(pick.olderCents)} vs ${dollars(current.olderCents)}, newer half ${dollars(pick.newerCents)} vs ${dollars(current.newerCents)}), ${pick.trades} trades.\n`,
      );
      console.log("RESULT: CHANGED");
    } else {
      appendFileSync(
        LOG_PATH,
        `- ${stamp} UTC: kept. Last ${HOURS} h replay with the current rules: ${dollars(current.finalCents)} from ${dollars(start)}, ${current.trades} trades, ${current.wins} won.\n`,
      );
      console.log("RESULT: KEPT");
    }
  }
}

await main();
