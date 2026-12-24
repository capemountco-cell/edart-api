// The trading rules the live decisions use, in one place. The values live in
// rules.json so the automatic rule check (scripts/tune.ts) can change one of
// them after a replay of recent markets shows the change does better; every
// change is written to rules-log.md. Anything missing or out of range falls
// back to the default, so a bad file can never make the bot trade wildly.

import live from "./rules.json";

export type StopLoss = {
  /** Sell a held side once its bid is below this share of the price paid (0..1). */
  belowFractionOfEntry: number;
  /** ...while at least this many seconds are left (later, the last-minute exit decides). */
  minSecondsLeft: number;
};

export type Rules = {
  /** No buying a side cheaper than this (cents): long shots below it are left alone. */
  minEntryCents: number;
  /** No buying a side dearer than this (cents): the upside is too small. */
  maxEntryCents: number;
  /** Least expected return after fees for a buy, as a share of the price (0.15 = 15%). */
  minReturn: number;
  /** Edge kept back for model error, in price points, after fees. */
  safetyPoints: number;
  /** No new buys with less time left than this (seconds). */
  minEntrySeconds: number;
  /** Share of the Kelly bet used (1 = full Kelly). */
  kellyFraction: number;
  /** Most per buy (cents), under the backend's hard cap. */
  maxBetCents: number;
  /** Most per buy as a share of the balance (0.25 = a quarter), so the ceiling grows with the money. */
  maxBetFraction: number;
  /** Cut a losing position early; null = off (hold to fair value or the last minute). */
  stopLoss: StopLoss | null;
  /**
   * How much a held position's worth leans on the market's own price
   * instead of the model alone (0 = model only, 1 = market only). When the
   * market keeps pricing a held side lower than the model does, the market
   * is often right; leaning on it lowers the sell price, so a trade that is
   * going wrong is sold sooner, by how far the two disagree, not by a fixed
   * stop.
   */
  exitMarketWeight: number;
  /**
   * How much the coin's recent direction counts (0 = ignored). The fair
   * value assumes the coin keeps drifting at this share of its pace over the
   * last trendMinutes: in a steady climb DOWN is worth less than its distance
   * from the finish line alone says, so "cheap" DOWN stops looking cheap.
   */
  trendWeight: number;
  /** The minutes the coin's recent direction is measured over. */
  trendMinutes: number;
  /** Only buy the side the coin has been moving toward (over trendMinutes). */
  onlyWithTrend: boolean;
  /** No new buys from this Eastern hour up to (not including) that one, e.g. [6, 12]; null = any time. */
  noBuyHoursET: [number, number] | null;
  /** No new buys once the day's closed trades are down this much (cents, Kalshi's numbers); null = no limit. */
  dailyLossLimitCents: number | null;
  /** When set, the daily loss limit is this share of the balance (0.35 = 35%), so it grows with the money. */
  dailyLossFraction: number | null;
  /** The daily loss limit is off until this time (ISO), then back on by itself. */
  dailyLossOffUntil?: string;
  /** The hourly favourite trial (hourly.ts hourlyFavStep): NO at 90-95% ~15 min before a Bitcoin hourly close. */
  hourlyFav?: HourlyFav;
  /** Near-close favourite trial on 15-minute series (hourly.ts closeFavStep; WTI oil, Nov 30). */
  closeFav?: CloseFav;
  /** More 1-cent near-close tests side by side, each with its own series/band/timing (Nov 30: last minute, 95-98%, the main bot's coins). */
  closeFavExtra?: CloseFav[];
  /** The 1-cent model-edge (confidence) test on hourly ladders (hourly.ts modelEdgeStep; Dec 2 9:50 AM PT). */
  modelEdge?: ModelEdge;
  /**
   * Manual mode: Monemetrics buys nothing on its own; the user trades by hand
   * and it only sells a held position once its bid is up takeProfit over the
   * price paid (a standing sell waits there too). No early sells, no loss
   * cutting: a position that never gets there is held to the end.
   */
  manualMode: boolean;
  /** Manual mode's (and the bounce test's) profit target: 0.5 = sell once the bid is 50% over the price paid. */
  takeProfit: number;
  /**
   * The bounce test (the user asked to learn by trading): instead of the
   * model, buy betCents of a side whose ask is fromCents..toCents with at
   * least minSecondsLeft left, once per market, and sell it only at
   * takeProfit (a standing sell rests there), else hold to the end. The
   * daily loss limit still applies. null = off.
   */
  bounce: Bounce | null;
  /**
   * Judging each held trade live (manual mode and the bounce test): once its
   * bid has been at least armPct over the price paid, sell as soon as the bid
   * falls giveCents back from the best bid since the buy (while still over
   * the price paid), and sell any trade in profit in its last minute.
   * null = off.
   */
  /** floorPct: once armed (bid reached armPct over the price paid), sell at once if the bid falls back to floorPct over it (about break-even), even after the fee. */
  lockGain: { armPct: number; giveCents: number; floorPct?: number } | null;
  /** Near the close, a side priced holdToSettle.bidCents+ with holdToSettle.secondsLeft or less to go is held for the $1 payout. */
  holdToSettle?: { bidCents: number; secondsLeft: number } | null;
  /**
   * Swift trading (manual mode and the bounce test): sell a held trade at
   * its bid once it has been held this many seconds, whatever its price,
   * instead of holding to the end. null = off.
   */
  maxHoldSeconds: number | null;
  /** In a market's last takeProfitLastSeconds, a held trade in profit (after the sell fee) is sold at once. null = off. */
  takeProfitLastSeconds?: number | null;
  /** Manual mode and the bounce test: sell a held trade at once when its bid falls this share under the price paid (0.5 = half); null = off. */
  cutLossPct: number | null;
  /** Only the server timer (EDART_RUNNER_TOKEN) places and cancels orders; the Mac app's checks are view-only. */
  timerOnly: boolean;
  /** Dec 6 2:10 PM PT (the owner: "Research should be paper trading only"): every buy except the money-maker's (tag "hfav")
   * is logged as a paper trade and never sent to Kalshi. Sells (exits of anything already held) still go out. */
  paperResearch?: boolean;
  /** Dec 16 7:55 PM PT (the owner: "try 15 min bets now just like you said at $0.25"): a one-hour live test that lets the
   * 15-minute bot's buys on these coins reach Kalshi despite paperResearch, each capped at maxBetCents, until `until`. */
  liveResearch?: { coins: string[]; until: string; maxBetCents: number; maker?: boolean };
  /**
   * Busy hours (US stock market hours, when crypto swings hardest): between
   * fromMinutePT and toMinutePT (minutes after midnight, Pacific time), on
   * weekdays only if weekdaysOnly, bounce bets are scaled by betScale and
   * the loss cut is cutLossPct when set. null = off.
   */
  busyHours: { fromMinutePT: number; toMinutePT: number; weekdaysOnly: boolean; betScale: number; cutLossPct?: number } | null;
  /** Night hours (Pacific, every day): a different loss cut between fromMinutePT and toMinutePT. */
  nightHours?: { fromMinutePT: number; toMinutePT: number; cutLossPct?: number; betScale?: number } | null;
  /** Bigger high-confidence bets in these hours (the user, Nov 30 9:40 PM: 3-9 AM "is where we should bet above level 9 say level 12"). */
  boostHours?: { fromMinutePT: number; toMinutePT: number; highScale: number; climb?: { base: number; step: number; max: number }; climbFraction?: number | null } | null;
  /**
   * Loss cut with a grace period: at -cutLossPct wait graceSeconds for a bounce back; sell at once at -hardPct.
   * resetPct: the bounce must get the bid back above -resetPct to start the wait over (default: back above the cut),
   * so 1-2c flickers around the cut don't keep restarting the timer.
   */
  cutGrace?: { graceSeconds: number; hardPct: number; resetPct?: number } | null;
  /**
   * Overall safety stop: no new buys once the bot's own trading profit over
   * the last `days` days has fallen `fraction` of the account (0.4 = 40%)
   * below its best point in that time. Measured on trades, so deposits and
   * withdrawals don't trip it. since: count only trades closed from then on.
   * null = off.
   */
  drawdownStop: { fraction: number; days: number; since?: string } | null;
  /**
   * Balance floor (the user's, Nov 28: protect the $25 they borrowed): no new buys once cash plus
   * the cost of open positions is under `cents`. Sales and loss cuts go on. null = off.
   */
  balanceFloor?: { cents: number } | null;
};

/** The hard ceiling per buy (cents) whatever the rules say. */
export const HARD_MAX_BET_CENTS = 1000;
/** The bounce setup's absolute ceiling per buy (cents), whatever its steps say. */
export const HARD_MAX_BOUNCE_BET_CENTS = 6000;

/**
 * coins: the coins the test trades (e.g. ["ZEC"]); missing = every coin.
 * againstMove: buy only right after the coin moved at least this much
 * (0.008 = 0.8%) over the last trendMinutes AWAY from the side bought (a
 * dip after a sharp move); missing = any time.
 * reenter: buy again in a market already traded (after a sale), instead of once per market.
 * betFraction: compounding: bet this share of the balance (at least betCents).
 * maxPositions: how many trades may be open at once (one per coin); missing = 1.
 * ceilingSteps: the most per buy rises with the balance in steps: [balanceCents, maxBetCents]
 * pairs, the last step reached applies (e.g. [[0,1000],[16500,2500],[40000,6000]]); missing =
 * the general $10 cap.
 * makerCoins: coins whose buys rest just under the ask for makerWaitSeconds (fee-free when a
 * seller comes) instead of paying the ask; missing = none.
 * makerFallback: when a fee-free buy runs out of time unfilled, the next buy in that market pays the ask.
 * withMove: buy only the side the coin is moving toward over the last trendMinutes
 * (Up while it rises, Down while it falls).
 * minBetCents: when set, the bet scales with the model's confidence: minBetCents when the
 * side is only about fair, up to betCents when the model values it fullEdgeCents or more
 * over the ask.
 */
