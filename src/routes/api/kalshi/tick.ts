import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import {
  candleInfo,
  choose,
  coinbaseSpotSigma,
  decide,
  describe,
  place,
  position,
  positions,
  recentDrift,
  moveOver,
  moveSince,
  zecSpot,
  HARD_MAX_STAKE_CENTS,
  isTrialTicker,
  trialCoinsStillOn,
  type Candidate,
  type Position,
} from "@/lib/apitrade";
import { balanceCents, bestBidSince, cryptoSpendableCents, COINS, credentialsFromEnv, fundCryptoShard, windowOpenMid, previousEfficiency, previousWinner, currentMarket, currentHourlyMarket, kalshi, kalshiCalls, liveQuote, ZEC_15M_SERIES, type Coin, type ZecMarket } from "@/lib/kalshi";
import { liveResearchCents, paperOnly, RULES } from "@/lib/rules";
import { hourlyTest, hourlyFavStep, hourlyFavSellEarly, untilLossLookbackDays, isHourlyFavPosition, closeFavStep, isCloseFavPosition, mergeTrades, modelEdgeStep, isModelEdgePosition } from "@/lib/hourly";
import { fadeTest, isFadePosition } from "@/lib/fade";
import { type TestCfg, PROMO_FLAT_FROM, FLAT_STEP_IDS, ALL_RULES_DAY_STOP, allRulesDayStop, dayRoomCents, dayStopProfitCents, roundOf, BAND55, FAV80, LATE60, looseTest, pacificMidnightSec, PAPER_ONLY, PROMOTABLE, promotedCfg, HOURFAV_ID, hourfavCfg, BTC7380_ID, btc7380Cfg, BOT_LIVE, LATE50_ID, allRulesDayStopOff, REAL_MONEY_OFF, REAL_MONEY_OFF_LINE, STRICT_TEST } from "@/lib/loose15";
import { hourly70Step, isHourly70Position } from "@/lib/hourly70";
import { loadCutTimers, saveCutTimers } from "@/lib/cuttimer";
import { bounceBetCents, breaker, breakerState, noteOrder, sellWithinHeld, withinSizeCap } from "@/lib/guards";
import { record } from "@/lib/activity";
import { dayLedger, drawdownFrom, recentTrades, type Trade } from "@/lib/ledger";
import { autoLevelRules, boostClimbFraction, highLevelFraction } from "@/lib/guards";
import { coinLine, coinName, headline, remember } from "@/lib/thinking";
import { cancelAllResting, cancelResting, makerBuyState, placeMakerBuy, placeResting, planResting, restingOrders, stillHeld } from "@/lib/resting";

// One step of an API trading run, called by Edart about once a second.
// Every coin in COINS is looked at: a held position is managed first;
// otherwise, while buying is allowed, the coin with the best buy is traded,
// and the first coin (ZEC) is shown when nothing is worth buying.
// The order the model decides on is placed in either mode: "watch" used to
// wait for the user's approval, and the user asked for none. Limits are
// checked on every order.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, x-edart-token",
};
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store" } });

const Body = z.object({
  stakeCents: z.number().int().min(1).max(HARD_MAX_STAKE_CENTS),
  maxTradesPerDay: z.number().int().min(0).max(1000),
  maxSpentCentsPerDay: z.number().int().min(0).max(1_000_000),
  /** Start of the user's day, Unix seconds: today's buys count from here. */
  daySinceSec: z.number().int().min(0),
  mode: z.enum(["watch", "trade"]),
  approve: z.object({ ticker: z.string(), outcome: z.enum(["yes", "no"]), action: z.enum(["buy", "sell"]) }).optional(),
  /** The owner's one-tap money-maker size for the hour closing at closeSec (Supabase timer only; read from monemetrics.bet_override). */
  betOverride: z.object({ closeSec: z.number().int().min(0), cents: z.number().int().min(100).max(20000) }).optional(),
  /** Recent money-maker hours' ladder widths by event ticker (Supabase timer only, around :45; from public.hourly_log): lets the
   * calm raise count live wins in its width band. */
  hourWidths: z.record(z.string().max(40), z.number().min(0).max(100)).optional(),
  /** Paper rules promoted to a live $0.25 test (Supabase timer only; monemetrics.rule_promotions): rule id -> live since (ms). */
  promoted: z.record(z.string().max(40), z.number().int().min(0)).optional(),
  /** The side each promoted rule's paper account took in each open round (monemetrics.paper_live_picks): rule id -> ticker -> side. */
  paperPicks: z.record(z.string().max(40), z.record(z.string().max(80), z.enum(["yes", "no"]))).optional(),
  /** Each open HYPE round's coin price in the tick log 60 s ago (monemetrics.tick_body): ticker -> price. HYPE Late50's own
   * picks compare with it, as paper does. */
  spotThen: z.record(z.string().max(80), z.number().positive()).optional(),
  btcOpen: z.record(z.string().max(80), z.object({ spot: z.number(), skip: z.boolean() })).optional(),
  hourfavPaper: z.object({ ms: z.number(), bets: z.array(z.object({ ticker: z.string().nullish(), placedAt: z.string().nullish(), closeTime: z.string().nullish(), result: z.string().nullish(), priceCents: z.number().nullish() })).max(200) }).optional(),
  late50Paper: z.object({ ms: z.number(), bets: z.array(z.object({ result: z.string().nullish(), profitCents: z.number().nullish(), stakeCents: z.number().nullish(), closeTime: z.string().nullish() })).max(200) }).optional(),
});

function safeEqual(a: string, b: string) {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i % (x.length || 1)] ?? 0) ^ (y[i % (y.length || 1)] ?? 0);
  return diff === 0 && x.length > 0;
}

const message = (e: unknown) => (e instanceof Error ? e.message : "unknown error");

/**
 * A held trade's best bid since its latest buy, for judging it live (the
 * rules' lockGain). The buy time comes from Kalshi's fills (a buy of NO is
 * book side "ask"); the best bid from the market's one-minute candles.
 */
const boughtAt = new Map<string, number>();

async function peakBid(
  creds: NonNullable<ReturnType<typeof credentialsFromEnv>>,
  coin: Coin,
  ticker: string,
  pos: Position,
): Promise<{ peak: number | null; heldSeconds: number | null } | null> {
  if (!(RULES.lockGain || RULES.maxHoldSeconds) || pos.side === "none" || !(RULES.bounce || RULES.manualMode)) return null;
  // The buy time of the position held doesn't change: reuse it (keyed by the
  // position itself, so a new or topped-up position looks it up again).
  const key = `${ticker}|${pos.side}|${pos.contracts}|${Math.round(pos.entryCents * 100)}`;
  const known = boughtAt.get(key);
  if (known !== undefined) {
    const peak = RULES.lockGain ? await bestBidSince(coin.series, ticker, pos.side, known / 1000).catch(() => null) : null;
    return { peak, heldSeconds: (Date.now() - known) / 1000 };
  }
  try {
    const r = await kalshi<{ fills?: { created_time?: string; outcome_side?: string; book_side?: string }[] }>(
      creds,
      "GET",
      `/portfolio/fills?ticker=${encodeURIComponent(ticker)}&limit=100`,
    );
    const outcome = pos.side === "up" ? "yes" : "no";
    const buys = (r.fills ?? []).filter(
      (f) => f.outcome_side === outcome && f.book_side === (outcome === "yes" ? "bid" : "ask") && f.created_time,
    );
    if (buys.length === 0) return null;
    const last = Math.max(...buys.map((f) => Date.parse(f.created_time!)));
    if (boughtAt.size > 50) boughtAt.clear();
    boughtAt.set(key, last);
    const peak = RULES.lockGain ? await bestBidSince(coin.series, ticker, pos.side, last / 1000).catch(() => null) : null;
    return { peak, heldSeconds: (Date.now() - last) / 1000 };
  } catch {
    return null;
  }
}
const FLAT: Position = { side: "none", contracts: 0, entryCents: 0 };

