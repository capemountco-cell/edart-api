"""Replay of the user's idea (Nov 28 ~9 PM PT, Kalshi feed screenshots of 3c / 18c hourly BTC strikes paying 31x / 3x):
buy cheap sides (2-15c) of Kalshi hourly Bitcoin above/below markets (KXBTCD) and hold to the settlement. No orders.
For each settled hour since FROM: strikes within +/- $900 of the hour-open price, 1-minute candles; at 45, 30 and 15 min
left, every side (Up = YES ask, Down = 100 - YES bid) priced in a bucket is one paper buy of $1.90 (our Level 3 bet).
Taker fee on the whole order: ceil(0.07 * n * p * (1-p)) dollars, n = contracts. Reports by price bucket and minutes left.
Usage: python3 hourly_longshot.py [hours_back=72]   (slow: Kalshi rate limits; caches candles in data/hourly_ls)"""
import json, math, os, sys, time, collections, datetime as dt, urllib.request, urllib.error
HERE = os.path.dirname(os.path.abspath(__file__)); D = os.path.join(HERE, "data", "hourly_ls"); os.makedirs(D, exist_ok=True)
HOURS = int(sys.argv[1]) if len(sys.argv) > 1 else 72
B = "https://api.elections.kalshi.com/trade-api/v2"; UA = {"User-Agent": "monemetrics-research/1.0"}
ts = lambda s: int(dt.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp())
F = lambda x: float(x) if x not in (None, "") else None
def g(u):
    for i in range(12):
        time.sleep(0.6)
        try: return json.load(urllib.request.urlopen(urllib.request.Request(B + u, headers=UA), timeout=20))
        except urllib.error.HTTPError as e:
            if e.code != 429: raise
            time.sleep(min(2 + 2 * i, 12))
        except Exception: time.sleep(3)
    raise RuntimeError("Kalshi kept refusing")
start = int(time.time()) - HOURS * 3600
idx_p = os.path.join(D, "index.json"); idx = json.load(open(idx_p)) if os.path.exists(idx_p) else {}
OFFLINE = os.environ.get("OFFLINE") == "1"  # OFFLINE=1: no Kalshi calls, use only the candles already saved
cur = None
while not OFFLINE:
    d = g("/events?series_ticker=KXBTCD&status=settled&limit=25&with_nested_markets=true" + (f"&cursor={cur}" if cur else ""))
    stop = False
    for e in d["events"]:
        ms = [m for m in e["markets"] if m.get("strike_type") == "greater" and m.get("floor_strike") and m.get("result") in ("yes", "no")]
        if not ms: continue
        o, c = ts(ms[0]["open_time"]), ts(ms[0]["close_time"])
        if c - o != 3600: continue
        if o < start: stop = True; continue
        idx[e["event_ticker"]] = {"open": o, "close": c, "markets": [{"ticker": m["ticker"], "strike": m["floor_strike"], "result": m["result"]} for m in ms]}
    cur = d.get("cursor")
    if stop or not cur or not d["events"]: break
json.dump(idx, open(idx_p, "w"))
def spot_open(o):
    r = json.load(urllib.request.urlopen(urllib.request.Request(f"https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60&start={time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(o - 120))}&end={time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(o + 60))}", headers=UA), timeout=30))
    return r[-1][3] if r else None