export type Bounce = { fromCents: number; toCents: number; betCents: number; minSecondsLeft: number; coins?: string[]; againstMove?: number; reenter?: boolean; minBetCents?: number; fullEdgeCents?: number; withMove?: boolean; betFraction?: number; maxPositions?: number; makerCoins?: string[]; makerWaitSeconds?: number; makerFallback?: boolean; ceilingSteps?: [number, number][]; maxRiseCents?: number; noRebuyAfterLoss?: boolean; rebuyHighAfterLoss?: boolean; maxSecondsLeft?: number; followLeader?: { waitSeconds: number }; minMove5?: number; minMove5Shadow?: boolean; minMove5OffInTrend?: { coins: number; move: number; alwaysOnFromMinutePT?: number; alwaysOnToMinutePT?: number }; strongMove?: { min: number; scale: number }; confidence?: { minSecondsLeft: number; maxSecondsLeft: number; maxMove1: number; maxRange1?: number; highExcludeCoins?: string[]; highHoldToSettle?: boolean; skipLow?: boolean; skipMedium?: boolean; highFilter?: { maxMove15: number; maxAskCents: number; exceptFromMinutePT: number; exceptToMinutePT: number }; addOn?: { minSecondsLeft: number; maxSecondsLeft: number; fromMinutePT: number; toMinutePT: number }; against?: { minSecondsLeft: number; maxSecondsLeft: number; maxBetCents: number; until: string }; late?: { fromCents: number; toCents: number; minSecondsLeft: number; maxSecondsLeft: number; maxBetCents: number; until: string; hold?: boolean }; highPausedUntil?: string; highScale: number; lowScale: number; lowBetCents?: number; medium?: { minSecondsLeft: number; maxSecondsLeft: number; maxMove5: number; scale: number; maxFraction?: number; hold?: boolean; flatCents?: number }; highLevel?: { ladder: number[]; minTrades: number; fullTrades: number; topTrades?: number; stepTrades?: number; up: number; maxFraction: number; since?: string; override?: { fraction: number; until: string }; overrides?: { fraction: number; until: string; from?: string; onLossFraction?: number }[]; streakBrake?: { losses: number }; raiseStepDown?: boolean; hourBoost?: { fraction: number; lookbackMinutes: number } } }; highBetFraction?: number; sideScale?: { up?: number; down?: number }; coinScale?: Record<string, number>; trialCoins?: { coins: string[]; until: string; maxBetCents: number; autoDrop?: { minTrades: number; since: string } }; lossStreak?: { after2: number; after3: number; flatAfter?: number; flatWhileUnderwater?: boolean }; autoLevel?: { levels: [number, number][]; lastTrades: number; minTrades: number; up: number; down: number }; coinCooldown?: { hours: number; minTrades: number }; skipAfterTrend?: { efficiency: number; shadow: boolean; liveFromMinutePT?: number; liveToMinutePT?: number } };

export const DEFAULT_RULES: Rules = {
  minEntryCents: 10,
  maxEntryCents: 75,
  minReturn: 0.15,
  safetyPoints: 3,
  minEntrySeconds: 300,
  kellyFraction: 1,
  maxBetCents: 1000,
  maxBetFraction: 0.25,
  stopLoss: null,
  exitMarketWeight: 0,
  trendWeight: 0,
  trendMinutes: 15,
  onlyWithTrend: false,
  noBuyHoursET: null,
  dailyLossLimitCents: null,
  dailyLossFraction: null,
  manualMode: false,
  takeProfit: 0.5,
  bounce: null,
  lockGain: null,
  maxHoldSeconds: null,
  takeProfitLastSeconds: null,
  cutLossPct: null,
  busyHours: null,
  drawdownStop: null,
  balanceFloor: null,
  timerOnly: false,
};

/** Allowed range for each number: [lowest, highest]. */
export const RULE_RANGES = {
  minEntryCents: [1, 50],
  maxEntryCents: [50, 95],
  minReturn: [0, 1],
  safetyPoints: [0, 15],
  minEntrySeconds: [60, 840],
  kellyFraction: [0.05, 1],
  maxBetCents: [10, HARD_MAX_BET_CENTS],
  maxBetFraction: [0.05, 1],
  exitMarketWeight: [0, 1],
  trendWeight: [0, 3],
  trendMinutes: [3, 60],
  takeProfit: [0.05, 5],
} as const satisfies Record<Exclude<keyof Rules, "stopLoss" | "onlyWithTrend" | "noBuyHoursET" | "dailyLossLimitCents" | "dailyLossFraction" | "dailyLossOffUntil" | "hourlyFav" | "closeFav" | "closeFavExtra" | "modelEdge" | "manualMode" | "bounce" | "lockGain" | "maxHoldSeconds" | "cutLossPct" | "timerOnly" | "paperResearch" | "liveResearch" | "busyHours" | "nightHours" | "boostHours" | "cutGrace" | "drawdownStop" | "holdToSettle" | "balanceFloor" | "takeProfitLastSeconds">, readonly [number, number]>;

const inRange = (v: unknown, [lo, hi]: readonly [number, number]): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;

function stopLossFrom(v: unknown): StopLoss | null | undefined {
  if (v === null) return null;
  if (typeof v !== "object" || v === undefined) return undefined;
  const s = v as Record<string, unknown>;
  if (inRange(s["belowFractionOfEntry"], [0.05, 0.95]) && inRange(s["minSecondsLeft"], [60, 840])) {
    return { belowFractionOfEntry: s["belowFractionOfEntry"], minSecondsLeft: s["minSecondsLeft"] };
  }
  return undefined;
}

