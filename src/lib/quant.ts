// Pricing for Kalshi's "ZEC 15 min" up/down markets: what a side is worth,
// what it costs to trade, and from that the prices worth buying and selling
// at. Pure functions; every input comes from the agent's screen readings.

/** What the agent read off the screen this step. -1 means not visible. */
import { minutesText, RULES, type Rules } from "./rules";

export type Readings = {
  zec_price: number;
  target: number;
  seconds_left: number;
  up_cents: number;
  down_cents: number;
  held_side: "up" | "down" | "none";
  entry_cents: number;
  /** Cash balance in dollars when it is on screen, else -1. */
  balance_dollars?: number;
};

/**
 * The model's readings, checked: numbers that aren't finite become -1 and
 * an unknown side becomes "none". Null when there is nothing to read.
 */
export function readingsFrom(value: unknown): Readings | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const n = (key: string) => {
    const x = typeof v[key] === "string" ? Number(v[key]) : v[key];
    return typeof x === "number" && Number.isFinite(x) ? x : -1;
  };
  const side = v["held_side"];
  return {
    zec_price: n("zec_price"),
    target: n("target"),
    seconds_left: n("seconds_left"),
    up_cents: n("up_cents"),
    down_cents: n("down_cents"),
    held_side: side === "up" || side === "down" ? side : "none",
    entry_cents: n("entry_cents"),
    balance_dollars: n("balance_dollars"),
  };
}

/** One earlier reading, recovered from the run's history. */
export type Sample = { price: number; target: number; secondsLeft: number };

/** No buying with less time left than this: too little time to get out (5 minutes). */
export const MIN_ENTRY_SECONDS = 300;
/** Sell whatever is held with this little time left. */
export const EXIT_BY_SECONDS = 60;
/** Edge kept back for model error, in price points, after fees. */
export const SAFETY_POINTS = 3;
/** Earlier samples count as much as this many pseudo-samples at the market's own volatility. */
const PRIOR_WEIGHT = 6;
/** Older samples fade with this half-life, in seconds of market time. */
const HALF_LIFE_S = 180;
const MIN_PAIRS = 3;
/** How much volatility measured from an hour of one-minute exchange prices weighs against the market's own view. */
const MEASURED_WEIGHT = 30;
/**
 * Prices read off the screen move in steps and lag, so volatility measured
 * from them runs low and makes fair values overconfident. It is never
 * allowed below this share of the volatility the market's own price implies.
 */
const SIGMA_FLOOR = 0.75;
/**
 * Buys only between these prices. Below 10c a side is a long shot: the
 * model is least reliable in the tails and the position barely moves, so
 * there is nothing to sell into. Above 75c the upside is too small.
 */
export const MIN_ENTRY_CENTS = 10;
export const MAX_ENTRY_CENTS = 75;
/** A side the model values at more than this many times the market's price is not trusted. */
export const MAX_RATIO = 2;
/** A fair value further than this from the market's (points) is not trusted: no buy. */
export const MAX_DISAGREEMENT = 25;