buys = []
# newest hours first and strikes nearest the price first, so a partial download covers the latest hours
for evt, ev in sorted(((k, v) for k, v in idx.items() if v["open"] >= start), key=lambda kv: -kv[1]["open"]):
    s0 = ev.get("s0") or (None if OFFLINE else spot_open(ev["open"])); ev["s0"] = s0
    if not s0: continue
    near = [m for m in ev["markets"] if abs(m["strike"] - s0) <= 900]
    miss = [m["ticker"] for m in near if not os.path.exists(os.path.join(D, f"c_{m['ticker']}.json"))]
    if miss and not OFFLINE:  # one batch call for the whole hour (Kalshi /markets/candlesticks), 25 tickers at a time
        for i in range(0, len(miss), 25):
            try:
                got = g(f"/markets/candlesticks?market_tickers={','.join(miss[i:i+25])}&start_ts={ev['open']}&end_ts={ev['close']}&period_interval=1")
                for x in got.get("markets", []): json.dump(x.get("candlesticks", []), open(os.path.join(D, f"c_{x['market_ticker']}.json"), "w"))
            except Exception as x: print("batch skip", evt, x)
    for m in sorted(near, key=lambda m: abs(m["strike"] - s0)):
        p = os.path.join(D, f"c_{m['ticker']}.json")
        if not os.path.exists(p) and OFFLINE: continue
        if not os.path.exists(p):
            try: json.dump(g(f"/series/KXBTCD/markets/{m['ticker']}/candlesticks?start_ts={ev['open']}&end_ts={ev['close']}&period_interval=1")["candlesticks"], open(p, "w"))
            except Exception as x: print("skip", m["ticker"], x); continue
        bars = {k["end_period_ts"]: k for k in json.load(open(p))}
        for left in (45, 30, 15):
            k = bars.get(ev["close"] - left * 60)
            if not k: continue
            ya, yb = F(k.get("yes_ask", {}).get("close_dollars")), F(k.get("yes_bid", {}).get("close_dollars"))
            for side, ask in (("yes", ya), ("no", None if yb is None else round(1 - yb, 2))):
                if ask is None or not 0.01 <= ask <= 0.15: continue
                n = max(1, int(1.90 / ask)); cost = n * ask; fee = math.ceil(7 * n * ask * (1 - ask)) / 100
                settle = n if m["result"] == side else 0
                # The user's take-profit idea (Nov 28 ~10 PM PT: "even 3% to 6% is $1 turned into $2"): sell the
                # first minute the bid we could sell at reaches mult x the price paid; otherwise hold to the settle.
                later = [bars[t] for t in sorted(bars) if ev["close"] - left * 60 < t < ev["close"]]
                tp = {}
                for mult in (1.5, 2.0, 3.0):
                    out = None
                    for k2 in later:
                        if side == "yes": b2 = F(k2.get("yes_bid", {}).get("close_dollars"))
                        else:
                            a2 = F(k2.get("yes_ask", {}).get("close_dollars")); b2 = None if a2 is None else round(1 - a2, 2)
                        if b2 is not None and b2 >= mult * ask: out = b2; break
                    if out is None: tp[mult] = (settle - cost - fee, False)
                    else: tp[mult] = (n * out - cost - fee - math.ceil(7 * n * out * (1 - out)) / 100, True)
                buys.append(dict(hour=ev["open"], left=left, ask=ask, won=m["result"] == side, cost=cost, pnl=settle - cost - fee, pnl0=settle - cost, tp=tp))
    json.dump(idx, open(idx_p, "w"))
def show(rows, lab):
    if not rows: print(f"{lab:>22}: none"); return
    c = sum(r["cost"] for r in rows); p = sum(r["pnl"] for r in rows); p0 = sum(r["pnl0"] for r in rows)
    hrs = collections.defaultdict(float)
    for r in rows: hrs[r["hour"]] += r["pnl"]
    h = sorted(hrs); half = len(h) // 2
    a = sum(hrs[x] for x in h[:half]) / max(1e-9, sum(r["cost"] for r in rows if r["hour"] in set(h[:half])))
    b = sum(hrs[x] for x in h[half:]) / max(1e-9, sum(r["cost"] for r in rows if r["hour"] in set(h[half:])))
    print(f"{lab:>22}: {len(rows):4d} buys in {len(h):3d} hours, {sum(r['won'] for r in rows)/len(rows)*100:5.1f}% won, avg price {sum(r['ask'] for r in rows)/len(rows)*100:4.1f}c, "
          f"per $1 {p/c*100:+6.1f}c taker ({p0/c*100:+6.1f}c fee-free), halves {a*100:+6.1f}/{b*100:+6.1f}c, total ${p:+.2f} on ${c:.0f} bet")
print(f"hourly BTC long shots, {len(idx)} settled hours since {time.strftime('%Y-%m-%d %H:%M', time.gmtime(start))} UTC")
for lo, hi in ((0.01, 0.03), (0.04, 0.06), (0.07, 0.10), (0.11, 0.15)):
    for left in (45, 30, 15):
        show([r for r in buys if lo <= r["ask"] <= hi + 1e-9 and r["left"] == left], f"{int(lo*100)}-{int(hi*100)}c, {left} min left")
show([r for r in buys if r["ask"] <= 0.06], "ALL 1-6c")
show(buys, "ALL 1-15c")
print("\nTAKE-PROFIT (sell the first minute the bid reaches N x the price paid, else hold to the settle; taker fees both ways):")
for mult in (1.5, 2.0, 3.0):
    for lo, hi in ((0.01, 0.03), (0.04, 0.06), (0.07, 0.10), (0.11, 0.15)):
        for left in (45, 30, 15):
            rows = [dict(r, pnl=r["tp"][mult][0], pnl0=r["tp"][mult][0], won=r["tp"][mult][1]) for r in buys if lo <= r["ask"] <= hi + 1e-9 and r["left"] == left]
            show(rows, f"x{mult} {int(lo*100)}-{int(hi*100)}c {left}m")