/** Rules from any value: each field that is missing or out of range takes its default. */
export function parseRules(value: unknown): Rules {
  const v = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const out: Rules = { ...DEFAULT_RULES };
  for (const key of Object.keys(RULE_RANGES) as (keyof typeof RULE_RANGES)[]) {
    if (inRange(v[key], RULE_RANGES[key])) out[key] = v[key];
  }
  if (out.minEntryCents >= out.maxEntryCents) {
    out.minEntryCents = DEFAULT_RULES.minEntryCents;
    out.maxEntryCents = DEFAULT_RULES.maxEntryCents;
  }
  if (typeof v["onlyWithTrend"] === "boolean") out.onlyWithTrend = v["onlyWithTrend"];
  if (typeof v["manualMode"] === "boolean") out.manualMode = v["manualMode"];
  if (inRange(v["maxHoldSeconds"], [30, 900])) out.maxHoldSeconds = v["maxHoldSeconds"] as number;
  if (inRange(v["takeProfitLastSeconds"], [10, 600])) out.takeProfitLastSeconds = v["takeProfitLastSeconds"] as number;
  const hs = v["holdToSettle"] as Record<string, unknown> | undefined;
  if (hs && typeof hs === "object" && inRange(hs["bidCents"], [50, 99]) && inRange(hs["secondsLeft"], [30, 900])) out.holdToSettle = { bidCents: hs["bidCents"] as number, secondsLeft: hs["secondsLeft"] as number };
  else if (v["holdToSettle"] === null) out.holdToSettle = null;
  if (inRange(v["cutLossPct"], [0.05, 0.95])) out.cutLossPct = v["cutLossPct"] as number;
  if (v["timerOnly"] === true) out.timerOnly = true;
  if (v["paperResearch"] === true) out.paperResearch = true;
  const lr = v["liveResearch"] as Record<string, unknown> | null | undefined;
  if (lr && typeof lr === "object" && Array.isArray(lr["coins"]) && (lr["coins"] as unknown[]).every((x) => typeof x === "string")
    && typeof lr["until"] === "string" && Number.isFinite(Date.parse(lr["until"] as string)) && inRange(lr["maxBetCents"], [1, 100])) {
    out.liveResearch = { coins: (lr["coins"] as string[]).map((x) => x.toUpperCase()), until: lr["until"] as string, maxBetCents: lr["maxBetCents"] as number };
    // Dec 17 (the owner: yes to "the next 20 ... as waiting orders"): the test's buys rest just under the ask, fee-free, never paying it.
    if (lr["maker"] === true) out.liveResearch.maker = true;
  }
  const bf = v["balanceFloor"] as Record<string, unknown> | null | undefined;
  if (bf && typeof bf === "object" && inRange(bf["cents"], [100, 10_000_000])) out.balanceFloor = { cents: bf["cents"] as number };
  const hf = hourlyFavConfig(v["hourlyFav"]);
  if (hf) out.hourlyFav = hf;
  const cf2 = closeFavConfig(v["closeFav"]);
  if (cf2) out.closeFav = cf2;
  const cfx = Array.isArray(v["closeFavExtra"]) ? (v["closeFavExtra"] as unknown[]).map(closeFavConfig).filter((x): x is CloseFav => !!x) : [];
  if (cfx.length) out.closeFavExtra = cfx;
  const me = modelEdgeConfig(v["modelEdge"]);
  if (me) out.modelEdge = me;
  const ds = v["drawdownStop"] as Record<string, unknown> | null | undefined;
  if (ds && typeof ds === "object" && inRange(ds["fraction"], [0.05, 0.95]) && inRange(ds["days"], [1, 30])) {
    out.drawdownStop = { fraction: ds["fraction"] as number, days: ds["days"] as number };
    // Counts only trades closed from `since` on (a fresh start), when it's a valid time.
    if (typeof ds["since"] === "string" && Number.isFinite(Date.parse(ds["since"]))) out.drawdownStop.since = ds["since"];
  }
  const bh = v["busyHours"] as Record<string, unknown> | null | undefined;
  if (bh && typeof bh === "object" && inRange(bh["fromMinutePT"], [0, 1440]) && inRange(bh["toMinutePT"], [0, 1440]) && inRange(bh["betScale"], [0.05, 1]) && (bh["fromMinutePT"] as number) < (bh["toMinutePT"] as number)) {
    out.busyHours = { fromMinutePT: bh["fromMinutePT"] as number, toMinutePT: bh["toMinutePT"] as number, weekdaysOnly: bh["weekdaysOnly"] === true, betScale: bh["betScale"] as number };
    if (inRange(bh["cutLossPct"], [0.05, 0.95])) out.busyHours.cutLossPct = bh["cutLossPct"] as number;
  }
  const nh = v["nightHours"] as Record<string, unknown> | null | undefined;
  if (nh && typeof nh === "object" && inRange(nh["fromMinutePT"], [0, 1440]) && inRange(nh["toMinutePT"], [0, 1440]) && (inRange(nh["cutLossPct"], [0.05, 0.95]) || inRange(nh["betScale"], [0.1, 1])) && (nh["fromMinutePT"] as number) !== (nh["toMinutePT"] as number))
    out.nightHours = { fromMinutePT: nh["fromMinutePT"] as number, toMinutePT: nh["toMinutePT"] as number, ...(inRange(nh["cutLossPct"], [0.05, 0.95]) ? { cutLossPct: nh["cutLossPct"] as number } : {}), ...(inRange(nh["betScale"], [0.1, 1]) ? { betScale: nh["betScale"] as number } : {}) };
  const bo = v["boostHours"] as Record<string, unknown> | null | undefined;
  if (bo && typeof bo === "object" && inRange(bo["fromMinutePT"], [0, 1440]) && inRange(bo["toMinutePT"], [0, 1440]) && inRange(bo["highScale"], [1, 1.5]) && (bo["fromMinutePT"] as number) !== (bo["toMinutePT"] as number))
  {
    const cl = bo["climb"] as Record<string, unknown> | undefined;
    out.boostHours = { fromMinutePT: bo["fromMinutePT"] as number, toMinutePT: bo["toMinutePT"] as number, highScale: bo["highScale"] as number,
      ...(cl && typeof cl === "object" && inRange(cl["base"], [0.05, 0.4]) && inRange(cl["step"], [0, 0.1]) && inRange(cl["max"], [0.05, 0.4]) && (cl["base"] as number) <= (cl["max"] as number)
        ? { climb: { base: cl["base"] as number, step: cl["step"] as number, max: cl["max"] as number } } : {}) };
  }
  const cg = v["cutGrace"] as Record<string, unknown> | null | undefined;
  if (cg && typeof cg === "object" && inRange(cg["graceSeconds"], [0, 600]) && inRange(cg["hardPct"], [0.05, 0.95])) {
    out.cutGrace = { graceSeconds: cg["graceSeconds"] as number, hardPct: cg["hardPct"] as number };
    if (inRange(cg["resetPct"], [0.01, 0.95]) && (cg["resetPct"] as number) < (cg["hardPct"] as number)) out.cutGrace.resetPct = cg["resetPct"] as number;
  }
  const lg = v["lockGain"] as Record<string, unknown> | null | undefined;
  if (lg && typeof lg === "object" && inRange(lg["armPct"], [0.01, 2]) && inRange(lg["giveCents"], [1, 30])) {
    out.lockGain = { armPct: lg["armPct"] as number, giveCents: lg["giveCents"] as number };
    if (inRange(lg["floorPct"], [0, 0.5]) && (lg["floorPct"] as number) < (lg["armPct"] as number)) out.lockGain.floorPct = lg["floorPct"] as number;
  }
  const b = v["bounce"] as Record<string, unknown> | null | undefined;
  if (
    b &&
    typeof b === "object" &&
    inRange(b["fromCents"], [1, 95]) &&
    inRange(b["toCents"], [1, 95]) &&
    (b["fromCents"] as number) <= (b["toCents"] as number) &&
    inRange(b["betCents"], [10, HARD_MAX_BET_CENTS]) &&
    inRange(b["minSecondsLeft"], [60, 840])
  ) {
    out.bounce = { fromCents: b["fromCents"], toCents: b["toCents"], betCents: b["betCents"], minSecondsLeft: b["minSecondsLeft"] } as Bounce;
    const coins = b["coins"];
    if (Array.isArray(coins) && coins.length > 0 && coins.every((c) => typeof c === "string")) out.bounce.coins = coins.map((c) => c.toUpperCase());
    if (inRange(b["againstMove"], [0.0005, 0.1])) out.bounce.againstMove = b["againstMove"] as number;
    if (b["reenter"] === true) out.bounce.reenter = true;
    if (b["withMove"] === true) out.bounce.withMove = true;
    if (inRange(b["betFraction"], [0.001, 0.25])) out.bounce.betFraction = b["betFraction"] as number;
    if (inRange(b["maxPositions"], [1, 6]) && Number.isInteger(b["maxPositions"])) out.bounce.maxPositions = b["maxPositions"] as number;
    const mc = b["makerCoins"];
    if (Array.isArray(mc) && mc.every((c) => typeof c === "string")) out.bounce.makerCoins = mc.map((c) => (c as string).toUpperCase());
    if (inRange(b["makerWaitSeconds"], [5, 120])) out.bounce.makerWaitSeconds = b["makerWaitSeconds"] as number;
    if (b["makerFallback"] === true) out.bounce.makerFallback = true;
    const steps = b["ceilingSteps"];
    if (
      Array.isArray(steps) &&
      steps.length > 0 &&
      steps.every((s) => Array.isArray(s) && s.length === 2 && inRange(s[0], [0, 1e9]) && inRange(s[1], [10, HARD_MAX_BOUNCE_BET_CENTS]))
    ) {
      out.bounce.ceilingSteps = (steps as [number, number][]).map(([a, c]) => [a, c] as [number, number]).sort((x, y) => x[0] - y[0]);
    }
    if (inRange(b["minBetCents"], [10, HARD_MAX_BET_CENTS])) out.bounce.minBetCents = b["minBetCents"] as number;
    if (inRange(b["fullEdgeCents"], [1, 50])) out.bounce.fullEdgeCents = b["fullEdgeCents"] as number;
    // Don't chase: buy a side only if its price has risen at most this much since the window opened.
    if (inRange(b["maxRiseCents"], [0, 50])) out.bounce.maxRiseCents = b["maxRiseCents"] as number;
    // No buys until the window has run a little: at most this many seconds left (900 = no wait).
    if (inRange(b["maxSecondsLeft"], [300, 900])) out.bounce.maxSecondsLeft = b["maxSecondsLeft"] as number;
    // Follow the leader: a 2nd+ coin on the same side in a window only once the first is holding.
    const fl = b["followLeader"] as Record<string, unknown> | undefined;
    if (fl && typeof fl === "object" && inRange(fl["waitSeconds"], [0, 600])) out.bounce.followLeader = { waitSeconds: fl["waitSeconds"] as number };
    // Signal A: the coin's own price must have moved at least this much (log) toward the side over 5 minutes.
    if (inRange(b["minMove5"], [0, 0.02])) out.bounce.minMove5 = b["minMove5"] as number;
    if (b["minMove5Shadow"] === true) out.bounce.minMove5Shadow = true;
    const mt = b["minMove5OffInTrend"] as Record<string, unknown> | undefined;
    if (mt && typeof mt === "object" && inRange(mt["coins"], [2, 10]) && inRange(mt["move"], [0, 0.01])) {
      out.bounce.minMove5OffInTrend = { coins: mt["coins"] as number, move: mt["move"] as number };
      if (inRange(mt["alwaysOnFromMinutePT"], [0, 1440]) && inRange(mt["alwaysOnToMinutePT"], [0, 1440])) {
        out.bounce.minMove5OffInTrend.alwaysOnFromMinutePT = mt["alwaysOnFromMinutePT"] as number;
        out.bounce.minMove5OffInTrend.alwaysOnToMinutePT = mt["alwaysOnToMinutePT"] as number;
      }
    }
    // Strong signal: bet `scale` times as much when the coin moved at least `min` (log) our way in 5 minutes.
    const sm = b["strongMove"] as Record<string, unknown> | undefined;
    if (sm && typeof sm === "object" && inRange(sm["min"], [0, 0.05]) && inRange(sm["scale"], [1, 2])) out.bounce.strongMove = { min: sm["min"] as number, scale: sm["scale"] as number };
    // Confidence tiers: high = minSecondsLeft-maxSecondsLeft left and a last-minute move of at most maxMove1 (log); bet highScale x, else lowScale x.
    const cf = b["confidence"] as Record<string, unknown> | undefined;
    if (cf && typeof cf === "object" && inRange(cf["minSecondsLeft"], [60, 900]) && inRange(cf["maxSecondsLeft"], [60, 900]) && (cf["minSecondsLeft"] as number) < (cf["maxSecondsLeft"] as number) && inRange(cf["maxMove1"], [0, 0.05]) && inRange(cf["highScale"], [0.1, 2]) && inRange(cf["lowScale"], [0.1, 2]))
      out.bounce.confidence = { minSecondsLeft: cf["minSecondsLeft"] as number, maxSecondsLeft: cf["maxSecondsLeft"] as number, maxMove1: cf["maxMove1"] as number, ...(inRange(cf["maxRange1"], [0, 0.05]) ? { maxRange1: cf["maxRange1"] as number } : {}), ...(Array.isArray(cf["highExcludeCoins"]) && (cf["highExcludeCoins"] as unknown[]).every((x) => typeof x === "string") ? { highExcludeCoins: (cf["highExcludeCoins"] as string[]).map((x) => x.toUpperCase()) } : {}), ...(cf["highHoldToSettle"] === true ? { highHoldToSettle: true } : {}), ...(cf["skipLow"] === true ? { skipLow: true } : {}), ...(cf["skipMedium"] === true ? { skipMedium: true } : {}), ...((() => { const h = cf["highFilter"] as Record<string, unknown> | undefined; return h && typeof h === "object" && inRange(h["maxMove15"], [0.0001, 0.05]) && inRange(h["maxAskCents"], [50, 99]) && inRange(h["exceptFromMinutePT"], [0, 1440]) && inRange(h["exceptToMinutePT"], [0, 1440]) ? { highFilter: { maxMove15: h["maxMove15"] as number, maxAskCents: h["maxAskCents"] as number, exceptFromMinutePT: h["exceptFromMinutePT"] as number, exceptToMinutePT: h["exceptToMinutePT"] as number } } : {}; })()), ...((() => { const a = cf["addOn"] as Record<string, unknown> | undefined; return a && typeof a === "object" && inRange(a["minSecondsLeft"], [30, 600]) && inRange(a["maxSecondsLeft"], [30, 600]) && (a["minSecondsLeft"] as number) < (a["maxSecondsLeft"] as number) && inRange(a["fromMinutePT"], [0, 1440]) && inRange(a["toMinutePT"], [0, 1440]) ? { addOn: { minSecondsLeft: a["minSecondsLeft"] as number, maxSecondsLeft: a["maxSecondsLeft"] as number, fromMinutePT: a["fromMinutePT"] as number, toMinutePT: a["toMinutePT"] as number } } : {}; })()), ...((() => { const a = cf["against"] as Record<string, unknown> | undefined; return a && typeof a === "object" && inRange(a["minSecondsLeft"], [60, 900]) && inRange(a["maxSecondsLeft"], [60, 900]) && (a["minSecondsLeft"] as number) < (a["maxSecondsLeft"] as number) && inRange(a["maxBetCents"], [1, 200]) && typeof a["until"] === "string" && Number.isFinite(Date.parse(a["until"] as string)) ? { against: { minSecondsLeft: a["minSecondsLeft"] as number, maxSecondsLeft: a["maxSecondsLeft"] as number, maxBetCents: a["maxBetCents"] as number, until: a["until"] as string } } : {}; })()), ...((() => { const a = cf["late"] as Record<string, unknown> | undefined; return a && typeof a === "object" && inRange(a["fromCents"], [50, 99]) && inRange(a["toCents"], [50, 99]) && (a["fromCents"] as number) <= (a["toCents"] as number) && inRange(a["minSecondsLeft"], [20, 900]) && inRange(a["maxSecondsLeft"], [20, 900]) && (a["minSecondsLeft"] as number) < (a["maxSecondsLeft"] as number) && inRange(a["maxBetCents"], [1, 200]) && typeof a["until"] === "string" && Number.isFinite(Date.parse(a["until"] as string)) ? { late: { fromCents: a["fromCents"] as number, toCents: a["toCents"] as number, minSecondsLeft: a["minSecondsLeft"] as number, maxSecondsLeft: a["maxSecondsLeft"] as number, maxBetCents: a["maxBetCents"] as number, until: a["until"] as string, ...(a["hold"] === false ? { hold: false } : {}) } } : {}; })()), ...(typeof cf["highPausedUntil"] === "string" && Number.isFinite(Date.parse(cf["highPausedUntil"] as string)) ? { highPausedUntil: cf["highPausedUntil"] as string } : {}), highScale: cf["highScale"] as number, lowScale: cf["lowScale"] as number, ...(inRange(cf["lowBetCents"], [10, 100]) ? { lowBetCents: cf["lowBetCents"] as number } : {}) };
    const md = cf && typeof cf === "object" ? (cf["medium"] as Record<string, unknown> | undefined) : undefined;
    if (out.bounce.confidence && md && typeof md === "object" && inRange(md["minSecondsLeft"], [60, 900]) && inRange(md["maxSecondsLeft"], [60, 900]) && (md["minSecondsLeft"] as number) < (md["maxSecondsLeft"] as number) && inRange(md["maxMove5"], [-0.05, 0.05]) && inRange(md["scale"], [0.1, 2]))
      out.bounce.confidence.medium = { minSecondsLeft: md["minSecondsLeft"] as number, maxSecondsLeft: md["maxSecondsLeft"] as number, maxMove5: md["maxMove5"] as number, scale: md["scale"] as number, ...(inRange(md["maxFraction"], [0.001, 0.1]) ? { maxFraction: md["maxFraction"] as number } : {}), ...(md["hold"] === true ? { hold: true } : {}), ...(inRange(md["flatCents"], [1, 200]) ? { flatCents: md["flatCents"] as number } : {}) };
    // High-confidence bet levels: a ladder of balance fractions, stepped by high-confidence trades only; never above maxFraction (Level 5 = 10%, the user's Nov 29 approval).
    const hlv = cf && typeof cf === "object" ? (cf["highLevel"] as Record<string, unknown> | undefined) : undefined;
    if (out.bounce.confidence && hlv && typeof hlv === "object" && Array.isArray(hlv["ladder"]) && (hlv["ladder"] as unknown[]).length >= 1 && (hlv["ladder"] as unknown[]).every((x) => inRange(x, [0.005, 0.2])) && inRange(hlv["minTrades"], [1, 100]) && inRange(hlv["fullTrades"], [1, 200]) && inRange(hlv["up"], [-1, 1]) && inRange(hlv["maxFraction"], [0.005, 0.25]))
      out.bounce.confidence.highLevel = { ladder: hlv["ladder"] as number[], minTrades: hlv["minTrades"] as number, fullTrades: hlv["fullTrades"] as number, ...(inRange(hlv["topTrades"], [1, 500]) ? { topTrades: hlv["topTrades"] as number } : {}), ...(inRange(hlv["stepTrades"], [1, 200]) ? { stepTrades: hlv["stepTrades"] as number } : {}), up: hlv["up"] as number, maxFraction: hlv["maxFraction"] as number, ...(typeof hlv["since"] === "string" ? { since: hlv["since"] as string } : {}), ...(hlv["override"] && typeof hlv["override"] === "object" && inRange((hlv["override"] as Record<string, unknown>)["fraction"], [0.01, 0.1334]) && typeof (hlv["override"] as Record<string, unknown>)["until"] === "string" ? { override: { fraction: (hlv["override"] as Record<string, unknown>)["fraction"] as number, until: (hlv["override"] as Record<string, unknown>)["until"] as string } } : {}), ...((() => { const os = Array.isArray(hlv["overrides"]) ? (hlv["overrides"] as Record<string, unknown>[]).filter((o) => o && typeof o === "object" && inRange(o["fraction"], [0.01, 0.1334]) && typeof o["until"] === "string" && Number.isFinite(Date.parse(o["until"] as string))).map((o) => ({ fraction: o["fraction"] as number, until: o["until"] as string, ...(typeof o["from"] === "string" && Number.isFinite(Date.parse(o["from"] as string)) ? { from: o["from"] as string } : {}), ...(inRange(o["onLossFraction"], [0.01, 0.1334]) ? { onLossFraction: o["onLossFraction"] as number } : {}) })) : []; return os.length ? { overrides: os } : {}; })()), ...((() => { const sb = hlv["streakBrake"] as Record<string, unknown> | undefined; return sb && typeof sb === "object" && inRange(sb["losses"], [1, 10]) ? { streakBrake: { losses: sb["losses"] as number } } : {}; })()), ...(hlv["raiseStepDown"] === true ? { raiseStepDown: true } : {}), ...(hlv["hourBoost"] && typeof hlv["hourBoost"] === "object" && inRange((hlv["hourBoost"] as Record<string, unknown>)["fraction"], [0.01, 0.1]) && inRange((hlv["hourBoost"] as Record<string, unknown>)["lookbackMinutes"], [15, 240]) ? { hourBoost: { fraction: (hlv["hourBoost"] as Record<string, unknown>)["fraction"] as number, lookbackMinutes: (hlv["hourBoost"] as Record<string, unknown>)["lookbackMinutes"] as number } } : {}) };
    // Side and coin bet scales (0.1-2): e.g. { "down": 0.5 } and { "SOL": 0.5 }.
    const ss = b["sideScale"] as Record<string, unknown> | undefined;
    if (ss && typeof ss === "object") {
      const o: { up?: number; down?: number } = {};
      for (const k of ["up", "down"] as const) if (inRange(ss[k], [0.1, 2])) o[k] = ss[k] as number;
      if (Object.keys(o).length) out.bounce.sideScale = o;
    }
    const cs = b["coinScale"] as Record<string, unknown> | undefined;
    if (cs && typeof cs === "object") {
      const o: Record<string, number> = {};
      for (const [k, v] of Object.entries(cs)) if (/^[A-Z]{2,6}$/.test(k) && inRange(v, [0.1, 2])) o[k] = v as number;
      if (Object.keys(o).length) out.bounce.coinScale = o;
    }
    // Coins on a live trial (the user, Nov 29: "you implement this always for an hour ... and we limit the bet amount").
    const tc = b["trialCoins"] as Record<string, unknown> | undefined;
    if (tc && typeof tc === "object" && Array.isArray(tc["coins"]) && typeof tc["until"] === "string" && Number.isFinite(Date.parse(tc["until"] as string)) && inRange(tc["maxBetCents"], [10, 200])) {
      const coins = (tc["coins"] as unknown[]).filter((c): c is string => typeof c === "string" && /^[A-Z]{2,6}$/.test(c));
      const ad = tc["autoDrop"] as Record<string, unknown> | undefined;
      const autoDrop = ad && typeof ad === "object" && inRange(ad["minTrades"], [1, 50]) && typeof ad["since"] === "string" && Number.isFinite(Date.parse(ad["since"] as string)) ? { minTrades: ad["minTrades"] as number, since: ad["since"] as string } : undefined;
      if (coins.length) out.bounce.trialCoins = { coins, until: tc["until"] as string, maxBetCents: tc["maxBetCents"] as number, ...(autoDrop ? { autoDrop } : {}) };
    }
    const al = b["autoLevel"] as Record<string, unknown> | undefined;
    if (al && typeof al === "object" && Array.isArray(al["levels"]) && (al["levels"] as unknown[]).length >= 2 && (al["levels"] as unknown[]).every((l) => Array.isArray(l) && inRange(l[0], [0.005, 0.2]) && inRange(l[1], [10, 1000])) && inRange(al["lastTrades"], [2, 50]) && inRange(al["minTrades"], [1, 50]) && inRange(al["up"], [-1, 1]) && inRange(al["down"], [-1, 1]))
      out.bounce.autoLevel = { levels: al["levels"] as [number, number][], lastTrades: al["lastTrades"] as number, minTrades: al["minTrades"] as number, up: al["up"] as number, down: al["down"] as number };
    const ls = b["lossStreak"] as Record<string, unknown> | undefined;
    if (ls && typeof ls === "object" && inRange(ls["after2"], [0.1, 1]) && inRange(ls["after3"], [0.1, 1])) out.bounce.lossStreak = { after2: ls["after2"] as number, after3: ls["after3"] as number, ...(inRange(ls["flatAfter"], [1, 20]) ? { flatAfter: ls["flatAfter"] as number } : {}), ...(ls["flatWhileUnderwater"] === true ? { flatWhileUnderwater: true } : {}) };
    // Coin cooldown: a coin whose trades opened in the last `hours` (at least minTrades) lost money sits out.
    const cc = b["coinCooldown"] as Record<string, unknown> | undefined;
    if (cc && typeof cc === "object" && inRange(cc["hours"], [0.25, 48]) && inRange(cc["minTrades"], [1, 50])) out.bounce.coinCooldown = { hours: cc["hours"] as number, minTrades: cc["minTrades"] as number };
    // Signal B: skip after this coin's previous window trended hard (Kalshi price efficiency >= efficiency); shadow = note only.
    const sat = b["skipAfterTrend"] as Record<string, unknown> | undefined;
    if (sat && typeof sat === "object" && inRange(sat["efficiency"], [0.05, 1])) out.bounce.skipAfterTrend = { efficiency: sat["efficiency"] as number, shadow: sat["shadow"] !== false };
      // Live (not shadow) only between these Pacific times, when set.
      if (sat && inRange(sat["liveFromMinutePT"], [0, 1440]) && inRange(sat["liveToMinutePT"], [0, 1440]) && (sat["liveFromMinutePT"] as number) < (sat["liveToMinutePT"] as number)) {
        out.bounce.skipAfterTrend!.liveFromMinutePT = sat["liveFromMinutePT"] as number;
        out.bounce.skipAfterTrend!.liveToMinutePT = sat["liveToMinutePT"] as number;
      }
    // No re-buy in a market where the latest trade lost.
    if (b["noRebuyAfterLoss"] === true) out.bounce.noRebuyAfterLoss = true;
    if (b["rebuyHighAfterLoss"] === true) out.bounce.rebuyHighAfterLoss = true;
  }
  const hours = v["noBuyHoursET"];
  if (Array.isArray(hours) && hours.length === 2 && hours.every((h) => Number.isInteger(h) && h >= 0 && h <= 24) && hours[0] < hours[1]) {
    out.noBuyHoursET = [hours[0], hours[1]];
  }
  if (inRange(v["dailyLossFraction"], [0.01, 1])) out.dailyLossFraction = v["dailyLossFraction"] as number;
  if (typeof v["dailyLossOffUntil"] === "string" && Number.isFinite(Date.parse(v["dailyLossOffUntil"] as string))) out.dailyLossOffUntil = v["dailyLossOffUntil"] as string;
  const limit = v["dailyLossLimitCents"];
  if (typeof limit === "number" && Number.isFinite(limit) && limit >= 50 && limit <= 100_000) out.dailyLossLimitCents = limit;
  const stop = stopLossFrom(v["stopLoss"]);
  out.stopLoss = stop === undefined ? DEFAULT_RULES.stopLoss : stop;
  return out;
}

