"""Paper test of hourly Bitcoin (Kalshi KXBTCD): the "buy with 10-13 min left" rule, no orders.
Out-of-sample from PAPER_FROM (the variant was picked as best of 9 on Nov 23-28, so only hours after that count).
Rule (same as the 15-minute bot): among the 9 strikes nearest Bitcoin's hour-open price, a side priced 58-80c
(nearest 68c), rising over the last minute, no higher than its hour-open price, Bitcoin up 0.04%+ its way in
5 min; one trade an hour. Exits: +25% target, -40% cut (2 bars) / -50% hard stop, hold to settle at 90c+ with
<=5 min left, otherwise sell after 10 min. Taker fees on both sides.
Go-live bar (agreed with the user): positive over 50-100 paper trades with +2c per $1 or more in both halves.
Usage: python3 hourly_paper.py [from_iso]   (downloads new hours incrementally; slow on first run, Kalshi rate limits)"""
import json, math, os, sys, time, collections, datetime as dt, urllib.request, urllib.error
HERE = os.path.dirname(os.path.abspath(__file__)); D = os.path.join(HERE, "data", "hourly"); os.makedirs(D, exist_ok=True)
PAPER_FROM = sys.argv[1] if len(sys.argv) > 1 else "2026-11-29T03:00:00Z"
B = "https://api.elections.kalshi.com/trade-api/v2"; UA = {"User-Agent": "monemetrics-research/1.0"}
ts = lambda s: int(dt.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp())
F = lambda x: float(x) if x not in (None, "") else None
fee = lambda p: math.ceil(7 * p * (1 - p)) / 100
def g(u):
    for i in range(10):
        time.sleep(0.5)
        try: return json.load(urllib.request.urlopen(urllib.request.Request(B + u, headers=UA), timeout=20))
        except urllib.error.HTTPError as e:
            if e.code != 429: raise
            time.sleep(min(2 + 2 * i, 10))
    raise RuntimeError("Kalshi kept rate-limiting")
def spot_at(t):
    rows = json.load(urllib.request.urlopen(urllib.request.Request(f"https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60&start={time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(t - 600))}&end={time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(t + 3600))}", headers=UA), timeout=30))
    return {int(r[0]): r[4] for r in rows}
# 1) settled hourly events since PAPER_FROM, 9 strikes nearest the hour-open price
idx_p = os.path.join(D, "paper_index.json"); idx = json.load(open(idx_p)) if os.path.exists(idx_p) else {}
start = ts(PAPER_FROM); cur = None; spot = {}
while True:
    d = g("/events?series_ticker=KXBTCD&status=settled&limit=25&with_nested_markets=true" + (f"&cursor={cur}" if cur else ""))
    stop = False
    for e in d["events"]:
        ms = [m for m in e["markets"] if m.get("strike_type") == "greater" and m.get("floor_strike")]
        if not ms: continue
        o, c = ts(ms[0]["open_time"]), ts(ms[0]["close_time"])
        if c - o != 3600: continue
        if o < start: stop = True; continue
        if e["event_ticker"] in idx: continue
        sp = spot_at(o); spot.update(sp); s0 = sp.get(o) or sp.get(o - 60)
        if not s0: continue
        idx[e["event_ticker"]] = {"open": o, "close": c, "spot": {str(k): v for k, v in sp.items()},
                                  "markets": [{"ticker": m["ticker"], "strike": m["floor_strike"], "result": m["result"]} for m in sorted(ms, key=lambda m: abs(m["floor_strike"] - s0))[:9]]}
    cur = d.get("cursor")
    if stop or not cur or not d["events"]: break
json.dump(idx, open(idx_p, "w"))
for ev in idx.values():
    for m in ev["markets"]:
        p = os.path.join(D, f"c_{m['ticker']}.json")
        if not os.path.exists(p): json.dump(g(f"/series/KXBTCD/markets/{m['ticker']}/candlesticks?start_ts={ev['open']}&end_ts={ev['close']}&period_interval=1")["candlesticks"], open(p, "w"))
# 2) the rule, one trade an hour
def bars(t):
    out = {}
    for k in json.load(open(os.path.join(D, f"c_{t}.json"))):
        ya, yb = k.get("yes_ask", {}), k.get("yes_bid", {})
        b = dict(end=k["end_period_ts"], ac=F(ya.get("close_dollars")), ah=F(ya.get("high_dollars")), al=F(ya.get("low_dollars")), bc=F(yb.get("close_dollars")), bh=F(yb.get("high_dollars")), bl=F(yb.get("low_dollars")))
        if None not in b.values(): out[b["end"]] = b
    return out
