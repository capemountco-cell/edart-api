// Standing sell orders: right after a buy, a sell for the same contracts
// rests on Kalshi at the price the bot would sell at anyway, so a bounce is
// sold even when the Mac is offline. Kalshi only allows `reduce_only` on
// immediate-or-cancel orders, so a resting sell is a plain order: it must be
// cancelled before any other sell, and whenever the position is gone, or it
// could open a position the other way. Every function here is careful about
// that; `syncResting` is called on every step.

import { dedupeKey, KalshiError, kalshi, type KalshiCredentials } from "./kalshi";
import type { Order, Position } from "./apitrade";

/** Client order ids of standing sells start with this. */
export const RESTING_PREFIX = "edart-rest-";
/** Replace a standing sell only when the target price moved at least this much (cents). */
export const MOVE_CENTS = 2;

export type RestingOrder = {
  orderId: string;
  ticker: string;
  /** The outcome it sells: "yes" (UP) or "no" (DOWN). */
  outcome: "yes" | "no";
  /** Price of that outcome (cents). */
  priceCents: number;
  remaining: number;
};

type RawOrder = {
  order_id?: string;
  client_order_id?: string;
  ticker?: string;
  book_side?: "bid" | "ask";
  yes_price_dollars?: string;
  remaining_count_fp?: string;
  status?: string;
};

/**
 * The body of a standing sell, V2 shape: selling UP is an ask at the YES
 * price; selling DOWN is a bid at 100 minus the DOWN price. It expires when
 * the market closes.
 */
export function restingBody(order: Order, clientOrderId: string, expiresAtSec: number) {
  const yesSide = order.outcome === "yes";
  const yesPriceCents = yesSide ? order.priceCents : 100 - order.priceCents;
  return {
    ticker: order.ticker,
    side: yesSide ? "ask" : "bid",
    count: order.count.toFixed(2),
    price: (yesPriceCents / 100).toFixed(4),
    time_in_force: "good_till_canceled",
    expiration_time: Math.floor(expiresAtSec),
    self_trade_prevention_type: "taker_at_cross",
    client_order_id: clientOrderId,
  };
}

export function restingFrom(raw: RawOrder): RestingOrder | null {
  if (!raw.order_id || !raw.ticker || !raw.client_order_id?.startsWith(RESTING_PREFIX)) return null;
  if (raw.status && raw.status !== "resting") return null;
  const yes = Number(raw.yes_price_dollars) * 100;
  const outcome = raw.book_side === "ask" ? "yes" : "no";
  return {
    orderId: raw.order_id,
    ticker: raw.ticker,
    outcome,
    priceCents: Math.round((outcome === "yes" ? yes : 100 - yes) * 100) / 100,
    remaining: Number(raw.remaining_count_fp ?? 0),
  };
}

/** Edart's standing sells now resting (all markets, or one). */
export async function restingOrders(creds: KalshiCredentials, ticker?: string): Promise<RestingOrder[]> {
  const q = `/portfolio/orders?status=resting&limit=200${ticker ? `&ticker=${encodeURIComponent(ticker)}` : ""}`;
  const r = await kalshi<{ orders?: RawOrder[] }>(creds, "GET", q);
  return (r.orders ?? []).flatMap((o) => {
    const x = restingFrom(o);
    return x ? [x] : [];
  });
}

/** Cancels one; an order already gone (filled or cancelled) counts as cancelled. */
export async function cancelResting(creds: KalshiCredentials, o: RestingOrder): Promise<void> {
  try {
    await kalshi(creds, "DELETE", `/portfolio/events/orders/${encodeURIComponent(o.orderId)}?market_ticker=${encodeURIComponent(o.ticker)}`);
  } catch (e) {
    if (e instanceof KalshiError && e.status === 404) return;
    throw e;
  }
}

/** Cancels every standing sell on a market; throws if any cancel fails, so a sale can wait. */
export async function cancelAllResting(creds: KalshiCredentials, ticker: string): Promise<number> {
  const list = await restingOrders(creds, ticker);
  for (const o of list) await cancelResting(creds, o);
  return list.length;
}

/**
 * Whether a standing sell planned from positions read at the start of a step
 * still matches what is held now. The old standing sell can fill in the
 * second between that read and the new one going out (as on 2026-11-27 at
 * 17:20 UTC on XRP): the new one then sold contracts no longer held and
 * opened the other side. Pure; `fresh` is the position re-read just before.
 */
export function stillHeld(fresh: Position, order: Order): boolean {
  const outcome = fresh.side === "up" ? "yes" : fresh.side === "down" ? "no" : null;
  return outcome === order.outcome && fresh.contracts + 1e-9 >= order.count;
}

export async function placeResting(creds: KalshiCredentials, order: Order, closeTime: string): Promise<string> {
  // Per market and 10 seconds, so two callers can't both place one (see dedupeKey).
  const id = `${RESTING_PREFIX}${dedupeKey(order.ticker, 10_000)}`;
  const expires = Date.parse(closeTime) / 1000;
  const r = await kalshi<{ order_id: string }>(creds, "POST", "/portfolio/events/orders", restingBody(order, id, expires));
  return r.order_id;
}