/** The live rules. */
export const RULES: Rules = parseRules(live);

/** "5 minutes", "4.5 minutes". */
export function minutesText(seconds: number): string {
  const m = Math.round((seconds / 60) * 10) / 10;
  return `${m} minute${m === 1 ? "" : "s"}`;
}

/** The hour (0-23) in New York at `ms`. */
export function easternHour(ms: number): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(new Date(ms))) % 24;
}

/** Why the rules' guards stop a new buy right now (time of day, today's losses, direction), or null. */
export function buyGuard(rules: Rules, side: "up" | "down", recentDrift: number, nowMs: number, dayProfitCents: number | null): string | null {
  if (rules.noBuyHoursET) {
    const h = easternHour(nowMs);
    const [from, to] = rules.noBuyHoursET;
    if (h >= from && h < to) return `no new buys between ${from}:00 and ${to}:00 Eastern (mornings lose in the replays)`;
  }
  if (rules.dailyLossLimitCents !== null && dayProfitCents !== null && dayProfitCents <= -rules.dailyLossLimitCents) {
    return `today is down $${(-dayProfitCents / 100).toFixed(2)}, past the $${(rules.dailyLossLimitCents / 100).toFixed(2)} daily limit; no more buys today`;
  }
  if (rules.onlyWithTrend && recentDrift !== 0 && (side === "up") !== recentDrift > 0) {
    return `the coin has been moving ${recentDrift > 0 ? "up" : "down"}; only buying with the move`;
  }
  return null;
}