async function spotSigma(coin: Coin): Promise<{ spot: number; sigma: number | null; drift: number; driftKnown: boolean; move5: number | null; move1: number | null; range1: number | null }> {
  if (coin.series === ZEC_15M_SERIES) {
    const [spot, info] = await Promise.all([zecSpot(), candleInfo(coin.coinbase)]);
    return { spot, sigma: info.sigma, drift: recentDrift(spot, info.closes, RULES.trendMinutes), move5: moveOver(spot, info.closes, 5), move1: moveSince(spot, info.closes, 1), range1: null, driftKnown: info.closes.length > 0 };
  }
  return coinbaseSpotSigma(coin.coinbase);
}

export const Route = createFileRoute("/api/kalshi/tick")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      POST: async ({ request }) => {
        // The Mac app's key, or the server timer's own key (a separate secret,
        // so it can be replaced without touching the app).
        const expected = process.env["EDART_APP_TOKEN"];
        const runnerKey = process.env["EDART_RUNNER_TOKEN"];
        const token = request.headers.get("x-edart-token") ?? "";
        const fromApp = !!expected && safeEqual(token, expected);
        const fromRunner = !!runnerKey && runnerKey.length >= 32 && safeEqual(token, runnerKey);
        if (!fromApp && !fromRunner) return json({ error: "unauthorized" }, 401);
        const creds = credentialsFromEnv();
        if (!creds) return json({ error: "The Kalshi API key isn't set up on the backend." }, 500);

        let raw: unknown;
        try {
          raw = await request.json();
        } catch {
          return json({ error: "invalid json" }, 400);
        }
        const parsed = Body.safeParse(raw);
        if (!parsed.success) return json({ error: "invalid input", issues: parsed.error.issues }, 400);
        const body = parsed.data;
        kalshiCalls.clear();
        const calls = () => Object.fromEntries(kalshiCalls);

        try {
          // The user asked for bets up to $10 whatever the app's amount per
          // buy says (the installed app can't be set above $5): Kelly sizing
          // picks the bet, up to the hard cap. The app's daily limits apply,
          // except while the bounce setup trades: it makes many small, quick
          // trades (100 buys ran out in about an hour on 2026-11-27 and it
          // stopped for the night), and its guard is the rules' daily loss
          // limit (a share of the balance) instead of a count of buys.
          const bounceTrading = !RULES.manualMode && RULES.bounce !== null;
          const limits = {
            ...body,
            stakeCents: HARD_MAX_STAKE_CENTS,
            ...(bounceTrading ? { maxTradesPerDay: 1_000_000, maxSpentCentsPerDay: 1_000_000_000 } : {}),
          };
          const now = Date.now();
          // One-off hourly Bitcoin test (the user's request, Nov 28 evening): runs only inside its fixed window, never blocks the bot.
          const hourlyP = fromRunner ? hourlyTest(creds, now).catch((e: unknown) => ({ verdict: `hourly test error: ${message(e)}` })) : Promise.resolve(null);
          // Hourly favourite trial (rules.json hourlyFav): NO at 90-95% about 15 min before a Bitcoin hourly close, capped, held to the close.
          const FAV = RULES.hourlyFav ?? null;
          // Cash on another Kalshi shard can't pay for crypto orders: move it over first (the server timer only).
          let funding: string | null = null;
          if (fromRunner) {
            try {
              const moved = await fundCryptoShard(creds, Date.now(), breakerState(breaker, Date.now()).tryFix);
              if (moved) funding = `moved ${moved.map((m) => `$${(m.cents / 100).toFixed(2)} from shard ${m.from} to shard ${m.to}`).join(", ")}`;
            } catch (e) {
              funding = `couldn't move cash to the crypto shard: ${e instanceof Error ? e.message : String(e)}`;
            }
          }
          // Trial coins (bounce.trialCoins) are looked at only during the trial and 20 minutes after it (to finish any
          // trade still open), so they cost no market reads otherwise.
          const tcr = RULES.bounce?.trialCoins;
          const LOOKED = COINS.filter((c) => !tcr || !tcr.coins.includes(c.coin) || now < Date.parse(tcr.until) + 20 * 60_000);
          // Trial trades (and the hourly favourite trial's, any KXBTCD) stay out of the main bot's streaks and levels.
          const trialT = (ticker: string) => isTrialTicker(RULES.bounce, ticker) || (!!FAV && ticker.startsWith(`${FAV.series}-`));
          // Hourly coins look at the strike already held (so it's always managed), else the one nearest 68c.
          const heldP = positions(creds);
          const marketFor = (c: Coin) =>
            c.hourly ? heldP.then((h) => currentHourlyMarket(c.series, [...h].find(([t, p]) => t.startsWith(`${c.series}-`) && !isHourlyFavPosition(FAV, t, p) && !isHourly70Position(t, p))?.[0] ?? null, now)) : currentMarket(c.series, now);
          const [found, held, balance, ledger] = await Promise.all([
            Promise.all(LOOKED.map((c) => marketFor(c).catch((e: unknown) => (e instanceof Error ? e : new Error(String(e)))))),
            heldP,
            balanceCents(creds),
            dayLedger(creds, body.daySinceSec),
          ]);
          // The overall safety stop (the rules' drawdownStop): no new buys once
          // trading has fallen that far below its best point. Sales go on.
          let blocked: string | null = null;
          if (RULES.drawdownStop) {
            try {
              const from = RULES.drawdownStop.since ? Date.parse(RULES.drawdownStop.since) : 0;
              const dd = drawdownFrom((await recentTrades(creds, RULES.drawdownStop.days)).filter((t) => Date.parse(t.closedAt) >= from), balance);
              if (dd.share >= RULES.drawdownStop.fraction)
                blocked = `safety stop: trading is down $${(dd.dropCents / 100).toFixed(2)} (${Math.round(dd.share * 100)}% of the account) from its best point in ${RULES.drawdownStop.days} days; no new buys until the user says so`;
            } catch {
              // Kalshi didn't answer: the daily loss limit still applies; try again next step.
            }
          }
          // The balance floor (the user's: keep the $25 they borrowed): no new buys once cash plus open positions'
          // cost is under the floor. Sales and loss cuts go on; buys resume by themselves once it's back above.
          let aboveFloor = true;
          // Dec 24, 2026 (the owner: "let's not put real $ in until we start to win again"): every buy is off (loose15.ts REAL_MONEY_OFF).
          if (!blocked && REAL_MONEY_OFF) blocked = REAL_MONEY_OFF_LINE;
          if (!blocked && RULES.balanceFloor) {
            const heldCents = [...held.values()].reduce((s, p) => s + (p.costCents ?? p.contracts * p.entryCents), 0);
            if (balance + heldCents < RULES.balanceFloor.cents) aboveFloor = false;
            if (!aboveFloor)
              blocked = `balance floor: cash plus open positions is $${((balance + heldCents) / 100).toFixed(2)}, under the $${(RULES.balanceFloor.cents / 100).toFixed(2)} floor that protects the user's money; no new buys until it's back above`;
          }
          // The day stop across all rules (loose15.ts allRulesDayStop): no new buys once today is down 20% of the day's start.
          // dayRoom (loose15.ts dayRoomCents): what can still be put at risk today, open bets counted as lost.
          const dayRoom = { cents: Infinity };
          if (!blocked && !allRulesDayStopOff(Date.now())) {
            const heldNow = [...held.values()].reduce((s, p) => s + (p.costCents ?? p.contracts * p.entryCents), 0);
            const dayP = dayStopProfitCents(ledger.trades, pacificMidnightSec(Date.now()));
            dayRoom.cents = dayRoomCents(dayP, balance + heldNow, heldNow);
            if (allRulesDayStop(dayP, balance + heldNow))
              blocked = `day stop: today is down $${(-dayP / 100).toFixed(2)}, ${Math.round(ALL_RULES_DAY_STOP * 100)}% or more of the day's start; no new buys until midnight Las Vegas time`;
          }
          // The one-hour fade test's positions (cheap sides, under 50c) are held to the close: the main bot leaves them alone.
          const fadeHeld = new Set<string>();
          for (const [t, p] of held) if (isFadePosition(p.entryCents, now)) { fadeHeld.add(t); held.delete(t); }
          // The hourly favourite trial's positions are held to the close too (sell-early test for a week: a $100 bet is sold if its bid falls to 70%) (and don't count as the hourly trial's strike).
          const held0 = [...held]; // before the favourite trial's positions are set aside (its one-a-hour check reads them)
          for (const [t, p] of held) if (isHourlyFavPosition(FAV, t, p)) held.delete(t);
          // The Hourly70 live test's positions (KXBTCD at 60-80%) are held to the close: the main bot leaves them alone.
          for (const [t, p] of held) if (isHourly70Position(t, p)) held.delete(t);
          const cfAll = [RULES.closeFav, ...(RULES.closeFavExtra ?? [])];
          for (const [t, p] of held) if (cfAll.some((c) => isCloseFavPosition(c, t, p))) held.delete(t);
          // The 1-cent model-edge test's positions are held to the close: the main bot leaves them alone.
          for (const [t, p] of held) if (isModelEdgePosition(RULES.modelEdge, t, p)) held.delete(t);
          const medgeP = fromRunner
            ? modelEdgeStep(creds, now, RULES.modelEdge, { blocked }).catch((e: unknown) => ["model-edge error: " + message(e)])
            : Promise.resolve(null);
          const cfavP = fromRunner
            ? Promise.all(cfAll.map((c) => closeFavStep(creds, now, c, { blocked, held: [...held0], trades: ledger.trades }).catch((e: unknown) => ["close favourite error: " + message(e)]))).then((r) => { const f = r.flatMap((x) => x ?? []); return f.length ? f : null; })
            : Promise.resolve(null);
          // Sell-early test (a week from Dec 14): a $100 money-maker bet whose bid falls to 70% is sold instead of held.
          const sellEarlyP = fromRunner
            ? hourlyFavSellEarly(creds, now, FAV, held0).catch((e: unknown) => `sell-early test error: ${message(e)}`)
            : Promise.resolve(null);
          // Dec 18 8:35 PM PT (the owner: "remove bets that are down"): the money-maker's buys are off real money (103 live
          // bets since Dec 12: 90.3% won against a 92.7% break-even, -$313). Its whole :45 step is off; its pick is paper traded in the
          // app server (ios/server/monemetrics-app, paper rule money_maker) since Dec 19, 2026.
          // Dec 20, 2026 7:10 AM PT (the owner: "Put it back and yeah with the rule"): back on, 93-95% only, $5 step-up ladder (src/lib/hourly.ts moneyMakerLadder).
          // Dec 20, 2026 7:25 AM PT (the owner: "Bitcoin, BNB, DOGE"): the hourly money-maker back to paper only.
          const MONEY_MAKER_LIVE = false;
          const favP = fromRunner && MONEY_MAKER_LIVE
            ? recentTrades(creds, FAV ? untilLossLookbackDays(FAV, Date.now(), RULES.drawdownStop?.days ?? 7) : RULES.drawdownStop?.days ?? 7).catch(() => [] as Trade[]).then((recent) => hourlyFavStep(creds, now, FAV, { balanceCents: cryptoSpendableCents(balance), trades: mergeTrades(recent, ledger.trades).filter((t) => !isHourly70Position(t.ticker, { side: "yes", entryCents: t.boughtAtCents })), blocked, held: [...held0], override: fromRunner ? body.betOverride ?? null : null, widths: fromRunner ? body.hourWidths ?? null : null })).catch((e: unknown) => ({ verdict: `hourly favourite error: ${message(e)}` }))
            : Promise.resolve(null);
          // Loss-cut grace timers survive between steps (each step may run on a fresh server instance).
          const timerKeys = [...held].flatMap(([t, p]) => { const k = `${t}|${p.side}|${p.contracts}|${Math.round(p.entryCents * 100)}`; return [k, `${k}|held`]; });
          await loadCutTimers(timerKeys).catch(() => undefined);
          // The refusal breaker: after many Kalshi refusals in a row, no new buys for a while.
          if (!blocked && fromRunner) blocked = breakerState(breaker, Date.now()).blocked;
          // Dec 22, 2026 (the owner: "Let paper decide if 4pm happens at a small bet size"): with only the 20% day stop in
          // the way (no breaker, above the floor), Hour fav may still place $0.25 bets while paper is ahead (loose15.ts).
          // Dec 24, 2026 (the owner: "switch to the stricter test"): with real money off elsewhere, the 15-minute rules may still
          // buy ($0.25) once they pass the stricter paper test (loose15.ts STRICT_TEST, checked inside looseTest).
          const strictOnly = blocked === REAL_MONEY_OFF_LINE && STRICT_TEST;
          const hfSmall = !!blocked && blocked.startsWith("day stop:") && !(fromRunner && breakerState(breaker, Date.now()).blocked);
          // Buys and spending for the daily limits, from Kalshi's own fills.
          const day = { buys: ledger.buys, spentCents: ledger.spentCents };
          const open = LOOKED.flatMap((coin, i) => {
            const m = found[i];
            return m && !(m instanceof Error) ? [{ coin, market: m as ZecMarket }] : [];
          });
          if (open.length === 0) {
            // Every lookup failed: say so (the app shows it as a problem and
            // tries again) instead of claiming no market is open.
            const failed = found.find((m): m is Error => m instanceof Error);
            if (failed) {
              record({ coin: null, ticker: null, secondsLeft: null, verdict: null, order: null, placed: null, problem: failed.message });
              return json({ error: `Kalshi's market list didn't answer (${failed.message})` }, 502);
            }
            // Between markets: the next one opens on the quarter hour, so
            // look again in two seconds rather than missing its start.
            return json({ line: "📊 Between markets: the next 15-minute market opens in a moment.", nextLookMs: 2000 });
          }

          // Whether the latest closed trade in each market lost (no re-buy after a loss).
          const lostHere = (ticker: string): boolean => {
            const here = ledger.trades.filter((t) => t.ticker === ticker).sort((a, b) => a.closedAt.localeCompare(b.closedAt));
            const last = here[here.length - 1];
            return !!last && last.profitCents < -0.5;
          };
          // Follow the leader (bounce.followLeader): in each window and side, a coin
          // already held or closed there leads; others may join only once the
          // leader has been held waitSeconds and its bid is at or above its price.
          const windowOf = (ticker: string) => ticker.split("-")[1] ?? ticker;
          const leaders = new Map<string, { heldSeconds: number; bid: number | null; entry: number; lost: boolean; coin: string }>();
          if (RULES.bounce?.followLeader) {
            for (const { coin, market } of open) {
              const pos = held.get(market.ticker);
              if (!pos || pos.side === "none" || trialT(market.ticker)) continue;
              const pk = await peakBid(creds, coin, market.ticker, pos).catch(() => null);
              const key = `${windowOf(market.ticker)}|${pos.side}`;
              const lead = { heldSeconds: pk?.heldSeconds ?? 0, bid: pos.side === "up" ? market.upBid : market.downBid, entry: pos.entryCents, lost: false, coin: coin.coin };
              const was = leaders.get(key);
              if (!was || lead.heldSeconds > was.heldSeconds) leaders.set(key, lead);
            }
            for (const t of ledger.trades) {
              if (trialT(t.ticker)) continue;
              const key = `${windowOf(t.ticker)}|${t.side}`;
              if (t.profitCents < -0.5 && !leaders.has(key)) leaders.set(key, { heldSeconds: 0, bid: null, entry: 0, lost: true, coin: t.ticker.replace(/^KX|15M-.*$/g, "") });
            }
          }
          const follow = (ticker: string): { up: string | null; down: string | null } => {
            const one = (side: "up" | "down"): string | null => {
              if (!RULES.bounce?.followLeader || held.has(ticker)) return null;
              const l = leaders.get(`${windowOf(ticker)}|${side}`);
              if (!l) return null;
              const name = side === "up" ? "Up" : "Down";
              if (l.lost) return `${l.coin} ${name} already lost in this window; not following it`;
              if (l.heldSeconds < RULES.bounce.followLeader.waitSeconds) return `waiting to see ${l.coin} ${name} hold before following (${Math.round(l.heldSeconds)}s of ${RULES.bounce.followLeader.waitSeconds}s)`;
              if (l.bid === null || l.bid < l.entry) return `${l.coin} ${name} is below its price (${l.bid ?? "?"}¢ < ${Math.round(l.entry)}¢); not following`;
              return null;
            };
            return { up: one("up"), down: one("down") };
          };
          // Where each market's window opened (the don't-chase rule), by ticker.
          const openUp = new Map<string, number | null>();
          // Coin cooldown (bounce.coinCooldown): coins whose recent trades lost money sit out.
          const coldCoins = new Map<string, string>();
          if (RULES.bounce?.coinCooldown) {
            const cc = RULES.bounce.coinCooldown;
            try {
              const recent = await recentTrades(creds, RULES.drawdownStop?.days ?? 1);
              const since = Date.now() - cc.hours * 3_600_000;
              const byCoin = new Map<string, { n: number; cents: number }>();
              for (const t of recent) {
                if (Date.parse(t.openedAt) < since) continue;
                const c = t.ticker.replace(/^KX/, "").replace(/15M-.*$/, "");
                const s = byCoin.get(c) ?? { n: 0, cents: 0 };
                s.n++;
                s.cents += t.profitCents;
                byCoin.set(c, s);
              }
              for (const [c, s] of byCoin)
                if (s.n >= cc.minTrades && s.cents < 0) coldCoins.set(c, `${c} is down ${(-s.cents).toFixed(0)}¢ over its last ${s.n} trades in ${cc.hours} h; sitting out`);
            } catch {
              // Kalshi didn't answer: no cooldown this step.
            }
          }
          // The bet level from the last trades (bounce.autoLevel): no deploy needed to step up or down.
          let R = RULES;
          let autoLevel: number | null = null;
          if (RULES.bounce?.autoLevel) {
            try {
              const recent = (await recentTrades(creds, RULES.drawdownStop?.days ?? 1)).filter((t) => !trialT(t.ticker));
              const al = autoLevelRules(RULES, recent);
              R = al.rules;
              autoLevel = al.level;
              // High-confidence buys step up only on high-confidence results (bounce.confidence.highLevel).
              const hf = highLevelFraction(R, recent);
              if (hf !== null && R.bounce) R = { ...R, bounce: { ...R.bounce, highBetFraction: hf } };
              // Morning climb: this window's high results set the size (null = no climb / a loss ended it).
              if (R.boostHours?.climb) R = { ...R, boostHours: { ...R.boostHours, climbFraction: boostClimbFraction(R, recent) } };
            } catch {
              // Kalshi didn't answer: the rules file's level this step.
            }
          }
          // Trial auto-drop: a trial group losing money over enough trades stops buying (it is still looked at, so an
          // open trade is finished).
          if (R.bounce?.trialCoins?.autoDrop) {
            const still = trialCoinsStillOn(R.bounce.trialCoins, ledger.trades);
            if (still.length !== R.bounce.trialCoins.coins.length) R = { ...R, bounce: { ...R.bounce, trialCoins: { ...R.bounce.trialCoins, coins: still } } };
          }
          // Losses in a row among today's closed trades (bounce.lossStreak shrinks bets right away).
          let lossStreak = 0;
          for (const t of [...ledger.trades].filter((t) => !trialT(t.ticker)).sort((a, b) => b.closedAt.localeCompare(a.closedAt))) {
            // Token bets (under 25c): a token loss doesn't count (data, not risk) but a token win ends the streak, so
            // full size comes back once the market is winning again.
            if (t.costCents < 25) { if (t.profitCents > 0.5) break; continue; }
            if (t.profitCents < -0.5) lossStreak++;
            else break;
          }
          // A potential loss (the user, Nov 29): any real-size open position 15%+ under its price paid.
          let openUnderwater = false;
          for (const { market: mk } of open) {
            const p = held.get(mk.ticker);
            if (!p || p.side === "none" || !(p.entryCents > 0) || p.contracts * p.entryCents < 25 || trialT(mk.ticker)) continue;
            const bid = p.side === "up" ? mk.upBid : mk.downBid;
            if (bid != null && bid <= p.entryCents * 0.85) openUnderwater = true;
          }
          // Signal A (the coin's own 5-minute move) and signal B (the previous window's efficiency), by ticker.
          const move5 = new Map<string, number | null>();
          const move1 = new Map<string, number | null>();
          const range1 = new Map<string, number | null>();
          const driftKnown = new Map<string, boolean>();
          const b = RULES.bounce;
          const inBand = (ask: number | null | undefined) => b != null && typeof ask === "number" && ask >= b.fromCents && ask <= b.toCents;
          const candleWorth = (m: { secondsLeft: number; upAsk?: number | null; downAsk?: number | null }) =>
            b != null &&
            (inBand(m.upAsk) || inBand(m.downAsk)) &&
            ((m.secondsLeft >= b.minSecondsLeft && (b.maxSecondsLeft == null || m.secondsLeft <= b.maxSecondsLeft)) ||
              // Medium-confidence early buys need the previous window's result in their own minutes.
              (b.confidence?.medium != null && m.secondsLeft >= b.confidence.medium.minSecondsLeft && m.secondsLeft <= b.confidence.medium.maxSecondsLeft));
          const prevEff = new Map<string, number | null>();
          const prevSide = new Map<string, "up" | "down" | null>();
          // Market-wide trend (bounce.minMove5OffInTrend): how many coins moved each way in 5 minutes.
          const pre = new Map<string, Awaited<ReturnType<typeof spotSigma>>>();
          let trendCoins: { up: number; down: number } | undefined;
          const mt = RULES.bounce?.minMove5OffInTrend;
          if (mt) {
            await Promise.all(open.map(async ({ coin }) => { try { pre.set(coin.coin, await spotSigma(coin)); } catch { /* read again below */ } }));
            const moves = [...pre.entries()].filter(([c]) => !tcr?.coins.includes(c)).map(([, v]) => v.move5).filter((v): v is number => v != null);
            trendCoins = { up: moves.filter((v) => v >= mt.move).length, down: moves.filter((v) => -v >= mt.move).length };
          }
          const look = async (list: typeof open): Promise<Candidate[]> =>
            (
              await Promise.all(
                list.map(async ({ coin, market }): Promise<Candidate | null> => {
                  try {
                    const { spot, sigma, drift, move5: m5, move1: m1, range1: r1, driftKnown: dk } = pre.get(coin.coin) ?? (await spotSigma(coin));
                    move5.set(market.ticker, m5);
                    move1.set(market.ticker, m1);
                    range1.set(market.ticker, r1);
                    driftKnown.set(market.ticker, dk);
                    const pos = held.get(market.ticker) ?? FLAT;
                    const peak = await peakBid(creds, coin, market.ticker, pos);
                    // Kalshi's candle endpoint rate-limits hard (429s blocked every
                    // buy for ~3 h on Nov 28), so candles are read only when a buy
                    // could happen now: flat, in the buy minutes, a side in the band.
                    if (pos.side === "none" && candleWorth(market) && !coin.hourly) {
                      if (RULES.bounce?.maxRiseCents !== undefined)
                        openUp.set(market.ticker, await windowOpenMid(coin.series, market.ticker, market.closeTime).catch(() => null));
                      if ((RULES.bounce?.skipAfterTrend || RULES.bounce?.confidence?.medium) && openUp.get(market.ticker) != null) {
                        prevEff.set(market.ticker, await previousEfficiency(coin.series, market.closeTime).catch(() => null));
                        prevSide.set(market.ticker, previousWinner(coin.series, market.closeTime));
                      }
                    }
                    return { coin, market, spot, sigma, drift, decision: decide(market, spot, sigma, pos, balance, day, limits, coin.coin, R, drift, { dayProfitCents: ledger.profitCents, tradedHere: ledger.trades.some((t) => t.ticker === market.ticker), peakBid: peak?.peak ?? null, heldSeconds: peak?.heldSeconds ?? null, positionKey: `${market.ticker}|${pos.side}|${pos.contracts}|${Math.round(pos.entryCents * 100)}`, blocked, openUpCents: openUp.get(market.ticker) ?? null, lostHere: lostHere(market.ticker), follow: follow(market.ticker), move5: m5, move1: m1, range1: r1, driftKnown: dk, prevEfficiency: prevEff.get(market.ticker) ?? null, prevSide: prevSide.get(market.ticker) ?? null, coinCold: coldCoins.get(coin.coin) ?? null, lossStreak, openUnderwater, trendCoins }) };
                  } catch {
                    return null;
                  }
                }),
              )
            ).filter((c): c is Candidate => c !== null);

          // First the coins with a position or named by an approval: one of
          // those is acted on. Otherwise every coin while buying is allowed
          // (the best buy wins), else just the first coin, to show.
          // Several trades at once (the bounce test's maxPositions > 1): every
          // coin is looked at each step, each held trade is judged on its
          // own and new buys fill the free slots.
          const multi = !RULES.manualMode && (RULES.bounce?.maxPositions ?? 1) > 1;
          const named = multi ? open : open.filter((o) => held.has(o.market.ticker) || o.market.ticker === body.approve?.ticker);
          const candidates = await look(named);
          const pinned = candidates.filter(
            (c) => c.decision.position.side !== "none" || c.market.ticker === body.approve?.ticker,
          );
          if (pinned.length === 0 && !multi) {
            const rest = open.filter((o) => !named.includes(o));
            const buying = open[0]!.market.secondsLeft >= RULES.minEntrySeconds;
            candidates.push(...(await look(buying ? rest : rest.filter((o) => o === open[0]))));
            candidates.sort((a, b) => COINS.indexOf(a.coin) - COINS.indexOf(b.coin));
          }
          // One-hour fade test (the user's idea, Nov 28 evening): only inside its window, 1 contract, never blocks the bot.
          const fadeP = fromRunner
            ? fadeTest(creds, Date.now(), open.map((o) => ({ coin: o.coin.coin, market: o.market })), openUp, aboveFloor && !blocked?.startsWith("safety stop"), new Set([...held.keys(), ...fadeHeld])).catch((e: unknown) => [`fade test error: ${message(e)}`])
            : Promise.resolve(null);
          // Looser 15-minute live test (Dec 17): its own capped Bitcoin bets, held to the close; never blocks the bot.
          const looseP = fromRunner
            ? looseTest(creds, Date.now(), open.map((o) => ({ coin: o.coin.coin, market: o.market })), aboveFloor && (!blocked || strictOnly), new Set(held0.map(([t]) => t))).catch((e: unknown) => [`looser 15-min test error: ${message(e)}`])
            : Promise.resolve(null);
          // Band55 15-minute live test (Dec 18): $0.25 a round, $1 after its first hour while ahead; never blocks the bot.
          // Runs after the looser test (ended) so the two never place on the same round.
          const band55P = fromRunner
            ? looseP.then(() => looseTest(creds, Date.now(), open.map((o) => ({ coin: o.coin.coin, market: o.market })), aboveFloor && (!blocked || strictOnly), new Set(held0.map(([t]) => t)), BAND55)).catch((e: unknown) => [`band55 15-min test error: ${message(e)}`])
            : Promise.resolve(null);
          // Late60 and Fav80 15-minute live tests (Dec 18 12:10 PM PT, $0.25 a round), after Band55 so a round's buys never
          // race; they may join a round another rule holds only on the same side. Never block the bot.
          const sidesHeld = new Set(held0.filter(([, p]) => p.side !== "none").map(([t, p]) => `${t}|${p.side === "up" ? "yes" : "no"}`));
          const heldCounts = new Map(held0.filter(([, p]) => p.side !== "none").map(([t, p]) => [`${t}|${p.side === "up" ? "yes" : "no"}`, p.contracts] as [string, number]));
          const late60P = fromRunner
            ? band55P.catch(() => null).then(() => looseTest(creds, Date.now(), open.map((o) => ({ coin: o.coin.coin, market: o.market })), aboveFloor && (!blocked || strictOnly), sidesHeld, LATE60, heldCounts)).catch((e: unknown) => [`late60 15-min test error: ${message(e)}`])
            : Promise.resolve(null);
          const fav80P = fromRunner
            ? late60P.catch(() => null).then(() => looseTest(creds, Date.now(), open.map((o) => ({ coin: o.coin.coin, market: o.market })), aboveFloor && (!blocked || strictOnly), sidesHeld, FAV80, heldCounts)).catch((e: unknown) => [`fav80 15-min test error: ${message(e)}`])
            : Promise.resolve(null);
          // Auto-promoted paper rules (Dec 18 1:25 PM PT, the owner: "Any that has 3 wins should automatically go live at $0.25"):
          // one after another, after Fav80, on the same terms (one bet per round, never against a held side). Never block the bot.
          // One shared tally of what rides on each 15-minute round (loose15.ts ROUND_CAP), updated as the rules buy.
          const heldByRound = new Map<string, number>();
          for (const [t, p] of held0) if (/15M-/.test(t)) heldByRound.set(roundOf(t), (heldByRound.get(roundOf(t)) ?? 0) + (p.costCents ?? p.contracts * p.entryCents));
          const roundCap = { worthCents: balance + [...held0].reduce((s, [, p]) => s + (p.costCents ?? p.contracts * p.entryCents), 0), heldByRound, dayRoom };
          // Dec 20, 2026 5:05 PM PT: SOL Late60 and BNB Late50 run on real money from the bot itself (loose15.ts BOT_LIVE),
          // picking rounds on their own rule (no timer picks); the promotion job's entry for them is ignored.
          // Dec 21, 2026 (the owner: "Yes stop those four"): a PAPER_ONLY rule never runs here either.
          const botLive = Object.entries(fromRunner ? BOT_LIVE : {}).filter(([id]) => !PAPER_ONLY.has(id)).flatMap(([id, ms]) => {
            const d = PROMOTABLE.find((x) => x.id === id);
            return d && Date.now() >= ms ? [{ ...promotedCfg(d, ms, undefined), cashCents: cryptoSpendableCents(balance), roundCap, against: id === "hype_mid60" ? body.paperPicks?.["hype_mid50"] ?? {} : undefined }] : [];
          });
          const promos = [...Object.entries(fromRunner ? body.promoted ?? {} : {}).filter(([id]) => BOT_LIVE[id] === undefined).flatMap(([id, ms]): TestCfg[] => {
            // Hour fav (Dec 20, 2026): one live rule across every coin, $0.25 flat, $3 day stop (loose15.ts HOURFAV).
            if (id === HOURFAV_ID) return [{ ...hourfavCfg(ms, body.paperPicks?.[id] ?? {}), cashCents: cryptoSpendableCents(balance), roundCap, smallMode: hfSmall, hourfavPaper: body.hourfavPaper }];
            // BTC 73-80 (Dec 21, 2026 9:40 PM PT, the owner): Bitcoin only, $0.25 flat, $3 day stop (loose15.ts BTC7380).
            if (id === BTC7380_ID) return [{ ...btc7380Cfg(ms, body.paperPicks?.[id] ?? {}), cashCents: cryptoSpendableCents(balance), roundCap, btcOpen: body.btcOpen }];
            // A flat rule bets only from its flat start (PROMO_FLAT_FROM), e.g. HYPE Mid50 and Fav80 from midnight Dec 23.
            const d = PAPER_ONLY.has(id) || Date.now() < (PROMO_FLAT_FROM[id] ?? 0) ? undefined : PROMOTABLE.find((x) => x.id === id);
            // With the timer's paperPicks (Dec 18 5:35 PM PT), each rule buys only the rounds and sides its paper copy picked.
            return d ? [{ ...promotedCfg(d, ms, body.paperPicks ? body.paperPicks[id] ?? {} : undefined), cashCents: cryptoSpendableCents(balance), roundCap, smallMode: FLAT_STEP_IDS.has(id) && hfSmall, spotThen: id === LATE50_ID ? body.spotThen : undefined, late50Paper: id === LATE50_ID ? body.late50Paper : undefined }] : [];
          }), ...botLive];
          const promoP = promos.reduce<Promise<string[]>>((prev, T) => prev.then(async (acc) => {
            const r = await looseTest(creds, Date.now(), open.map((o) => ({ coin: o.coin.coin, market: o.market })), aboveFloor && (!blocked || strictOnly || (hfSmall && (T.tag === HOURFAV_ID || (T.tag !== undefined && FLAT_STEP_IDS.has(T.tag))))), sidesHeld, T, heldCounts).catch((e: unknown) => [`${T.tag} live test error: ${message(e)}`]);
            return r ? [...acc, ...r] : acc;
          }), fav80P.catch(() => null).then(() => [] as string[]));
          // Hourly70 live test (Dec 17, $0.25 at :30 on the hourly ladder), held to the close; never blocks the bot.
          const h70P = fromRunner
            ? hourly70Step(creds, Date.now(), aboveFloor && !blocked, pacificMidnightSec(Date.now()), dayRoom).catch((e: unknown) => [`hourly70 test error: ${message(e)}`])
            : Promise.resolve(null);
          const chosen = choose(pinned.length > 0 ? pinned : candidates, body.approve?.ticker);
          if (!chosen) return json({ error: "no exchange price right now" }, 502);
          const { coin, market, spot, sigma, drift, decision: d } = chosen;
          // While nothing is bought, look again as soon as any coin might qualify.
          const soonest = chosen.decision.order ? d.quant.lookMs : Math.min(...candidates.map((c) => c.decision.quant.lookMs));
          const lookMs = Math.max(1000, soonest);

          const matchesApproval =
            body.approve !== undefined &&
            d.order !== null &&
            d.order.ticker === body.approve.ticker &&
            d.order.outcome === body.approve.outcome &&
            d.order.action === body.approve.action;
          // The user chose fully automatic trading: "watch" (which the app
          // sends while it wants a buy approved) places too, so a run never
          // waits on anyone. Every limit in decide() still applies.
          const shouldPlace = d.order !== null;

          // Places one candidate's order (a sale first cancels its standing
          // sell; a buy re-reads the book and decides again right before it
          // goes out) and says what is held there afterwards, for its
          // standing sell.
          type Acted = { placed: Awaited<ReturnType<typeof place>> | null; orderError: string | null; heldNow: Parameters<typeof planResting>[0] };
          // Fee-free buys (the rules' makerCoins): which markets already have one waiting.
          const makerCoins = !RULES.manualMode ? (RULES.bounce?.makerCoins ?? []) : [];
          // ...and where one just ran out of time unfilled: there (with makerFallback) the next buy pays the ask.
          const makerState = makerCoins.length > 0 || RULES.liveResearch?.maker === true ? await makerBuyState(creds).catch(() => ({ open: new Set<string>(), missed: new Set<string>(), openSide: new Map<string, "up" | "down">() })) : { open: new Set<string>(), missed: new Set<string>(), openSide: new Map<string, "up" | "down">() };
          const makerOpen = makerState.open;
          const makerFallback = RULES.bounce?.makerFallback === true;
          // One driver trades: while the rules say the server timer drives
          // (timerOnly), the Mac app's checks still get every decision to
          // show but place and cancel nothing. Two drivers selling the same
          // position at once sold it twice, and the second sale opened the
          // opposite side (seven times on 2026-11-27).
          const viewOnly = RULES.timerOnly && !fromRunner;
          const act = async (c: Candidate): Promise<Acted> => {
            if (viewOnly) c = { ...c, decision: { ...c.decision, order: null } };
            const dc = c.decision;
            const mk = c.market;
            let placedHere: Acted["placed"] = null;
            let errorHere: string | null = null;
            if (dc.order) {
              try {
                // A standing sell must be gone before any other sale: Kalshi
                // can't make it reduce-only, so both filling would open a
                // position the other way. (Also before topping up a held
                // position: the new buy could trade against that standing sell.)
                if (dc.order.action === "sell" || held.has(dc.order.ticker)) await cancelAllResting(creds, dc.order.ticker);
                let toPlace: typeof dc.order | null = dc.order;
                let fresh: Awaited<ReturnType<typeof liveQuote>> = null;
                if (dc.order.action === "buy") {
                  // These markets can move several cents in a second, and a
                  // buy-or-cancel order at a price that has already gone fills
                  // nothing: re-read the book right before sending and decide
                  // again on it.
                  fresh = await liveQuote(mk.ticker).catch(() => null);
                  if (!fresh) {
                    toPlace = null;
                    errorHere = "couldn't re-read the price right before buying; not sent";
                  } else {
                    const again = decide({ ...mk, ...fresh }, c.spot, c.sigma, held.get(mk.ticker) ?? FLAT, balance, day, limits, c.coin.coin, R, c.drift ?? 0, {
                      dayProfitCents: ledger.profitCents,
                      blocked,
                      tradedHere: ledger.trades.some((t) => t.ticker === mk.ticker),
                      openUpCents: openUp.get(mk.ticker) ?? null,
                      lostHere: lostHere(mk.ticker),
                      follow: follow(mk.ticker),
                      move5: move5.get(mk.ticker) ?? null,
                      move1: move1.get(mk.ticker) ?? null,
                      range1: range1.get(mk.ticker) ?? null,
                      driftKnown: driftKnown.get(mk.ticker) ?? true,
                      prevEfficiency: prevEff.get(mk.ticker) ?? null,
                      prevSide: prevSide.get(mk.ticker) ?? null,
                      coinCold: coldCoins.get(c.coin.coin) ?? null,
                      lossStreak,
                      openUnderwater,
                      trendCoins,
                    });
                    toPlace = again.order?.action === "buy" ? again.order : null;
                    if (!toPlace) errorHere = "the price moved before the order went out; not sent";
                  }
                }
                // Guard rails, on Kalshi's position as it is right now:
                // - a buy where nothing was held: skip if another step just bought
                //   (two overlapping steps doubled ZEC and SOL on 2026-11-27);
                // - any buy: never more than SIZE_CAP normal bets in one market;
                // - a sale: never more than is held on that side (no flips).
                if (toPlace) {
                  const now = await position(creds, mk.ticker);
                  if (toPlace.action === "buy") {
                    if (makerOpen.has(mk.ticker)) {
                      // A fee-free buy still waiting here could fill after this one and double the trade.
                      toPlace = null;
                      errorHere = "a fee-free buy is still waiting here; not sent";
                    } else if (!held.has(mk.ticker) && now.side !== "none") {
                      toPlace = null;
                      errorHere = "another step just bought here; not sent";
                    } else if (!withinSizeCap(now, toPlace, bounceBetCents(balance, R, Date.now()) * (R.bounce?.strongMove?.scale ?? 1))) {
                      toPlace = null;
                      errorHere = "size cap: this market already holds a full bet; not sent";
                    }
                  } else {
                    const trimmed = sellWithinHeld(toPlace, now);
                    if (!trimmed) errorHere = "nothing held on that side any more; sale not sent";
                    toPlace = trimmed;
                  }
                }
                // One-hour live test (RULES.liveResearch): this coin's buy goes to Kalshi at the capped size, paying the ask
                // (no fee-free wait, so it fills like the paper bets it is compared with), and is held to the close.
                const liveCap = toPlace?.action === "buy" ? liveResearchCents(c.coin.coin, Date.now()) : null;
                if (toPlace && liveCap !== null && held.has(mk.ticker)) {
                  // One bet per market in the test: never top up.
                  toPlace = null;
                  errorHere = "live test: already holds this market; not sent";
                } else if (toPlace && liveCap !== null) {
                  const count = Math.floor((liveCap / toPlace.priceCents) * 100) / 100;
                  if (count > 0) toPlace = { ...toPlace, count };
                  else { toPlace = null; errorHere = "live test: under one hundredth of a contract; not sent"; }
                }
                // Research is paper only (RULES.paperResearch): log the buy, send nothing.
                if (toPlace && liveCap === null && paperOnly(toPlace)) {
                  errorHere = `PAPER: research buy logged, not sent (${toPlace.outcome} at ${toPlace.priceCents}¢)`;
                  toPlace = null;
                }
                // Fee-free first; where one just went unfilled (the price ran away,
                // often a winner) and the setup still holds, pay the ask instead.
                // The live test in waiting-order mode (liveResearch.maker): always rest, never fall back to paying the ask.
                const liveMaker = liveCap !== null && RULES.liveResearch?.maker === true;
                const maker =
                  toPlace?.action === "buy" &&
                  !held.has(mk.ticker) &&
                  (liveMaker ||
                    (liveCap === null &&
                      makerCoins.includes(c.coin.coin.toUpperCase()) &&
                      !(makerFallback && makerState.missed.has(mk.ticker) && !makerOpen.has(mk.ticker))));
                if (toPlace && maker) {
                  // Fee-free buy: rest just under the ask and let a seller come;
                  // it cancels itself after makerWaitSeconds if no one does.
                  if (makerOpen.has(mk.ticker)) {
                    errorHere = "a fee-free buy is already waiting here";
                  } else {
                    const freshAsk = toPlace.outcome === "yes" ? (fresh?.upAsk ?? null) : (fresh?.downAsk ?? null);
                    const price = Math.max(1, Math.min(toPlace.priceCents, freshAsk === null ? toPlace.priceCents - 3 : Math.ceil(freshAsk) - 1));
                    await placeMakerBuy(creds, { ...toPlace, priceCents: price }, RULES.bounce?.makerWaitSeconds ?? 20);
                    makerOpen.add(mk.ticker);
                    errorHere = `fee-free buy waiting at ${price}¢`;
                  }
                  toPlace = null;
                }
                // No tag on buys: it would make the two steps' ids differ, and the
                // shared per-market id is what lets Kalshi refuse the second one.
                if (toPlace) placedHere = await place(creds, toPlace, liveCap !== null ? "live15" : undefined);
              } catch (e) {
                errorHere = message(e);
              }
            }
            let heldNow: Acted["heldNow"] = null;
            if (dc.order?.action === "buy" && placedHere && placedHere.filled > 0) {
              // A top-up adds to what was already held.
              const side = dc.order.outcome === "yes" ? "up" : "down";
              const prior = held.get(mk.ticker) ?? FLAT;
              const before = prior.side === side ? prior.contracts : 0;
              const contracts = before + placedHere.filled;
              const entryCents = (before * prior.entryCents + placedHere.filled * dc.order.priceCents) / contracts;
              const bought: Position = { side, contracts, entryCents };
              const after = decide(mk, c.spot, c.sigma, bought, balance, day, limits, c.coin.coin, R, c.drift ?? 0, { dayProfitCents: ledger.profitCents });
              heldNow = { ticker: mk.ticker, position: bought, sellAtCents: after.quant.sellAt, secondsLeft: mk.secondsLeft };
            } else if (dc.position.side !== "none") {
              const left = dc.order?.action === "sell" && placedHere ? dc.position.contracts - placedHere.filled : dc.position.contracts;
              heldNow = left >= 0.01 ? { ticker: mk.ticker, position: { ...dc.position, contracts: left }, sellAtCents: dc.quant.sellAt, secondsLeft: mk.secondsLeft } : null;
            }
            return { placed: placedHere, orderError: errorHere, heldNow };
          };

          // Which candidates act this step: one (the chosen) normally; in
          // multi mode every sale, then buys while slots are free.
          const actions = new Map<Candidate, Acted>();
          if (!multi) {
            actions.set(chosen, shouldPlace ? await act(chosen) : await act({ ...chosen, decision: { ...d, order: null } }));
          } else {
            const maxPositions = RULES.bounce?.maxPositions ?? 1;
            let positionsNow = [...held.values()].filter((p) => p.side !== "none").length;
            for (const c of candidates.filter((x) => x.decision.order?.action === "sell")) actions.set(c, await act(c));
            // Follow the leader within one step too: two coins buying the same
            // window and side in the same step (ZEC and BTC Down, 2026-11-28
            // 17:47) both went out, since neither was held when the step began.
            // The first is the leader; the others wait for it to hold.
            const ledThisStep = new Map<string, string>();
            const ledTicker = new Map<string, string>();
            // A fee-free buy still waiting (placed in an earlier step, not filled yet) leads too.
            for (const [t, sd] of makerState.openSide)
              if (!held.has(t)) {
                ledThisStep.set(`${windowOf(t)}|${sd}`, t.replace(/^KX|15M-.*$/g, ""));
                ledTicker.set(`${windowOf(t)}|${sd}`, t);
              }
            for (const c of candidates.filter((x) => x.decision.order?.action === "buy")) {
              const topUp = held.has(c.market.ticker);
              if (!topUp && positionsNow >= maxPositions) continue;
              const side = c.decision.order!.outcome === "yes" ? "up" : "down";
              const key = `${windowOf(c.market.ticker)}|${side}`;
              const leader = ledThisStep.get(key);
              if (RULES.bounce?.followLeader && !topUp && leader) {
                // Its own fee-free buy still waiting is not a leader to follow (the log said "waiting to see ETH Down
                // hold" about ETH's own order, Nov 29 15:04); say what is really happening.
                const own = ledTicker.get(key) === c.market.ticker;
                actions.set(c, { ...(await act({ ...c, decision: { ...c.decision, order: null } })), orderError: own ? "a fee-free buy is already waiting here" : `waiting to see ${leader} ${side === "up" ? "Up" : "Down"} hold before following (bought this step)` });
                continue;
              }
              const r = await act(c);
              actions.set(c, r);
              // It leads only if a buy actually went out (filled, or a fee-free buy now waiting).
              if (!topUp && (r.placed || r.orderError?.startsWith("fee-free buy waiting"))) ledThisStep.set(key, c.coin.coin);
              if (fromRunner && c.decision.order) noteOrder(breaker, { placed: !!r.placed, kalshiError: r.orderError?.startsWith("Kalshi answered") ? r.orderError : null });
              if (!topUp && r.placed && r.placed.filled > 0) positionsNow++;
            }
            for (const c of candidates) if (!actions.has(c)) actions.set(c, await act({ ...c, decision: { ...c.decision, order: null } }));
          }
          const mine = actions.get(chosen) ?? { placed: null, orderError: null, heldNow: null };
          const placed = mine.placed;
          const orderError = mine.orderError;

          // Standing sells: one resting on Kalshi for each held position, at
          // the price the bot would sell at anyway, so a bounce is sold even
          // if the Mac goes offline; none anywhere else.
          let restingError: string | null = null;
          let resting: { priceCents: number; contracts: number } | null = null;
          const recentFill = ledger.trades.some((t) => now - Date.parse(t.closedAt) < 15 * 60_000);
          const holdingSomething = [...held.values()].some((p) => p.side !== "none");
          const anyPlaced = [...actions.values()].some((a) => a.placed);
          if (!viewOnly && (holdingSomething || recentFill || anyPlaced)) {
            try {
              const all = await restingOrders(creds);
              const wants = [...actions.entries()].filter(([, a]) => a.heldNow !== null);
              const wanted = new Set(wants.map(([, a]) => a.heldNow!.ticker));
              for (const [c, a] of wants) {
                const plan = planResting(a.heldNow, all.filter((o) => o.ticker === a.heldNow!.ticker));
                for (const o of plan.cancel) await cancelResting(creds, o);
                // Re-read the position right before: the old standing sell may
                // have filled since this step's read (see stillHeld).
                if (plan.place && !stillHeld(await position(creds, plan.place.ticker), plan.place)) {
                  // Sold already; nothing to place.
                } else if (plan.place) {
                  await placeResting(creds, plan.place, c.market.closeTime);
                  if (c === chosen) resting = { priceCents: plan.place.priceCents, contracts: plan.place.count };
                } else if (c === chosen && a.heldNow!.sellAtCents !== null) {
                  resting = { priceCents: Math.round(a.heldNow!.sellAtCents), contracts: a.heldNow!.position.contracts };
                }
              }
              // A held position this step didn't look at keeps its standing sell.
              const unseen = new Set([...held.keys()].filter((t) => !candidates.some((c) => c.market.ticker === t)));
              for (const o of all) if (!wanted.has(o.ticker) && !unseen.has(o.ticker)) await cancelResting(creds, o);
            } catch (e) {
              restingError = message(e);
            }
          }

          const others = candidates.filter((c) => c !== chosen);
          const head = headline(chosen, others, placed, orderError);
          const thoughts = remember(head, now);
          const heldBid = d.position.side === "up" ? market.upBid : d.position.side === "down" ? market.downBid : null;
          record({
            coin: coin.coin,
            ticker: market.ticker,
            secondsLeft: market.secondsLeft,
            verdict: d.refused ? `${d.quant.verdict} (refused: ${d.refused})` : d.quant.verdict,
            order: d.order ? describe(d.order) : null,
            placed: placed ? { filled: placed.filled, remaining: placed.remaining } : null,
            problem: orderError ?? restingError,
          });
          await saveCutTimers(timerKeys).catch(() => undefined);
          return json({
            kalshiCalls: calls(),
            ticker: market.ticker,
            secondsLeft: market.secondsLeft,
            line: d.line,
            signal: d.signal,
            order: d.order ? { ...d.order, text: describe(d.order) } : null,
            refused: d.refused,
            placed,
            orderError,
            // Every coin's buy that didn't go out this step, and why (multi mode
            // acts on several coins but orderError only covers the chosen one).
            autoLevel,
            hourly: await hourlyP,
            hourlyFav: await favP,
            sellEarly: await sellEarlyP,
            closeFav: await cfavP,
            modelEdge: await medgeP,
            fade: await fadeP,
            loose15: await looseP,
            band55: await band55P,
            late60: await late60P,
            fav80: await fav80P,
            promoted: await promoP.then((r) => (r.length ? r : null)).catch(() => null),
            // Dec 19, 2026 5:25 PM PT: diagnostic for live rules buying nothing since 3:19 PM (remove once fixed).
            promoDiag: { fromRunner, ids: promos.map((T) => `${T.tag}:${Object.keys(T.paperSides ?? {}).length}`), bodyIds: Object.keys(body.promoted ?? {}), open: open.map((o) => o.market.ticker.split("-")[0]) },
            hourly70: await h70P,
            buyProblems: [...actions.entries()]
              .filter(([c, a]) => c.decision.order?.action === "buy" && !a.placed && a.orderError)
              .map(([c, a]) => `${c.coin.coin}: ${a.orderError}`),
            approvalExpired: body.approve !== undefined && !matchesApproval,
            nextLookMs: lookMs,
            // Structured numbers for the app's charts and panels.
            state: {
              coin: coin.coin,
              ticker: market.ticker,
              closeTime: market.closeTime,
              secondsLeft: market.secondsLeft,
              target: market.target,
              spot,
              upAsk: market.upAsk,
              upBid: market.upBid,
              downAsk: market.downAsk,
              downBid: market.downBid,
              fairUp: d.quant.fairUp,
              sigmaPerMin: sigma === null ? null : sigma * Math.sqrt(60),
              verdict: d.quant.verdict,
              buyUpMax: d.quant.buyUpMax,
              buyDownMax: d.quant.buyDownMax,
              sellAt: d.quant.sellAt,
              position: {
                ...d.position,
                coin: coin.coin,
                ticker: market.ticker,
                costCents: d.position.side === "none" ? 0 : (d.position.costCents ?? Math.round(d.position.contracts * d.position.entryCents * 100) / 100),
                worthCents: d.position.side === "none" || heldBid === null ? 0 : Math.round(d.position.contracts * heldBid * 100) / 100,
                ifWinCents: d.position.side === "none" ? 0 : Math.round(d.position.contracts * 10000) / 100,
                standingSell: resting,
              },
              dustIgnored: d.dust,
              balanceCents: balance,
              funding,
              day,
              today: { profitCents: ledger.profitCents, wins: ledger.wins, losses: ledger.losses, trades: ledger.trades },
              headline: head,
              thinking: thoughts.map((t) => t.text),
              thinkingAt: thoughts.map((t) => t.at),
              coins: candidates.map(coinLine),
              coinName: coinName(coin.coin),
              depthNote: d.depthNote,
              restingError,
            },
          });
        } catch (e) {
          record({ coin: null, ticker: null, secondsLeft: null, verdict: null, order: null, placed: null, problem: message(e) });
          return json({ error: message(e), kalshiCalls: calls() }, 502);
        }
      },
    },
  },
});
