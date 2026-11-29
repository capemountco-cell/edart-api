// What the bot is thinking, in plain sentences for the app: one headline
// for now, a short ring of recent lines, and a sentence per coin for the
// waiting screen. Pure text from the decisions; the ring is per server
// instance and best effort, like activity.ts.

import type { Candidate, Decision, Placed } from "./apitrade";

export const COIN_NAMES: Record<string, string> = {
  ZEC: "ZEC",
  BTC: "Bitcoin",
  ETH: "Ethereum",
  SOL: "Solana",
  XRP: "XRP",
  DOGE: "Dogecoin",
};
export const coinName = (coin: string) => COIN_NAMES[coin] ?? coin;

const cents = (c: number) => `${Math.round(c * 10) / 10}¢`;
const dollars = (c: number) => `$${(c / 100).toFixed(2)}`;
const sideWord = (side: "up" | "down") => (side === "up" ? "UP" : "DOWN");

/** "$54.0", "$0.000106": enough digits to see the gap at any coin's price. */
export function gapText(spot: number, target: number): string {
  const gap = Math.abs(spot - target);
  if (gap === 0) return "$0";
  return `$${gap >= 1 ? gap.toFixed(2) : Number(gap.toPrecision(3)).toString()}`;
}

export type CoinLine = {
  coin: string;
  ticker: string;
  spot: number;
  target: number;
  secondsLeft: number;
  upAsk: number | null;
  downAsk: number | null;
  fairUp: number | null;
  verdict: string;
  sentence: string;
  tag: "bargain" | "almost" | "fair";
  /** This coin's held position (absent when flat), so the 2-second log records every open position, not only the chosen coin's. */
  position?: { side: "up" | "down"; contracts: number; entryCents: number };
  upBid?: number | null;
  downBid?: number | null;
};

/** How many cents a side's ask is above the most worth paying (null: no buy on that side). */
function gapToBuy(ask: number | null, most: number | null): number | null {
  return ask !== null && most !== null ? Math.max(0, Math.ceil(ask) - most) : null;
}

/** The closest side to a buy for a candidate: which side, and how many cents away. */
export function closest(c: Candidate): { side: "up" | "down"; cents: number } | null {
  const q = c.decision.quant;
  const up = gapToBuy(c.market.upAsk, q.buyUpMax);
  const down = gapToBuy(c.market.downAsk, q.buyDownMax);
  if (up === null && down === null) return null;
  if (down === null || (up !== null && up <= down)) return { side: "up", cents: up! };
  return { side: "down", cents: down };
}

export function coinLine(c: Candidate): CoinLine {
  const { coin, market, spot, decision: d } = c;
  const name = coinName(coin.coin);
  const above = spot > market.target;
  const where =
    spot === market.target
      ? `${name} is exactly on its finish line: a coin toss.`
      : `${name} is ${gapText(spot, market.target)} ${above ? "above" : "below"} its finish line, so ${above ? "UP" : "DOWN"} is winning.`;
  const near = closest(c);
  const buying = d.order?.action === "buy";
  const tag: CoinLine["tag"] = buying ? "bargain" : near !== null && near.cents <= 3 ? "almost" : "fair";
  let rest: string;
  if (buying) rest = ` ${sideWord(d.order!.outcome === "yes" ? "up" : "down")} is a bargain at ${cents(d.order!.priceCents)}.`;
  else if (near !== null && near.cents <= 3)
    rest = ` ${sideWord(near.side)} is almost a bargain: ${near.cents}¢ away.`;
  else if (d.quant.verdict.startsWith("NO BUY: under")) rest = " Too little time left to buy.";
  else rest = " Both sides cost about what they're worth.";
  return {
    coin: coin.coin,
    ticker: market.ticker,
    spot,
    target: market.target,
    secondsLeft: market.secondsLeft,
    upAsk: market.upAsk,
    downAsk: market.downAsk,
    fairUp: d.quant.fairUp,
    verdict: d.quant.verdict,
    sentence: where + rest,
    tag,
    ...(d.position.side !== "none" && d.position.contracts > 0 ? { position: { side: d.position.side, contracts: d.position.contracts, entryCents: d.position.entryCents } } : {}),
    upBid: market.upBid,
    downBid: market.downBid,
  };
}

/**
 * The one-line headline for the chosen coin's decision, after any order.
 * `others` are the coins looked at this step (for "the closest is …").
 */
export function headline(chosen: Candidate, others: Candidate[], placed: Placed | null, orderError: string | null): string {
  const d: Decision = chosen.decision;
  const name = coinName(chosen.coin.coin);
  const q = d.quant;
  const pos = d.position;
  const order = d.order;
  if (order && orderError) return `Tried to ${order.action} on ${name} but Kalshi said no: ${orderError}.`;
  if (order && placed && placed.filled > 0) {
    const side = order.outcome === "yes" ? "up" : "down";
    const price = placed.averagePrice ? Number(placed.averagePrice) * 100 : order.priceCents;
    const value = placed.filled * price;
    if (order.action === "buy") {
      const fair = q.fairUp === null ? null : side === "up" ? 100 * q.fairUp : 100 - 100 * q.fairUp;
      const discount = fair && fair > 0 ? Math.round((1 - price / fair) * 100) : null;
      return `Bought ${sideWord(side)} on ${name} for ${dollars(value)}. Shares cost ${cents(price)}${
        fair ? ` but were worth about ${cents(Math.round(fair))}` : ""
      }${discount !== null && discount > 0 ? `: a ${discount}% discount` : ""}.`;
    }
    const why = q.verdict.includes("under a minute left")
      ? "in the last minute, whatever the price"
      : q.verdict.includes("cut the loss")
        ? "to keep the loss small"
        : "because the price reached what it's worth";
    return `Sold ${placed.filled} ${sideWord(side)} on ${name} at ${cents(price)} for ${dollars(value)}, ${why}.`;
  }
  if (order && placed && placed.filled === 0) return `Tried to ${order.action} on ${name} at ${cents(order.priceCents)}, but the price moved first. Trying again.`;
  if (pos.side !== "none") {
    const bid = pos.side === "up" ? chosen.market.upBid : chosen.market.downBid;
    if (q.sellAt !== null && bid !== null)
      return `Holding ${sideWord(pos.side)} on ${name}. A share sells for ${cents(bid)} but is worth about ${cents(q.sellAt)}, so selling now would leave money behind.`;
    return `Holding ${sideWord(pos.side)} on ${name}.`;
  }
  if (d.refused) return `Wanted to buy on ${name}, but ${d.refused}.`;
  if (q.verdict.startsWith("NO BUY: under")) return "Watching. Too little time left in these markets to buy; the next ones open soon.";
  let best: { c: Candidate; side: "up" | "down"; cents: number } | null = null;
  for (const c of [chosen, ...others]) {
    const n = closest(c);
    if (n && (!best || n.cents < best.cents)) best = { c, ...n };
  }
  if (best) return `Watching. Every bet is priced about right; the closest is ${coinName(best.c.coin.coin)} ${sideWord(best.side)}, ${best.cents}¢ away.`;
  return "Watching. Every bet is priced about right.";
}

const KEEP = 20;
const ring: { at: string; text: string }[] = [];

/** Adds a line unless it repeats the last one; returns the latest five, newest first. */
export function remember(text: string, now = Date.now()): { at: string; text: string }[] {
  if (ring.length === 0 || ring[ring.length - 1]!.text !== text) ring.push({ at: new Date(now).toISOString(), text });
  if (ring.length > KEEP) ring.splice(0, ring.length - KEEP);
  return ring.slice(-5).reverse();
}