/** ladder: bet as a share of the balance per level (Level 1 first); startLevel after a loss; each winning trade moves
 * stepUp levels (the user, Nov 30 5:37 PM: "move to level 3 now and move two levels per hour that the data shows positive
 * gains"; "add another level beyond 9 ... up to 12"). since: trades counted for the level from this time. */
export type HourlyFav = { series: string; until: string; loCents: number; hiCents: number; minLeft: number; maxLeft: number; strikeBand: number; ladder: number[]; startLevel: number; stepUp: number; since: string; maxBetCents?: number; /** After this many wins in a row, jump to the top level (Dec 2 9:35 AM PT, the user: back to Level 12 after 2 wins). */ jumpAfterWins?: number; /** A time-boxed cap that replaces maxBetCents until `until` (Dec 1 4:30 PM PT, the user: "increase that bid slightly to test for an hour"). */ trial?: { maxBetCents: number; until: string }; /** Dec 1 6:55 PM PT (the user: "I want a $0.25 trial and then $0.50 if it succeeds and keep going up the level no more $0.01 trials until it loses too many times"): a cap ladder that replaces maxBetCents. Starts at steps[0], one step up per win, one down per loss (never below steps[0]); back to maxBetCents once `losses` of the last `window` ladder trades lost. */ capLadder?: { steps: number[]; since: string; losses: number; window: number; /** Count the `losses`-in-`window` check from here instead of `since` (Dec 2 9 AM PT: new $2-$10 steps restart the step count but keep the 8 AM loss in the window). */ windowSince?: string; /** Dec 2 9 AM PT (the user, after a $135 deposit: "OK with losing some of it"): once the ladder's trades since `since` are down this many cents in total, back to maxBetCents and ask the user. */ stopLossCents?: number }; /** Dec 2 7:15 PM PT (the user chose "calm full, jumpy 1c"; 31-day replay: ladder width under 0.55% won 97% vs 91%, both halves): when Kalshi's 90%-to-10% strike width is at least maxWidthPct of the Bitcoin level (or unknown), the bet is jumpyBetCents. Those small bets (since `since`) are left out of the level and cap ladder. */ calm?: { maxWidthPct: number; jumpyBetCents: number; since: string; /** Dec 3 8:15 AM PT (the user: "bet $1.15 and we go back to betting $0.10 after 10 wins"): in a jumpy hour, bet enough to win about this many cents (capped at jumpyMaxCents) until jumpySmallAfterWins jumpy wins in a row (counted since jumpySince), then jumpyBetCents; a jumpy loss restarts the count. */ jumpyWinCents?: number; jumpyMaxCents?: number; jumpySmallAfterWins?: number; jumpySince?: string }; /** Dec 2 8:10 PM PT (the user chose "Add +1% retry"; replay: the ask was at most 1c higher a minute later in 61% of misses, and calm hours stay +3c per $1 paying +1c): after an unfilled order this hour, the next try pays this many cents more. */ retryUpCents?: number; /** Dec 6 8:00 PM PT (the owner: "suggest a change we can apply immediately and apply it then track those results"): after an unfilled try this hour, retry only the same line (strike and side) the first try picked, at up to hiCents + retryUpCents; never switch to another line. Dec 6 6:45 PM: 47,300 NO at 95% went unfilled, the bot switched to 47,200 NO at 93% and lost; 47,300 won. */ stickyLine?: boolean; /** Dec 15 1:25 PM PT (the owner: "add that line-switch test"): with stickyLine, when the first missed line's price ran UP past hiCents, buy another line of the same side priced loCents-hiCents instead of skipping the hour, until `until`. Dec 15 3:55 PM PT (the owner, after the 3:45 PM skip: "have it stop doing this"): with `minLeft`, the switch keeps looking until that many seconds are left, past the normal buy window. */ switchUp?: { until: string; minLeft?: number; /** Dec 15 4 PM PT (the owner: "bet less ... then skipping"): with no other line in range, buy the ran-up line at up to maxCents with a bet of at most `cents`. */ chase?: { maxCents: number; cents: number } }; /** Dec 4 12:00 AM PT (the user: "Bet $6 on the next money-maker", chose "lift cap one bet"): a fixed bet for the one hour closing at `close`, in place of the level, cap ladder, 26% share and jumpy sizing; every other hour is unchanged. */ oneBet?: { close: string; cents: number }; /** Dec 4 6:50 AM PT (the user: "We're winning so let's do this bet 50% of the balance until we lose"): every money-maker bet is `fraction` of the balance (at most the $10 hard cap) until the first money-maker loss opened since `since`; then normal sizing again. */ untilLoss?: { fraction: number; since: string; /** Dec 4 10:25 AM PT (the user: "Let's bet 50% of the account per bet"): keep the share after a loss too. */ keepAfterLoss?: boolean; /** Dec 4 1:15 PM PT (the user: "after 10 wins in a row a loss, so let's cap the high bets to 10"): after maxStreak money-maker wins in a row, bet afterStreakCents (in place of the share) until the next loss restarts the count. */ maxStreak?: number; afterStreakCents?: number; /** Dec 5 (the user: "So let's go to 25%", after the sizing study: 25-27% is the fastest-growing share at a 95% win rate): the most one share bet may cost, in cents (default 1000 = $10; Dec 5: up to $50). */ maxCents?: number; /** Dec 5 (the user: "$50 ... after 10 wins it drops down to $1"): after dailyWins money-maker wins in a Pacific day, bet afterDailyCents until midnight PT. */ dailyWins?: number; afterDailyCents?: number; /** Dec 6 2:15 AM PT (the owner): after a money-maker loss, or after dailyWins wins in a day, bet smallCents until a loss is followed by `wins` wins in a row; then back to the share until the next loss. Trades counted from `since`. Replaces the midnight reset of dailyWins when set. */ comeback?: { since: string; wins: number; smallCents: number }; /** Dec 6 5 AM PT (the owner: reduce the bet on low confidence): in a jumpy hour (calm check fails), the bet in cents instead of the share. */ jumpyCents?: number; /** Dec 8 2:55 PM PT (the owner: "Raise other jumpy to $125"): jumpyCents is a fixed bet (hard cap $125) even above the share. */ jumpyFixed?: boolean; /** Dec 6 11:50 AM PT (the owner: "bet $10 instead of $1 when it's jumpy to test, a single loss drops it back to $1"): jumpy bets are `cents` until the first money-maker loss opened since `since`, then jumpyCents. */ jumpyTest?: { since: string; cents: number; /** Dec 6 12:30 PM PT (the owner): only when the ladder width is at least this %. */ minWidthPct?: number }; /** Dec 6 12:40 PM PT (the owner): calm hours with the ladder width in [minWidthPct, maxWidthPct) may bet up to maxCents (hard cap $100) instead of maxCents. */ calmBand?: { minWidthPct: number; maxWidthPct: number; maxCents: number }; /** Dec 6 4:05 PM PT (the owner): until `until`, every calm hour bets `cents` (hard cap $100); the comeback rule still applies after a loss. */ calmFixed?: { cents: number; until: string }; /** Dec 6 5:35 PM PT (the owner): in a jumpy hour right after Bitcoin moved minMovePct+ toward our side in the last hour (or unreadable), the bet costs at most maxCents. */ jumpyChase?: { minMovePct: number; maxCents: number }; /** Dec 7 4:05 AM PT (the owner): a jumpy hour with ladder width in [minWidthPct, maxWidthPct) bets `cents` instead of jumpyCents. */ jumpyBand?: { minWidthPct: number; maxWidthPct: number; cents: number; /** Dec 7 9:55 PM PT (the owner): band hours bet `cents` here until the first money-maker loss opened since `since`; from wide.minWidthPct, wide.cents (Dec 10 1:45 AM PT). */ test?: { since: string; cents: number; wide?: { minWidthPct: number; cents: number } }; /** Dec 10 PM PT (the owner): band hours under low.maxWidthPct bet low.cents instead. */ low?: { maxWidthPct: number; cents: number }; /** Dec 12 (the owner): band hours from high.minWidthPct bet high.cents, even during the test. */ high?: { minWidthPct: number; cents: number } }; /** Dec 10 7 AM PT (the owner: "Should I raise Wild to $100?"; live Wild won 74 of 75): a Wild hour (known ladder width at or above jumpyBand.maxWidthPct) bets `cents` (hard cap $150; Dec 10 7:10 AM PT, the owner: "If it's strong shouldn't it be $150 even?") until the first Wild loss since `since`, then jumpyCents. */ wildTest?: { since: string; cents: number }; /** Dec 8 8:10 AM PT (the owner): a jumpy hour with ladder width in [minWidthPct, maxWidthPct), just above the calm cutoff, bets `cents` (hard cap $100), even above the share. */ nearCalm?: { minWidthPct: number; maxWidthPct: number; cents: number; /** Dec 10 1:30 AM PT (the owner): bet test.cents until the first near-calm loss since test.since, then cents. */ test?: { since: string; cents: number } }; /** Dec 9 PM PT (the owner: "raise only when the math supports it ... automatically raise the bet too"): calm hours with width in [minWidthPct, maxWidthPct) bet balance x Kelly(win-rate lower bound, price), capped at maxFraction, never below the normal calm bet. The win record is priorWins/priorBets (31-day replay) plus live bets in that width since `since`. A calm hour under minWidthPct is raised to the same share only when the owner taps Raise. */ calmRaise?: CalmRaise; /** Dec 12 9:30 AM PT (the owner, after the 8:45 AM $341 Sweet spot loss: "Apply the 3-wins-after-a-loss rule to Sweet spot hours again" at a fixed $150, and $50 instead of $1 during the 3 recovery wins): a Sweet spot hour (calm, width in the calmRaise band) bets `cents` (hard cap $350, no calm raise); after any money-maker loss, comebackCents until comeback.wins wins in a row. */ sweetSpot?: SweetSpot; /** Dec 12 ~9:50 AM PT (the owner: "Restart it with bets as a share of the balance", after the $341 loss, 69% of the account, tripped the safety stop): no bet costs more than this share of the cash, by hour type; the fixed amounts stay as upper limits. */ balanceShare?: BalanceShare; /** Dec 11 (the owner: "Make bets grow with the balance, carefully ... wait until each type has 20-30 bets before raising"): see Grow. */ grow?: Grow }; /** Dec 11 (the owner, after the fair-value and markout pages: "Yes"): two checks right before the buy. Fair value: the chance our side wins from Bitcoin's distance to the strike, the last hour's 1-minute volatility and the minutes left (modelChanceAbove), next to the price. Fill check: Kalshi's live price for the line just before buying; a drop of maxDropCents or more means the market moved against us. mode "watch" only writes both into the verdict; "act" also skips a bet whose price fell maxDropCents+ and bets smallCents when fair value is minEdgeCents+ below the price. */ preBuy?: PreBuy };
/** See HourlyFav.preBuy. */
/** See HourlyFav.untilLoss.balanceShare. */
export type BalanceShare = { sweetSpot: number; sweetSpotComeback: number; still: number; mild: number; choppy: number; wild: number;
  /** Dec 12 ~1:45 PM PT (the owner: "for the next two days risk 50% of the balance"; chose Sweet spot + Wild, after-a-loss pause kept): until `until`, a Sweet spot or Wild hour (readable width) with no comeback running and no chase cap bets exactly this share of the cash (hard cap $350). */
  /** Dec 13 (the owner: "Remove that deadline ... it should always be that rule"): `until` is 2099 (kept so the installed app still reads it). Same day: Still and Mild 25%, Choppy 15% (were 10%; the owner: "Not 10% I'm thinking 25-35%"; the 7-day live record: Mild 29 of 29, Still 4 of 4, Choppy 65 of 73, under the ~92.5% break-even). */
  boost?: { until: string; sweetSpot: number; wild: number; /** Dec 14 (the owner): Still hours get the flat bet too, with this share when the cash is short of it. */ still?: number; /** Dec 13 (the owner: "Yes set Sweet spot and Wild hours to a flat $100 per bet"): a boosted hour bets exactly this many cents while the cash covers it; with less cash it bets the share above. */ cents?: number } };
