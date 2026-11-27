import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import {
  candleInfo,
  choose,
  coinbaseSpotSigma,
  decide,
  describe,
  place,
  positions,
  recentDrift,
  zecSpot,
  HARD_MAX_STAKE_CENTS,
  type Candidate,
  type Position,
} from "@/lib/apitrade";
import { balanceCents, bestBidSince, COINS, credentialsFromEnv, currentMarket, kalshi, liveQuote, ZEC_15M_SERIES, type Coin, type ZecMarket } from "@/lib/kalshi";
import { RULES } from "@/lib/rules";
import { record } from "@/lib/activity";
import { dayLedger } from "@/lib/ledger";
import { coinLine, coinName, headline, remember } from "@/lib/thinking";
import { cancelAllResting, cancelResting, placeResting, planResting, restingOrders } from "@/lib/resting";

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
async function peakBid(
  creds: NonNullable<ReturnType<typeof credentialsFromEnv>>,
  coin: Coin,
  ticker: string,
  pos: Position,
): Promise<{ peak: number | null; heldSeconds: number | null } | null> {
  if (!(RULES.lockGain || RULES.maxHoldSeconds) || pos.side === "none" || !(RULES.bounce || RULES.manualMode)) return null;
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
    const peak = RULES.lockGain ? await bestBidSince(coin.series, ticker, pos.side, last / 1000 - 60).catch(() => null) : null;
    return { peak, heldSeconds: (Date.now() - last) / 1000 };
  } catch {
    return null;
  }
}
const FLAT: Position = { side: "none", contracts: 0, entryCents: 0 };

async function spotSigma(coin: Coin): Promise<{ spot: number; sigma: number | null; drift: number }> {
  if (coin.series === ZEC_15M_SERIES) {
    const [spot, info] = await Promise.all([zecSpot(), candleInfo(coin.coinbase)]);
    return { spot, sigma: info.sigma, drift: recentDrift(spot, info.closes, RULES.trendMinutes) };
  }
  return coinbaseSpotSigma(coin.coinbase);
}