/**
 * Fee-free buys: a buy that rests just under the ask (Kalshi charges no fee
 * to the side that waits) and cancels itself after a few seconds if no one
 * sells to it. Client order ids start with this, so the standing-sell code
 * above never sees or cancels them.
 */
export const MAKER_BUY_PREFIX = "edart-mb-";

export function makerBuyBody(order: Order, clientOrderId: string, expiresAtSec: number) {
  const yesSide = order.outcome === "yes";
  const yesPriceCents = yesSide ? order.priceCents : 100 - order.priceCents;
  return {
    ticker: order.ticker,
    // Buying UP is a bid at the YES price; buying DOWN is an ask at 100 minus the DOWN price.
    side: yesSide ? "bid" : "ask",
    count: order.count.toFixed(2),
    price: (yesPriceCents / 100).toFixed(4),
    time_in_force: "good_till_canceled",
    expiration_time: Math.floor(expiresAtSec),
    self_trade_prevention_type: "taker_at_cross",
    client_order_id: clientOrderId,
  };
}

/** Markets with a fee-free buy of Monemetrics' still waiting. */
export async function makerBuysOpen(creds: KalshiCredentials): Promise<Set<string>> {
  const r = await kalshi<{ orders?: RawOrder[] }>(creds, "GET", "/portfolio/orders?status=resting&limit=200");
  return new Set(
    (r.orders ?? []).filter((o) => o.ticker && o.client_order_id?.startsWith(MAKER_BUY_PREFIX) && (!o.status || o.status === "resting")).map((o) => o.ticker!),
  );
}

/**
 * Fee-free buys now waiting, and those that recently ran out of time with
 * nothing filled (so the next buy there pays the ask instead), by market.
 */
export async function makerBuyState(creds: KalshiCredentials, nowMs = Date.now(), recentSeconds = 60): Promise<{ open: Set<string>; missed: Set<string>; openSide: Map<string, "up" | "down"> }> {
  const since = Math.floor(nowMs / 1000 - recentSeconds);
  const r = await kalshi<{ orders?: (RawOrder & { fill_count_fp?: string })[] }>(creds, "GET", `/portfolio/orders?min_ts=${since}&limit=200`);
  const open = new Set<string>();
  const missed = new Set<string>();
  // Which side each waiting fee-free buy is on (a bid buys UP, an ask buys DOWN), for follow-the-leader.
  const openSide = new Map<string, "up" | "down">();
  for (const o of r.orders ?? []) {
    if (!o.ticker || !o.client_order_id?.startsWith(MAKER_BUY_PREFIX)) continue;
    if (o.status === "resting") {
      open.add(o.ticker);
      if (o.book_side) openSide.set(o.ticker, o.book_side === "bid" ? "up" : "down");
    }
    else if (Number(o.fill_count_fp ?? 0) === 0) missed.add(o.ticker);
  }
  return { open, missed, openSide };
}

export async function placeMakerBuy(creds: KalshiCredentials, order: Order, waitSeconds: number, nowMs = Date.now()): Promise<string> {
  const id = `${MAKER_BUY_PREFIX}${dedupeKey(order.ticker, 15_000, nowMs)}`;
  const r = await kalshi<{ order_id: string }>(creds, "POST", "/portfolio/events/orders", makerBuyBody(order, id, nowMs / 1000 + waitSeconds));
  return r.order_id;
}

export type RestingPlan = { cancel: RestingOrder[]; place: Order | null };

/**
 * What to do about standing sells, given the positions held, the price the
 * held market should be sold at, and what rests now. Pure.
 * - Standing sells on a market not held (or the wrong side): cancel.
 * - The held market: one standing sell for all the contracts at `sellAt`;
 *   keep the one there unless its price is off by MOVE_CENTS or more or its
 *   size is wrong, then replace it.
 */
export function planResting(
  held: { ticker: string; position: Position; sellAtCents: number | null; secondsLeft: number } | null,
  resting: RestingOrder[],
  minSecondsLeft = 60,
): RestingPlan {
  const cancel: RestingOrder[] = [];
  let keep: RestingOrder | null = null;
  const want =
    held && held.position.side !== "none" && held.sellAtCents !== null && held.secondsLeft > minSecondsLeft
      ? {
          ticker: held.ticker,
          outcome: held.position.side === "up" ? ("yes" as const) : ("no" as const),
          price: Math.min(99, Math.max(1, Math.round(held.sellAtCents))),
          count: Math.floor(held.position.contracts * 100 + 1e-9) / 100,
        }
      : null;
  for (const o of resting) {
    const fits =
      want !== null &&
      keep === null &&
      o.ticker === want.ticker &&
      o.outcome === want.outcome &&
      Math.abs(o.priceCents - want.price) < MOVE_CENTS &&
      Math.abs(o.remaining - want.count) < 0.01;
    if (fits) keep = o;
    else cancel.push(o);
  }
  const place: Order | null =
    want && !keep && want.count >= 0.01
      ? { ticker: want.ticker, outcome: want.outcome, action: "sell", count: want.count, priceCents: want.price }
      : null;
  return { cancel, place };
}