export function validBalanceShare(p: unknown): p is BalanceShare {
  const x = p as Record<string, unknown> | null;
  const ok = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 0.5;
  const bo = x?.["boost"] as Record<string, unknown> | undefined;
  return !!x && typeof x === "object" && ["sweetSpot", "sweetSpotComeback", "still", "mild", "choppy", "wild"].every((k) => ok(x[k]))
    && (bo === undefined || (!!bo && typeof bo === "object" && typeof bo["until"] === "string" && Number.isFinite(Date.parse(bo["until"] as string)) && ok(bo["sweetSpot"]) && ok(bo["wild"]) && (bo["still"] === undefined || ok(bo["still"]))
      && (bo["cents"] === undefined || (typeof bo["cents"] === "number" && Number.isFinite(bo["cents"]) && bo["cents"] >= 1 && bo["cents"] <= 35000))));
}
/** See HourlyFav.untilLoss.sweetSpot. */
export type SweetSpot = { cents: number; comebackCents: number };
export function validSweetSpot(p: unknown): p is SweetSpot {
  const x = p as Partial<SweetSpot> | null;
  const num = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
  return !!x && typeof x === "object" && num(x.cents, 1, 35000) && num(x.comebackCents, 1, 35000) && x.comebackCents! <= x.cents!;
}
export type PreBuy = { mode: "watch" | "act"; maxDropCents: number; minEdgeCents: number; smallCents: number };
/** See HourlyFav.untilLoss.calmRaise. */
export type CalmRaise = { minWidthPct: number; maxWidthPct: number; priorWins: number; priorBets: number; z: number; maxFraction: number; since: string };
export function validCalmRaise(c: unknown): boolean {
  const num = (x: unknown, lo: number, hi: number) => typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi;
  const v = c as CalmRaise;
  return !!v && typeof v === "object" && num(v.minWidthPct, 0, 10) && num(v.maxWidthPct, 0.01, 10) && v.minWidthPct < v.maxWidthPct && num(v.priorBets, 1, 100000) && num(v.priorWins, 0, v.priorBets) && num(v.z, 0, 4) && num(v.maxFraction, 0.01, 0.6) && typeof v.since === "string" && Number.isFinite(Date.parse(v.since));
}

/** Dec 11 (the owner: "Make bets grow with the balance, carefully. Each type's fixed amount could become a share of the
 * balance, worked out from its real win record, with the current amounts as limits ... wait until each type has 20-30 bets
 * before raising"): a Mild, Choppy or Wild hour that bets its until-loss test amount may bet more, once that type has
 * minBets live bets since `since`: balance x kellyPart x Kelly(trusted win rate at z, price), capped at maxFraction of the
 * balance and maxMultiple x the fixed amount (hard cap $1,000), never below the fixed amount. */