export const Route = createFileRoute("/api/kalshi/tick")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      POST: async ({ request }) => {
        const expected = process.env["EDART_APP_TOKEN"];
        const token = request.headers.get("x-edart-token") ?? "";
        if (!expected || !safeEqual(token, expected)) return json({ error: "unauthorized" }, 401);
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

        try {
          // The user asked for bets up to $10 whatever the app's amount per
          // buy says (the installed app can't be set above $5): Kelly sizing
          // picks the bet, up to the hard cap. The app's daily limits apply.
          const limits = { ...body, stakeCents: HARD_MAX_STAKE_CENTS };
          const now = Date.now();
          const [found, held, balance, ledger] = await Promise.all([
            Promise.all(COINS.map((c) => currentMarket(c.series, now).catch((e: unknown) => (e instanceof Error ? e : new Error(String(e)))))),
            positions(creds),
            balanceCents(creds),
            dayLedger(creds, body.daySinceSec),
          ]);
          // Buys and spending for the daily limits, from Kalshi's own fills.
          const day = { buys: ledger.buys, spentCents: ledger.spentCents };
          const open = COINS.flatMap((coin, i) => {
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

          const look = async (list: typeof open): Promise<Candidate[]> =>
            (
              await Promise.all(
                list.map(async ({ coin, market }): Promise<Candidate | null> => {
                  try {
                    const { spot, sigma, drift } = await spotSigma(coin);
                    const pos = held.get(market.ticker) ?? FLAT;
                    const peak = await peakBid(creds, coin, market.ticker, pos);
                    return { coin, market, spot, sigma, drift, decision: decide(market, spot, sigma, pos, balance, day, limits, coin.coin, RULES, drift, { dayProfitCents: ledger.profitCents, tradedHere: ledger.trades.some((t) => t.ticker === market.ticker), peakBid: peak?.peak ?? null, heldSeconds: peak?.heldSeconds ?? null }) };
                  } catch {
                    return null;
                  }
                }),
              )
            ).filter((c): c is Candidate => c !== null);

          // First the coins with a position or named by an approval: one of
          // those is acted on. Otherwise every coin while buying is allowed
          // (the best buy wins), else just the first coin, to show.
          const named = open.filter((o) => held.has(o.market.ticker) || o.market.ticker === body.approve?.ticker);
          const candidates = await look(named);
          const pinned = candidates.filter(
            (c) => c.decision.position.side !== "none" || c.market.ticker === body.approve?.ticker,
          );
          if (pinned.length === 0) {
            const rest = open.filter((o) => !named.includes(o));
            const buying = open[0]!.market.secondsLeft >= RULES.minEntrySeconds;
            candidates.push(...(await look(buying ? rest : rest.filter((o) => o === open[0]))));
            candidates.sort((a, b) => COINS.indexOf(a.coin) - COINS.indexOf(b.coin));
          }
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

          let placed = null;
          let orderError: string | null = null;
          if (shouldPlace && d.order) {
            try {
              // A standing sell must be gone before any other sale: Kalshi
              // can't make it reduce-only, so both filling would open a
              // position the other way. If it can't be cancelled, wait.
              // (Also before topping up a held position: the new buy could
              // trade against that standing sell.)
              if (d.order.action === "sell" || held.has(d.order.ticker)) await cancelAllResting(creds, d.order.ticker);
              let toPlace: typeof d.order | null = d.order;
              let askedAt = Date.now();
              if (d.order.action === "buy") {
                // These markets can move several cents in a second, and a
                // buy-or-cancel order at a price that has already gone fills
                // nothing. Re-read this market's book right before sending
                // and decide again on it: send only if it is still a buy, at
                // the fresh price.
                askedAt = Date.now();
                const fresh = await liveQuote(market.ticker).catch(() => null);
                if (!fresh) {
                  toPlace = null;
                  orderError = "couldn't re-read the price right before buying; not sent";
                } else {
                  const again = decide(
                    { ...market, ...fresh },
                    spot,
                    sigma,
                    held.get(market.ticker) ?? FLAT,
                    balance,
                    day,
                    limits,
                    coin.coin,
                    RULES,
                    drift ?? 0,
                    { dayProfitCents: ledger.profitCents, tradedHere: ledger.trades.some((t) => t.ticker === market.ticker) },
                  );
                  toPlace = again.order?.action === "buy" ? again.order : null;
                  if (!toPlace) orderError = "the price moved before the order went out; not sent";
                }
              }
              // Tag: milliseconds from asking for the fresh price to sending the order.
              if (toPlace) placed = await place(creds, toPlace, toPlace.action === "buy" ? `q${Date.now() - askedAt}` : undefined);
            } catch (e) {
              orderError = message(e);
            }
          }

          // Standing sells: one resting on Kalshi for a held position, at the
          // price the bot would sell at anyway, so a bounce is sold even if
          // the Mac goes offline; none anywhere else.
          let restingError: string | null = null;
          let resting: { priceCents: number; contracts: number } | null = null;
          const recentFill = ledger.trades.some((t) => now - Date.parse(t.closedAt) < 15 * 60_000);
          const holdingSomething = [...held.values()].some((p) => p.side !== "none");
          if (holdingSomething || recentFill || (d.order && placed)) {
            try {
              let heldNow: Parameters<typeof planResting>[0] = null;
              if (d.order?.action === "buy" && placed && placed.filled > 0) {
                // A top-up adds to what was already held.
                const side = d.order.outcome === "yes" ? "up" : "down";
                const prior = held.get(market.ticker) ?? FLAT;
                const before = prior.side === side ? prior.contracts : 0;
                const contracts = before + placed.filled;
                const entryCents = (before * prior.entryCents + placed.filled * d.order.priceCents) / contracts;
                const bought: Position = { side, contracts, entryCents };
                const after = decide(market, spot, sigma, bought, balance, day, limits, coin.coin, RULES, drift ?? 0, { dayProfitCents: ledger.profitCents });
                heldNow = { ticker: market.ticker, position: bought, sellAtCents: after.quant.sellAt, secondsLeft: market.secondsLeft };
              } else if (d.position.side !== "none") {
                const left = d.order?.action === "sell" && placed ? d.position.contracts - placed.filled : d.position.contracts;
                heldNow =
                  left >= 0.01
                    ? { ticker: market.ticker, position: { ...d.position, contracts: left }, sellAtCents: d.quant.sellAt, secondsLeft: market.secondsLeft }
                    : null;
              }
              const plan = planResting(heldNow, await restingOrders(creds));
              for (const o of plan.cancel) await cancelResting(creds, o);
              if (plan.place) {
                await placeResting(creds, plan.place, market.closeTime);
                resting = { priceCents: plan.place.priceCents, contracts: plan.place.count };
              } else if (heldNow && heldNow.sellAtCents !== null) {
                resting = { priceCents: Math.round(heldNow.sellAtCents), contracts: heldNow.position.contracts };
              }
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
          return json({
            ticker: market.ticker,
            secondsLeft: market.secondsLeft,
            line: d.line,
            signal: d.signal,
            order: d.order ? { ...d.order, text: describe(d.order) } : null,
            refused: d.refused,
            placed,
            orderError,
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
          return json({ error: message(e) }, 502);
        }
      },
    },
  },
});