trades = []
for evt, ev in sorted(((k, v) for k, v in idx.items() if v["open"] >= start), key=lambda kv: kv[1]["open"]):
    o, c = ev["open"], ev["close"]; sp = {int(k): v for k, v in ev["spot"].items()}
    ms = [(m, bars(m["ticker"])) for m in ev["markets"]]
    for tmin in range(o + 120, c, 60):
        left = (c - tmin) / 60
        if left > 14 or left < 10: continue
        a, b5 = sp.get(tmin - 60), sp.get(tmin - 360)
        if a is None or b5 is None: continue
        best = None
        for m, bs in ms:
            b = bs.get(tmin + 60) or bs.get(tmin); pb = bs.get((b["end"] if b else 0) - 60)
            if not b or not pb or not bs: continue
            first = bs[min(bs)]; om = (first["bc"] + first["ac"]) / 2; mm = (b["bc"] + b["ac"]) / 2; pm = (pb["bc"] + pb["ac"]) / 2
            if mm == pm: continue
            side = "yes" if mm > pm else "no"; sg = 1 if side == "yes" else -1
            ask = b["ac"] if side == "yes" else 1 - b["bc"]; opn = om if side == "yes" else 1 - om
            if not (0.58 <= ask <= 0.80) or ask > opn + 1e-9 or math.log(a / b5) * sg < 0.0004: continue
            if (c - b["end"]) / 60 > 13 or (c - b["end"]) / 60 < 10: continue
            if best is None or abs(ask - 0.68) < abs(best[2] - 0.68): best = (m, bs, ask, side, b)
        if not best: continue
        m, bs, e, side, b = best; pnl = None; below = 0; how = "settled"
        for t in sorted(k for k in bs if k > b["end"]):
            x = bs[t]; lj = (c - x["end"]) / 60
            hi_, lo_, bid = (x["bh"], x["bl"], x["bc"]) if side == "yes" else (1 - x["al"], 1 - x["ah"], 1 - x["ac"])
            if hi_ >= e * 1.25: pnl, how = e * 0.25, "+25% target"; break
            if lo_ <= e * 0.5: pnl, how = -e * 0.5, "-50% stop"; break
            below = below + 1 if bid <= e * 0.6 else 0
            if below >= 2: pnl, how = bid - e, "-40% cut"; break
            if lj <= 5 and bid >= 0.90: break
            if (x["end"] - b["end"]) / 60 >= 10: pnl, how = bid - e, "sold after 10 min"; break
        if pnl is None: pnl = (1 - e) if (m["result"] == "yes") == (side == "yes") else -e; pnl -= fee(e)
        else: pnl -= fee(e) + fee(min(0.99, max(0.01, e + pnl)))
        trades.append(dict(hour=time.strftime("%m-%d %H:%M", time.gmtime(o)), ticker=m["ticker"], side=side, e=e, pnl=pnl, how=how)); break
print(f"hourly paper test since {PAPER_FROM}: {sum(v['open'] >= start for v in idx.values())} settled hours, {len(trades)} paper trades")
for t in trades: print(f"  {t['hour']}Z {t['ticker']} {'above' if t['side']=='yes' else 'below'} at {100*t['e']:.0f}c -> {t['how']}, {100*t['pnl']/t['e']:+.0f}% ({100*t['pnl']:+.1f}c)")
if trades:
    n = len(trades); h = n // 2; pc = lambda r: 100 * sum(x["pnl"] for x in r) / max(1e-9, sum(x["e"] for x in r))
    rr = [x["pnl"] / x["e"] for x in trades]; mu = sum(rr) / n; sd = (sum((v - mu) ** 2 for v in rr) / max(1, n - 1)) ** .5
    print(f"TALLY: {n} trades, {sum(x['pnl']>0 for x in trades)} won, {pc(trades):+.1f}c per $1, halves {pc(trades[:h]):+.1f}/{pc(trades[h:]):+.1f}, t={mu/(sd/n**.5) if sd and n>1 else 0:+.2f}  (go-live bar: 50-100 trades, +2c+ in both halves)")