export type Grow = { since: string; minBets: number; z: number; kellyPart: number; maxFraction: number; maxMultiple: number };
export function validGrow(g: unknown): boolean {
  const num = (x: unknown, lo: number, hi: number) => typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi;
  const v = g as Grow;
  return !!v && typeof v === "object" && typeof v.since === "string" && Number.isFinite(Date.parse(v.since)) && num(v.minBets, 20, 1000) && num(v.z, 0.5, 4) && num(v.kellyPart, 0.1, 1) && num(v.maxFraction, 0.01, 0.25) && num(v.maxMultiple, 1, 5);
}

export function hourlyFavConfig(raw: unknown): HourlyFav | null {
  const v = raw as Partial<HourlyFav> | null | undefined;
  if (!v || typeof v !== "object") return null;
  const num = (x: unknown, lo: number, hi: number) => typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi;
  if (typeof v.series !== "string" || !/^KX[A-Z]+D$/.test(v.series)) return null;
  if (typeof v.until !== "string" || !Number.isFinite(Date.parse(v.until))) return null;
  // 1-99 (Nov 30 6:35 PM PT: the underdog test buys the 5-10% side, the user: "Yes start it").
  if (!num(v.loCents, 1, 99) || !num(v.hiCents, 1, 99) || v.loCents! > v.hiCents!) return null;
  if (!num(v.minLeft, 60, 3000) || !num(v.maxLeft, 60, 3000) || v.minLeft! > v.maxLeft!) return null;
  if (!num(v.strikeBand, 0.001, 0.1)) return null;
  if (!Array.isArray(v.ladder) || v.ladder.length < 1 || v.ladder.length > 12 || !v.ladder.every((f) => num(f, 0.001, 0.3))) return null;
  if (!num(v.startLevel, 1, v.ladder.length) || !num(v.stepUp, 0, 12) || !Number.isInteger(v.startLevel) || !Number.isInteger(v.stepUp)) return null;
  if (typeof v.since !== "string" || !Number.isFinite(Date.parse(v.since))) return null;
  if (v.maxBetCents !== undefined && !num(v.maxBetCents, 1, 10_000)) return null;
  if (v.capLadder !== undefined && !(v.capLadder && Array.isArray(v.capLadder.steps) && v.capLadder.steps.length >= 1 && v.capLadder.steps.length <= 10 && v.capLadder.steps.every((c) => num(c, 1, 2000)) && typeof v.capLadder.since === "string" && Number.isFinite(Date.parse(v.capLadder.since)) && num(v.capLadder.losses, 1, 10) && num(v.capLadder.window, 1, 50) && (v.capLadder.windowSince === undefined || (typeof v.capLadder.windowSince === "string" && Number.isFinite(Date.parse(v.capLadder.windowSince)))) && (v.capLadder.stopLossCents === undefined || num(v.capLadder.stopLossCents, 1, 100000)))) return null;
  if (v.jumpAfterWins !== undefined && !num(v.jumpAfterWins, 1, 12)) return null;
  if (v.retryUpCents !== undefined && !num(v.retryUpCents, 1, 3)) return null;
  if (v.stickyLine !== undefined && typeof v.stickyLine !== "boolean") return null;
  if (v.switchUp !== undefined && (typeof v.switchUp !== "object" || v.switchUp === null || typeof v.switchUp.until !== "string" || !Number.isFinite(Date.parse(v.switchUp.until)) || (v.switchUp.minLeft !== undefined && (typeof v.switchUp.minLeft !== "number" || !(v.switchUp.minLeft >= 0) || v.switchUp.minLeft > (v.minLeft ?? 0))) || (v.switchUp.chase !== undefined && (typeof v.switchUp.chase !== "object" || v.switchUp.chase === null || !(v.switchUp.chase.maxCents > 0 && v.switchUp.chase.maxCents < 100) || !(v.switchUp.chase.cents > 0))))) return null;
  if (v.calm !== undefined && !(v.calm && num(v.calm.maxWidthPct, 0.05, 5) && num(v.calm.jumpyBetCents, 1, 100) && typeof v.calm.since === "string" && Number.isFinite(Date.parse(v.calm.since)))) return null;
  if (v.calm?.jumpyWinCents !== undefined && !(num(v.calm.jumpyWinCents, 1, 100) && num(v.calm.jumpyMaxCents, 10, 600) && num(v.calm.jumpySmallAfterWins, 1, 100) && typeof v.calm.jumpySince === "string" && Number.isFinite(Date.parse(v.calm.jumpySince)))) return null;
  if (v.untilLoss !== undefined && !(v.untilLoss && num(v.untilLoss.fraction, 0.01, 0.5) && typeof v.untilLoss.since === "string" && Number.isFinite(Date.parse(v.untilLoss.since)) && (v.untilLoss.keepAfterLoss === undefined || typeof v.untilLoss.keepAfterLoss === "boolean") && (v.untilLoss.maxStreak === undefined || num(v.untilLoss.maxStreak, 1, 100)) && (v.untilLoss.afterStreakCents === undefined || num(v.untilLoss.afterStreakCents, 1, 100)) && (v.untilLoss.maxCents === undefined || num(v.untilLoss.maxCents, 1, 5000)) && (v.untilLoss.dailyWins === undefined || num(v.untilLoss.dailyWins, 1, 50)) && (v.untilLoss.afterDailyCents === undefined || num(v.untilLoss.afterDailyCents, 1, 1000)) && (v.untilLoss.comeback === undefined || (v.untilLoss.comeback && typeof v.untilLoss.comeback.since === "string" && Number.isFinite(Date.parse(v.untilLoss.comeback.since)) && num(v.untilLoss.comeback.wins, 1, 20) && num(v.untilLoss.comeback.smallCents, 1, 1000))) && (v.untilLoss.jumpyCents === undefined || num(v.untilLoss.jumpyCents, 1, 12500)) && (v.untilLoss.jumpyFixed === undefined || typeof v.untilLoss.jumpyFixed === "boolean") && (v.untilLoss.jumpyTest === undefined || (v.untilLoss.jumpyTest && typeof v.untilLoss.jumpyTest.since === "string" && Number.isFinite(Date.parse(v.untilLoss.jumpyTest.since)) && num(v.untilLoss.jumpyTest.cents, 1, 10000) && (v.untilLoss.jumpyTest.minWidthPct === undefined || num(v.untilLoss.jumpyTest.minWidthPct, 0.1, 10)))) && (v.untilLoss.calmBand === undefined || (v.untilLoss.calmBand && num(v.untilLoss.calmBand.minWidthPct, 0, 10) && num(v.untilLoss.calmBand.maxWidthPct, 0.01, 10) && v.untilLoss.calmBand.minWidthPct < v.untilLoss.calmBand.maxWidthPct && num(v.untilLoss.calmBand.maxCents, 1, 10000))) && (v.untilLoss.calmFixed === undefined || (v.untilLoss.calmFixed && num(v.untilLoss.calmFixed.cents, 1, 35000) && typeof v.untilLoss.calmFixed.until === "string" && Number.isFinite(Date.parse(v.untilLoss.calmFixed.until)))) && (v.untilLoss.jumpyChase === undefined || (v.untilLoss.jumpyChase && num(v.untilLoss.jumpyChase.minMovePct, 0.05, 10) && num(v.untilLoss.jumpyChase.maxCents, 1, 10000))) && (v.untilLoss.jumpyBand === undefined || (v.untilLoss.jumpyBand && num(v.untilLoss.jumpyBand.minWidthPct, 0.1, 10) && num(v.untilLoss.jumpyBand.maxWidthPct, 0.1, 10) && v.untilLoss.jumpyBand.minWidthPct < v.untilLoss.jumpyBand.maxWidthPct && num(v.untilLoss.jumpyBand.cents, 1, 15000) && (v.untilLoss.jumpyBand.test === undefined || (v.untilLoss.jumpyBand.test && typeof v.untilLoss.jumpyBand.test.since === "string" && Number.isFinite(Date.parse(v.untilLoss.jumpyBand.test.since)) && num(v.untilLoss.jumpyBand.test.cents, 1, 35000) && (v.untilLoss.jumpyBand.test.wide === undefined || (v.untilLoss.jumpyBand.test.wide && num(v.untilLoss.jumpyBand.test.wide.minWidthPct, 0.1, 10) && v.untilLoss.jumpyBand.test.wide.minWidthPct > v.untilLoss.jumpyBand.minWidthPct && v.untilLoss.jumpyBand.test.wide.minWidthPct < v.untilLoss.jumpyBand.maxWidthPct && num(v.untilLoss.jumpyBand.test.wide.cents, 1, 30000))))) && (v.untilLoss.jumpyBand.low === undefined || (v.untilLoss.jumpyBand.low && num(v.untilLoss.jumpyBand.low.maxWidthPct, 0.1, 10) && v.untilLoss.jumpyBand.low.maxWidthPct > v.untilLoss.jumpyBand.minWidthPct && v.untilLoss.jumpyBand.low.maxWidthPct <= v.untilLoss.jumpyBand.maxWidthPct && num(v.untilLoss.jumpyBand.low.cents, 1, 5000))) && (v.untilLoss.jumpyBand.high === undefined || (v.untilLoss.jumpyBand.high && num(v.untilLoss.jumpyBand.high.minWidthPct, 0.1, 10) && v.untilLoss.jumpyBand.high.minWidthPct > v.untilLoss.jumpyBand.minWidthPct && v.untilLoss.jumpyBand.high.minWidthPct < v.untilLoss.jumpyBand.maxWidthPct && num(v.untilLoss.jumpyBand.high.cents, 1, 5000))))) && (v.untilLoss.wildTest === undefined || (v.untilLoss.wildTest && typeof v.untilLoss.wildTest.since === "string" && Number.isFinite(Date.parse(v.untilLoss.wildTest.since)) && num(v.untilLoss.wildTest.cents, 1, 25000))) && (v.untilLoss.nearCalm === undefined || (v.untilLoss.nearCalm && num(v.untilLoss.nearCalm.minWidthPct, 0.1, 10) && num(v.untilLoss.nearCalm.maxWidthPct, 0.1, 10) && v.untilLoss.nearCalm.minWidthPct < v.untilLoss.nearCalm.maxWidthPct && num(v.untilLoss.nearCalm.cents, 1, 15000) && (v.untilLoss.nearCalm.test === undefined || (v.untilLoss.nearCalm.test && typeof v.untilLoss.nearCalm.test.since === "string" && Number.isFinite(Date.parse(v.untilLoss.nearCalm.test.since)) && num(v.untilLoss.nearCalm.test.cents, 1, 25000))))) && (v.untilLoss.calmRaise === undefined || validCalmRaise(v.untilLoss.calmRaise)) && (v.untilLoss.grow === undefined || validGrow(v.untilLoss.grow)) && (v.untilLoss.sweetSpot === undefined || validSweetSpot(v.untilLoss.sweetSpot)) && (v.untilLoss.balanceShare === undefined || validBalanceShare(v.untilLoss.balanceShare)))) return null;
  if (v.preBuy !== undefined && !validPreBuy(v.preBuy)) return null;
  if (v.oneBet !== undefined && !(v.oneBet && num(v.oneBet.cents, 1, 15000) && typeof v.oneBet.close === "string" && Number.isFinite(Date.parse(v.oneBet.close)))) return null;
  if (v.trial !== undefined && !(v.trial && num(v.trial.maxBetCents, 1, 100) && typeof v.trial.until === "string" && Number.isFinite(Date.parse(v.trial.until)))) return null;
  return v as HourlyFav;
}

