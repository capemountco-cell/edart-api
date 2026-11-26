// Usage: bun scripts/dryrun.ts [balanceCents]
// Dry run: what the trading step would decide right now on every coin (public data only, places nothing).
import { COINS, currentMarket, liveQuote } from "../src/lib/kalshi";
import { decide, coinbaseSpotSigma } from "../src/lib/apitrade";
import { RULES } from "../src/lib/rules";
const FLAT = { side: "none", contracts: 0, entryCents: 0 } as const;
const balance = Number(process.argv[2] ?? 1944);
const limits = { stakeCents: 1000, maxTradesPerDay: 1000, maxSpentCentsPerDay: 100000 } as any;
for (const c of COINS) {
  try {
    const m = await currentMarket(c.series);
    if (!m) { console.log(c.coin, "no market"); continue; }
    Object.assign(m, await liveQuote(m.ticker));
    const { spot, sigma, drift } = await coinbaseSpotSigma(c.coinbase);
    const d = decide(m, spot, sigma, FLAT as any, balance, { buys: 0, spentCents: 0 }, limits, c.coin, RULES, drift, { dayProfitCents: -41 });
    console.log(c.coin, m.ticker, `${m.secondsLeft}s left`, `up ${m.upAsk}/down ${m.downAsk}`, "drift", drift?.toExponential(2), "=>", d.order ? JSON.stringify(d.order) : "no buy", "|", d.refused ?? d.quant.verdict);
  } catch (e) { console.log(c.coin, "error", (e as Error).message); }
}