/** Standard normal CDF (Abramowitz-Stegun 7.1.26, error < 1.5e-7). */
export function phi(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Inverse standard normal CDF (Acklam, relative error < 1.2e-9). */
export function phiInv(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (p > 1 - lo) return -phiInv(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
}

/** Probability that ZEC ends above the target, with volatility `sigma` per √second. */
export function fairUp(price: number, target: number, secondsLeft: number, sigma: number, drift = 0): number {
  const t = Math.max(secondsLeft, 1);
  const spread = sigma * Math.sqrt(t);
  // `drift`: expected log move per second (the coin's recent direction,
  // weighted by the rules); 0 = no view on direction.
  const move = Math.log(price / target) + (Number.isFinite(drift) ? drift : 0) * t;
  if (!(spread > 0)) return move > 0 ? 1 : move < 0 ? 0 : 0.5;
  return phi(move / spread);
}

/**
 * The coin's recent direction: log change per second from `then` (the price
 * `minutes` ago) to `now`; 0 when it can't be told.
 */
export function driftPerSecond(now: number | null, then: number | null, minutes: number): number {
  if (!(now !== null && then !== null && now > 0 && then > 0 && minutes > 0)) return 0;
  return Math.log(now / then) / (minutes * 60);
}

/**
 * Kalshi's trading fee for one order, in price points per contract:
 * 7% x C x P x (1 - P) dollars, rounded up to the cent, spread over the
 * C contracts that `stakeDollars` buys at `cents`.
 */
export function feePoints(cents: number, stakeDollars: number): number {
  const p = Math.min(Math.max(cents, 1), 99) / 100;
  const contracts = stakeDollars / p;
  const feeCents = Math.ceil(7 * contracts * p * (1 - p) - 1e-9);
  return feeCents / contracts;
}

/** Volatility the market's own Up price implies, per √second; null when it can't be told. */
export function impliedSigma(price: number, target: number, secondsLeft: number, upMid: number): number | null {
  const p = upMid / 100;
  if (!(p > 0.02 && p < 0.98) || secondsLeft <= 0) return null;
  const z = phiInv(p);
  const move = Math.log(price / target);
  if (Math.abs(z) < 0.05 || Math.abs(move) < 1e-7 || Math.sign(z) !== Math.sign(move)) return null;
  return move / z / Math.sqrt(secondsLeft);
}

/** Realized volatility per √second from samples of the current market, recency-weighted. */
export function realizedSigma(samples: Sample[]): { sigma: number; pairs: number; span: number } | null {
  const s = [...samples].sort((x, y) => y.secondsLeft - x.secondsLeft);
  const now = s.length ? s[s.length - 1]!.secondsLeft : 0;
  let num = 0;
  let den = 0;
  let pairs = 0;
  for (let i = 1; i < s.length; i++) {
    const dt = s[i - 1]!.secondsLeft - s[i]!.secondsLeft;
    if (dt <= 0 || dt > 120) continue;
    const r = Math.log(s[i]!.price / s[i - 1]!.price);
    const w = Math.pow(0.5, (s[i]!.secondsLeft - now) / HALF_LIFE_S);
    num += w * r * r;
    den += w * dt;
    pairs++;
  }
  if (pairs < MIN_PAIRS || den <= 0) return null;
  return { sigma: Math.sqrt(num / den), pairs, span: s[0]!.secondsLeft - now };
}

/** How many usable pairs of samples there are, for the "collecting" count. */
export function samplePairs(samples: Sample[]): number {
  const s = [...samples].sort((x, y) => y.secondsLeft - x.secondsLeft);
  let pairs = 0;
  for (let i = 1; i < s.length; i++) {
    const dt = s[i - 1]!.secondsLeft - s[i]!.secondsLeft;
    if (dt > 0 && dt <= 120) pairs++;
  }
  return pairs;
}

/** Shortest and longest pause between looks. */
export const LOOK_MS: [number, number] = [500, 10_000];
/**
 * With nothing held and too little time left to buy, nothing can happen
 * until the next market: wait as long as one step may (the app allows 30 s)
 * instead of spending a model call every few seconds.
 */
export const IDLE_MAX_MS = 30_000;
export function idleMs(secondsLeft: number): number {
  return Math.round(Math.min(Math.max((secondsLeft + 3) * 1000, LOOK_MS[0]), IDLE_MAX_MS));
}
/** The pause while there aren't enough samples yet: fill them fast. */
const COLLECT_MS = 1000;

/**
 * How long until the verdict could change: the time for a typical
 * (one standard deviation) price move to shift the fair value by `gap`
 * probability points. Fair value moves phi(z)/sqrt(t) per sqrt-second of
 * price noise, so that time is (gap * sqrt(t) / phi(z))^2 seconds.
 */
export function lookAfterMs(gap: number, z: number, secondsLeft: number): number {
  if (!(gap > 0)) return LOOK_MS[0];
  const density = Math.exp(-(z * z) / 2) / Math.sqrt(2 * Math.PI);
  const seconds = Math.pow((gap * Math.sqrt(Math.max(secondsLeft, 1))) / Math.max(density, 1e-6), 2);
  return Math.round(Math.min(Math.max(seconds * 1000, LOOK_MS[0]), LOOK_MS[1]));
}

export type Quant = {
  sigma: number | null;
  source: "measured" | "market" | "blend" | "none";
  fairUp: number | null;
  /** Highest ask worth paying for each side now; null when there is no buy. */
  buyUpMax: number | null;
  buyDownMax: number | null;
  /** For a held side: sell once its bid reaches this. */
  sellAt: number | null;
  bidHeld: number | null;
  verdict: string;
  /** When to look again, in milliseconds. */
  lookMs: number;
};

const r1 = (x: number) => Math.round(x * 10) / 10;

/**
 * Least expected return worth a buy: the expected gain after fees, if the
 * price moves to its fair value, as a share of what is paid. A side that
 * costs 90c can make at most 11%, so it never qualifies, however sure.
 */
export const MIN_RETURN = 0.15;

/** Expected return after fees, as a share of the price paid, buying at `ask`. */
export function expectedReturn(fairCents: number, ask: number, stake: number): number {
  return (fairCents - ask - 2 * feePoints(ask, stake)) / ask;
}

/**
 * Highest whole-cent ask worth paying, within 5..90: fair after fees both
 * ways, with the safety margin, and an expected return of at least
 * MIN_RETURN.
 */
export function maxBuy(fairCents: number, stake: number, rules: Rules): number | null {
  for (let a = rules.maxEntryCents; a >= rules.minEntryCents; a--) {
    if (a <= fairCents - 2 * feePoints(a, stake) - rules.safetyPoints && expectedReturn(fairCents, a, stake) >= rules.minReturn) {
      return a;
    }
  }
  return null;
}

/** Lowest whole-cent bid b with b - fee(b) >= fair: selling now is worth at least holding. */
function minSell(fairCents: number, stake: number): number {
  for (let b = 1; b <= 99; b++) {
    if (b - feePoints(b, stake) >= fairCents) return b;
  }
  return 99;
}

/** Whether a side may be bought at `ask`: inside the price range, and not valued at many times the market's price. */
function sideTrusted(ask: number, sideMid: number, fairCents: number, rules: Rules): boolean {
  return ask >= rules.minEntryCents && ask <= rules.maxEntryCents && fairCents <= MAX_RATIO * Math.max(sideMid, 0.5);
}

/** Everything the agent needs to act on this market now. */
export function analyse(now: Readings, history: Sample[], stake: number, measuredSigma?: number, rules: Rules = RULES, recentDrift = 0): Quant {
  const idleText = `NO BUY: under ${minutesText(rules.minEntrySeconds)} left; idle until the next market`;
  const none = (verdict: string): Quant => ({
    sigma: null, source: "none", fairUp: null, buyUpMax: null, buyDownMax: null, sellAt: null, bidHeld: null, verdict,
    lookMs: COLLECT_MS,
  });
  const { zec_price: price, target, seconds_left: t, up_cents: up, down_cents: down } = now;
  if (!(price > 0 && target > 0 && t >= 0 && up > 0 && down > 0)) return none("market numbers not readable");

  const same = history.filter((h) => Math.abs(h.target - target) < 1e-9);
  // Volatility measured from real exchange prices (API trading) beats one
  // measured from prices read off the screen.
  const realized =
    measuredSigma !== undefined && measuredSigma > 0
      ? { sigma: measuredSigma, pairs: MEASURED_WEIGHT, span: 0 }
      : realizedSigma([...same, { price, target, secondsLeft: t }]);
  const upMid = (up + (100 - down)) / 2;
  const implied = impliedSigma(price, target, t, upMid);
  let sigma: number | null = null;
  let source: Quant["source"] = "none";
  if (realized && implied) {
    const n = realized.pairs;
    sigma = Math.sqrt((n * realized.sigma ** 2 + PRIOR_WEIGHT * implied ** 2) / (n + PRIOR_WEIGHT));
    source = "blend";
  } else if (realized) {
    sigma = realized.sigma;
    source = "measured";
  } else if (implied) {
    sigma = implied;
    source = "market";
  }
  if (sigma !== null && implied !== null) sigma = Math.max(sigma, SIGMA_FLOOR * implied);

  const held = now.held_side;
  const bidUp = 100 - down;
  const bidDown = 100 - up;
  const bidHeld = held === "up" ? bidUp : held === "down" ? bidDown : null;

  if (sigma === null || source === "market") {
    // Only the market's own view: no independent edge to trade on yet.
    const have = Math.min(samplePairs([...same, { price, target, secondsLeft: t }]), MIN_PAIRS);
    const q = none(`collecting price samples (${have}/${MIN_PAIRS})`);
    if (held !== "none" && t <= EXIT_BY_SECONDS) q.verdict = "SELL NOW: under a minute left";
    if (held === "none" && t < rules.minEntrySeconds) {
      q.verdict = idleText;
      q.lookMs = idleMs(t);
    }
    return { ...q, sigma, source, bidHeld };
  }

  const f = fairUp(price, target, t, sigma, rules.trendWeight * recentDrift);
  const fairUpC = 100 * f;
  const fairDownC = 100 - fairUpC;
  const canEnter = t >= rules.minEntrySeconds;
  const trusted = Math.abs(fairUpC - upMid) <= MAX_DISAGREEMENT;
  const buyUpMax = canEnter && trusted ? maxBuy(fairUpC, stake, rules) : null;
  const buyDownMax = canEnter && trusted ? maxBuy(fairDownC, stake, rules) : null;

  let sellAt: number | null = null;
  let verdict: string;
  if (held !== "none") {
    // What holding is worth: the model's value, leaning on the market's own
    // mid price by exitMarketWeight (rules.ts explains why).
    const modelHeld = held === "up" ? fairUpC : fairDownC;
    const marketHeld = held === "up" ? upMid : 100 - upMid;
    const w = rules.exitMarketWeight;
    const fairHeld = (1 - w) * modelHeld + w * marketHeld;
    sellAt = minSell(fairHeld, stake);
    const pl = now.entry_cents > 0 && bidHeld !== null ? bidHeld - feePoints(bidHeld, stake) - now.entry_cents : null;
    const plText = pl === null ? "" : ` (${pl >= 0 ? "+" : ""}${r1(pl)}¢ per contract after fees)`;
    if (t <= EXIT_BY_SECONDS) verdict = `SELL NOW: under a minute left${plText}`;
    else if (bidHeld !== null && bidHeld >= sellAt) verdict = `SELL NOW: bid ${bidHeld}¢ ≥ ${sellAt}¢, the edge is used up${plText}`;
    else verdict = `HOLD: sell when the ${held === "up" ? "Up" : "Down"} bid reaches ${sellAt}¢ (now ${bidHeld}¢)${plText}`;
  } else if (!canEnter) {
    verdict = idleText;
  } else if (Math.abs(fairUpC - upMid) > MAX_DISAGREEMENT) {
    verdict = `NO BUY: model says Up ${r1(fairUpC)}%, market ${r1(upMid)}%; too far apart to trust`;
  } else if ((now.balance_dollars ?? -1) >= 0 && now.balance_dollars! < stake) {
    verdict = `NO BUY: balance $${now.balance_dollars!.toFixed(2)} is below the $${stake.toFixed(2)} buy`;
  } else if (buyUpMax !== null && up <= buyUpMax && sideTrusted(up, upMid, fairUpC, rules)) {
    verdict = `BUY UP: ask ${up}¢ ≤ ${buyUpMax}¢ (fair ${r1(fairUpC)}%)`;
  } else if (buyDownMax !== null && down <= buyDownMax && sideTrusted(down, 100 - upMid, fairDownC, rules)) {
    verdict = `BUY DOWN: ask ${down}¢ ≤ ${buyDownMax}¢ (fair ${r1(fairDownC)}%)`;
  } else if (up < rules.minEntryCents || down < rules.minEntryCents) {
    verdict = `NO BUY: the cheap side is a long shot (under ${rules.minEntryCents}¢) and the other costs too much`;
  } else {
    verdict = `NO BUY: no side is cheap enough for a ${Math.round(rules.minReturn * 100)}% expected return after fees`;
  }
  // Look again when the verdict could have changed: the gap, in
  // probability points, between where prices are and the nearest limit.
  const z = Math.log(price / target) / (sigma * Math.sqrt(Math.max(t, 1)));
  let gap = 0;
  if (verdict.startsWith("SELL NOW") || verdict.startsWith("BUY")) gap = 0;
  else if (held !== "none" && sellAt !== null && bidHeld !== null) gap = (sellAt - bidHeld) / 100;
  else if (canEnter) {
    const gaps = [buyUpMax !== null ? up - buyUpMax : 100, buyDownMax !== null ? down - buyDownMax : 100];
    gap = Math.min(...gaps) / 100;
  } else gap = 1;
  let lookMs = lookAfterMs(gap, z, t);
  // Never sleep past the moment a time rule starts to apply.
  const untilRule = held !== "none" ? t - EXIT_BY_SECONDS : t - rules.minEntrySeconds;
  if (untilRule > 0) lookMs = Math.min(lookMs, Math.max(untilRule * 1000, LOOK_MS[0]));
  // Nothing held and no time to buy: idle until the next market.
  if (held === "none" && !canEnter) lookMs = idleMs(t);
  return { sigma, source, fairUp: f, buyUpMax, buyDownMax, sellAt, bidHeld, verdict, lookMs };
}

const pct = (x: number) => `${x >= 0 ? "+" : ""}${Math.round(100 * x)}%`;

/** What the user should do now, for signal mode; null when there is nothing to do. */
export function signalFor(now: Readings, q: Quant, stake: number): string | null {
  const amount = `$${stake.toFixed(2)}`;
  if (q.verdict.startsWith("BUY UP") && q.buyUpMax !== null) {
    return `🟡 TRADE: BUY 🟢 UP ${amount} now. Pay at most ${q.buyUpMax}¢ (now ${now.up_cents}¢, fair ${q.fairUp !== null ? (100 * q.fairUp).toFixed(1) : "?"}%, expected ${q.fairUp !== null ? pct(expectedReturn(100 * q.fairUp, now.up_cents, stake)) : "?"} after fees).`;
  }
  if (q.verdict.startsWith("BUY DOWN") && q.buyDownMax !== null) {
    return `🟡 TRADE: BUY 🔴 DOWN ${amount} now. Pay at most ${q.buyDownMax}¢ (now ${now.down_cents}¢, fair ${q.fairUp !== null ? (100 - 100 * q.fairUp).toFixed(1) : "?"}%, expected ${q.fairUp !== null ? pct(expectedReturn(100 - 100 * q.fairUp, now.down_cents, stake)) : "?"} after fees).`;
  }
  if (q.verdict.startsWith("SELL NOW") && now.held_side !== "none") {
    const side = now.held_side === "up" ? "🟢 UP" : "🔴 DOWN";
    const why = q.verdict.includes("under a minute") ? "under a minute left" : "the price has reached fair value";
    return `🟡 TRADE: SELL your whole ${side} position now (${why}${q.bidHeld !== null ? `, sell price about ${q.bidHeld}¢` : ""}).`;
  }
  return null;
}

/**
 * The balance and the run's result so far: "bal $15.35", "start $15.23",
 * "run +$0.12". The result is the change in the real Kalshi balance, so it
 * includes fees and every trade the user made.
 */
function balanceParts(now: Readings, startBalance: number | null): string[] {
  const bal = now.balance_dollars ?? -1;
  if (!(bal >= 0)) return [];
  const parts = [`bal $${bal.toFixed(2)}`];
  const start = startBalance ?? bal;
  parts.push(`start $${start.toFixed(2)}`);
  const run = bal - start;
  parts.push(`run ${run >= 0 ? "+" : "-"}$${Math.abs(run).toFixed(2)}`);
  return parts;
}

/** The line added under each step: readable in the chat, and parsed back from history. */
export function quantLine(now: Readings, q: Quant, startBalance: number | null = null, coin = "ZEC"): string {
  const money = balanceParts(now, startBalance);
  if (!(now.zec_price > 0 && now.target > 0 && now.seconds_left >= 0)) {
    return [`📊 ${q.verdict}`, ...money].join(" · ");
  }
  const parts = [
    `📊 ${coin} ${now.zec_price} / target ${now.target} · ${Math.round(now.seconds_left)}s`,
    `Up ${now.up_cents}¢ Down ${now.down_cents}¢`,
  ];
  if (q.fairUp !== null) parts.push(`fair Up ${r1(100 * q.fairUp)}%`);
  if (q.buyUpMax !== null) parts.push(`buy Up ≤ ${q.buyUpMax}¢`);
  if (q.buyDownMax !== null) parts.push(`buy Down ≤ ${q.buyDownMax}¢`);
  if (now.held_side !== "none") parts.push(`holding ${now.held_side === "up" ? "Up" : "Down"} @${now.entry_cents}¢`);
  parts.push(...money);
  parts.push(`→ ${q.verdict}`);
  parts.push(`next look ${(q.lookMs / 1000).toFixed(1)}s`);
  return parts.join(" · ");
}

const LINE = /📊 ZEC ([\d.]+) \/ target ([\d.]+) · (\d+)s/;
const HOLD = /holding (Up|Down) @(-?[\d.]+)¢/;
const BALANCE = /bal \$([\d.]+)/;
const START = /start \$([\d.]+)/;

/** Earlier samples and the last known position, read back from the history. */
export function fromHistory(history: { role: string; content: string }[]): {
  samples: Sample[];
  lastHeld: { side: "up" | "down"; entry: number } | null;
  lastLine: string | null;
  lastBalance: number | null;
  startBalance: number | null;
} {
  const samples: Sample[] = [];
  let lastBalance: number | null = null;
  let startBalance: number | null = null;
  let lastHeld: { side: "up" | "down"; entry: number } | null = null;
  let lastLine: string | null = null;
  for (const m of history) {
    if (m.role !== "assistant") continue;
    const line = m.content.split("\n").find((l) => l.startsWith("📊"));
    if (!line) continue;
    lastLine = line;
    const x = LINE.exec(line);
    if (x) samples.push({ price: Number(x[1]), target: Number(x[2]), secondsLeft: Number(x[3]) });
    const h = HOLD.exec(line);
    lastHeld = h ? { side: h[1] === "Up" ? "up" : "down", entry: Number(h[2]) } : null;
    const b = BALANCE.exec(line);
    if (b) lastBalance = Number(b[1]);
    const st = START.exec(line);
    if (st && startBalance === null) startBalance = Number(st[1]);
  }
  return { samples, lastHeld, lastLine, lastBalance, startBalance };
}

/** The stake per buy, from the app's hard limits ("Every buy exactly $0.10"). */
export function stakeFrom(instructions: string | undefined): number {
  const m = /Every buy exactly \$([\d.]+)/.exec(instructions ?? "");
  const v = m ? Number(m[1]) : NaN;
  return v > 0 ? v : 0.1;
}