export function validPreBuy(p: unknown): p is PreBuy {
  const num = (x: unknown, lo: number, hi: number) => typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi;
  const x = p as Partial<PreBuy> | null;
  return !!x && typeof x === "object" && (x.mode === "watch" || x.mode === "act") && num(x.maxDropCents, 1, 20) && num(x.minEdgeCents, 0, 50) && num(x.smallCents, 1, 5000);
}

/** Near-close favourite trial (the user, Nov 30 9:20 AM PT: "Gold, oil and silver should also be tied to a live test right
 * now"; research replay: WTI 15-minute, side at 90-95% with 3 min left, held to settle, 33 of 33, +6.8c per $1, halves
 * +7.2 / +6.5; gold had nothing positive). Kalshi prices only (no spot feed), flat betCents, one per market, until `until`. */
export type CloseFav = { series: string[]; until: string; loCents: number; hiCents: number; minLeft: number; maxLeft: number; betCents: number; /** Extra timings side by side, each its own trade per market (disjoint, 20-900 s). */ windows?: { minLeft: number; maxLeft: number }[]; /** A price range inside lo-hi not to buy (inclusive; Dec 1: the underdog test's losing 5-10% range). */ skip?: { loCents: number; hiCents: number }; /** A time-boxed bet size that replaces betCents until `until` (Dec 2 6:05 AM PT, the user: research at $0.50 for the next hour). */ trial?: { betCents: number; until: string }; /** false: no price-trend coin-flip (Dec 2 1:46 PM PT: the last-seconds longshot test skipped every longshot whose price had just fallen, i.e. half its candidates). */ trend?: boolean; /** Buy only a favourite whose price a minute ago was already this high or more (Dec 3 study: 97%+ that was 95%+ a minute earlier won 99.6% of 1,214; ones that had just jumped lost far more). Unknown earlier price: no buy. */ stableMinCents?: number; /** Dec 3 10:40 AM PT (the user: "raise the bet to $1 the moment we have 3 losses in a row lower it to $0.01"): after `losses` losses in a row (this entry's trades since `since`), bet betCents instead. */ lossDrop?: { losses: number; betCents: number; since: string }; /** Bet sizes tried in turn, one per attempt (Dec 3: measure which sizes fill). Replaces betCents; lossDrop still wins. */ sizeLadder?: number[] };

export function closeFavConfig(raw: unknown): CloseFav | null {
  const v = raw as Partial<CloseFav> | null | undefined;
  if (!v || typeof v !== "object") return null;
  const num = (x: unknown, lo: number, hi: number) => typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi;
  if (!Array.isArray(v.series) || v.series.length < 1 || !v.series.every((x) => typeof x === "string" && /^[A-Z][A-Z0-9]{2,30}$/.test(x))) return null;
  if (typeof v.until !== "string" || !Number.isFinite(Date.parse(v.until))) return null;
  // 1-99 (Nov 30 6:35 PM PT: the underdog test buys the 5-10% side, the user: "Yes start it").
  // From 0.1 (Dec 2 2:20 PM PT, the user: the longshot test buys sub-1% sides; Kalshi quotes 0.1c steps).
  // hiCents to 99.9 (Dec 3: the steady-favourite test buys 97-99.9% sides; Kalshi quotes 0.1c steps on these markets).
  if (!num(v.loCents, 0.1, 99) || !num(v.hiCents, 1, 99.9) || v.loCents! > v.hiCents!) return null;
  // From 3 s (Dec 2 10:40 AM PT: the last-seconds longshot test buys with 5-35 s left).
  if (!num(v.minLeft, 3, 900) || !num(v.maxLeft, 3, 900) || v.minLeft! > v.maxLeft!) return null;
  if (!num(v.betCents, 1, 200)) return null;
  if (v.trial !== undefined && !(v.trial && num(v.trial.betCents, 1, 100) && typeof v.trial.until === "string" && Number.isFinite(Date.parse(v.trial.until)))) return null;
  if (v.trend !== undefined && typeof v.trend !== "boolean") return null;
  if (v.stableMinCents !== undefined && !num(v.stableMinCents, 1, 99.9)) return null;
  if (v.sizeLadder !== undefined && !(Array.isArray(v.sizeLadder) && v.sizeLadder.length >= 1 && v.sizeLadder.length <= 10 && v.sizeLadder.every((c: unknown) => num(c, 1, 100)))) return null;
  if (v.lossDrop !== undefined && !(v.lossDrop && num(v.lossDrop.losses, 1, 20) && num(v.lossDrop.betCents, 0, 100) && typeof v.lossDrop.since === "string" && Number.isFinite(Date.parse(v.lossDrop.since)))) return null;
  if (v.skip !== undefined && !(v.skip && num(v.skip.loCents, 1, 99) && num(v.skip.hiCents, 1, 99) && v.skip.loCents <= v.skip.hiCents)) return null;
  if (v.windows !== undefined) {
    if (!Array.isArray(v.windows) || v.windows.length > 6 || !v.windows.every((w) => w && num(w.minLeft, 3, 900) && num(w.maxLeft, 3, 900) && w.minLeft < w.maxLeft)) return null;
    const ws = [...v.windows].sort((a, b) => a.minLeft - b.minLeft);
    if (ws.some((w, i) => i > 0 && w.minLeft <= ws[i - 1]!.maxLeft)) return null; // must not overlap
  }
  return v as CloseFav;
}

/** The 1-cent model-edge (confidence) test (Dec 2 9:50 AM PT, the user: "apply a new confidence algorithm ... as we do bet
 * low $0.01"): minLeft-maxLeft s before an hourly close, the side whose volatility-model chance beats its price by minEdge+
 * points, priced loCents-hiCents, betCents (1-2 cents), once per series per hour, held to the close. Never the money-maker's
 * series (KXBTCD): its trades there would count toward the money-maker's level and caps. */
export type ModelEdge = { series: string[]; until: string; minLeft: number; maxLeft: number; loCents: number; hiCents: number; minEdge: number; betCents: number };

export function modelEdgeConfig(raw: unknown): ModelEdge | null {
  const v = raw as Partial<ModelEdge> | null | undefined;
  if (!v || typeof v !== "object") return null;
  const num = (x: unknown, lo: number, hi: number) => typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi;
  if (!Array.isArray(v.series) || !v.series.length || !v.series.every((s) => typeof s === "string" && /^KX[A-Z]+D$/.test(s) && s !== "KXBTCD")) return null;
  if (typeof v.until !== "string" || !Number.isFinite(Date.parse(v.until))) return null;
  if (!num(v.minLeft, 60, 3000) || !num(v.maxLeft, 60, 3000) || v.minLeft! > v.maxLeft!) return null;
  if (!num(v.loCents, 1, 99) || !num(v.hiCents, 1, 99) || v.loCents! > v.hiCents!) return null;
  if (!num(v.minEdge, 0.5, 50) || !num(v.betCents, 1, 2)) return null;
  return v as ModelEdge;
}

/** Paper-only research (RULES.paperResearch): true when this buy must not reach Kalshi. Only the money-maker ("hfav") buys for real. */
/** Tags of auto-promoted paper rules (src/lib/loose15.ts PROMOTABLE): they trade for real once promoted. */
const PROMOTED_TAGS = new Set(["early50", "eth_early50", "eth_mid65", "eth_fav55", "eth_late55", "hype_mid50", "hype_mid60", "hype_late50", "hype_early55", "bnb_late65", "bnb_late50", "bnb_fav85", "doge_late60", "doge_mid50", "xrp_late60", "sol_early50", "sol_late60", "zec_mid50", "fav72", "hourfav", "btc7380"]);
export function paperOnly(order: { action: string }, tag?: string, rules: Pick<Rules, "paperResearch"> = RULES): boolean {
  return !!rules.paperResearch && order.action === "buy" && tag !== "hfav" && tag !== "live15" && tag !== "loose15" && tag !== "band55" && tag !== "hourly70" && tag !== "late60" && tag !== "fav80" && !PROMOTED_TAGS.has(tag ?? "");
}

/** The live-test cap (cents) for a 15-minute buy on this coin right now (RULES.liveResearch), or null when the test doesn't cover it. */
export function liveResearchCents(coin: string, nowMs: number, rules: Pick<Rules, "liveResearch"> = RULES): number | null {
  const lr = rules.liveResearch;
  if (!lr || nowMs >= Date.parse(lr.until) || !lr.coins.includes(coin.toUpperCase())) return null;
  return lr.maxBetCents;
}
