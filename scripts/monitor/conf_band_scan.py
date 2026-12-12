"""Lower-confidence paper replay (the user, Dec 8 10:26 AM PT: "we're really good at picking winners now, doesn't that mean we can go after coins at slightly lower confidence ... can't we do paper trading to see"). Same as hourly_fav_scan.py but every price band 75-80/80-85/85-90/90-95 is replayed on the same hours. Original doc: Does the hourly favourite (the Bitcoin rule that works) hold up on other coins' hourly ladders? (the user, Nov 30 4:20 PM
PT: "So if hourly is working did we look into all hourly markets?" -> "Yes do both"). No orders.
Rule replayed exactly as live (hourly.ts hourlyFavStep): 15 min before an hourly close, on the ladder ("greater" strikes),
take the side priced 90-95% (YES at the ask, NO = 100 - YES bid) nearest the middle of the band, hold to settlement.
Prices from Kalshi 1-minute candles at close-900 s; the strike search starts at the coin's Coinbase price and walks
outward (a few reads per hour instead of the whole ladder, because Kalshi rate-limits this machine hard).
Taker fee ceil(0.07 * p * (1-p) * 100)/100 per contract. Reports per coin: trades, won %, avg price, won minus price,
cents per $1 after fees, both halves.
Usage: python3 hourly_fav_scan.py [hours_back=72] [series...]   (caches in data/hfav; resumable)"""
import json, math, os, sys, time, datetime as dt, urllib.request, urllib.error
HERE = os.path.dirname(os.path.abspath(__file__)); D = os.path.join(HERE, "data", "hfav"); os.makedirs(D, exist_ok=True)
HOURS = int(sys.argv[1]) if len(sys.argv) > 1 else 72
SERIES = sys.argv[2:] or ["KXBTCD"]
COIN = {"KXBTCD": "BTC-USD", "KXETHD": "ETH-USD", "KXSOLD": "SOL-USD", "KXXRPD": "XRP-USD", "KXDOGED": "DOGE-USD"}
B = "https://api.elections.kalshi.com/trade-api/v2"; UA = {"User-Agent": "monemetrics-research/1.0"}
ts = lambda s: int(dt.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp())
fee = lambda p: math.ceil(7 * p * (1 - p)) / 100

def get(url, kalshi=True):
    for i in range(30):
        time.sleep(1.2 if kalshi else 0.4)
        try: return json.load(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=25))
        except urllib.error.HTTPError as e:
            if e.code != 429: raise
            time.sleep(min(5 + 5 * i, 60))
        except Exception: time.sleep(5)
    raise RuntimeError("refused: " + url)

def cached(name, fn):
    p = os.path.join(D, name.replace("/", "_") + ".json")
    if os.path.exists(p): return json.load(open(p))
    v = fn(); json.dump(v, open(p, "w")); return v

def spot_at(product, t):
    rows = cached(f"spot_{product}_{t // 3600}", lambda: get(f"https://api.exchange.coinbase.com/products/{product}/candles?granularity=60&start={time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(t - 300))}&end={time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(t + 60))}", kalshi=False))
    best = min(rows, key=lambda r: abs(r[0] - t), default=None)
    return best[4] if best else None

def cents(x):
    try: return round(float(x) * 100, 1)
    except (TypeError, ValueError): return None

def price_at(series, ticker, t):
    d = cached(f"c_{ticker}_{t}", lambda: get(f"{B}/series/{series}/markets/{ticker}/candlesticks?start_ts={t - 180}&end_ts={t}&period_interval=1"))
    cs = [c for c in d.get("candlesticks", []) if c["end_period_ts"] <= t]
    if not cs: return None
    c = cs[-1]
    ya, yb = cents((c.get("yes_ask") or {}).get("close_dollars")), cents((c.get("yes_bid") or {}).get("close_dollars"))
    return ya, yb

BANDS = [(75, 80), (80, 85), (85, 90), (90, 95)]
rows = []
now = int(time.time())
for S in SERIES:
    evs, cur = [], None
    while True:
        d = get(f"{B}/events?series_ticker={S}&status=settled&limit=100&with_nested_markets=true" + (f"&cursor={cur}" if cur else ""))
        stop = False
        for e in d.get("events", []):
            ms = [m for m in e["markets"] if m.get("strike_type") == "greater" and m.get("floor_strike") is not None and m.get("result") in ("yes", "no")]
            if not ms: continue
            c = ts(ms[0]["close_time"])
            if c < now - HOURS * 3600: stop = True; continue
            if c % 3600: continue
            evs.append((c, ms))
        cur = d.get("cursor")
        if stop or not cur or not d.get("events"): break
    for c, ms in sorted(evs, key=lambda x: x[0]):
        t = c - 900
        sp = spot_at(COIN[S], t) if S in COIN else None
        order = sorted(ms, key=lambda m: abs(m["floor_strike"] - sp)) if sp else ms
        sides, beyond = [], set()
        for i, m in enumerate(order):
            if i >= 16: break
            pr = price_at(S, m["ticker"], t)
            if not pr:
                if sp: beyond.add("up" if m["floor_strike"] > sp else "down")
                if len(beyond) == 2: break
                continue
            ya, yb = pr
            for side, p in (("yes", ya), ("no", None if yb is None else round(100 - yb, 1))):
                if p is None or p >= 100: continue
                if 75 <= p <= 95: sides.append((side, p, m))
                if p > 95: beyond.add("up" if m["floor_strike"] > (sp or 0) else "down")
            if len(beyond) == 2: break
        for lo, hi in BANDS:
            cs = [x for x in sides if lo <= x[1] <= hi]
            if not cs: continue
            side, p, m = min(cs, key=lambda x: abs(x[1] - (lo + hi) / 2))
            won = m["result"] == side
            pp = math.ceil(p) / 100
            per1 = ((1 if won else 0) - pp - fee(pp)) / (pp + fee(pp))
            rows.append(dict(band=f"{lo}-{hi}", close=c, side=side, price=p, won=won, per1=per1))
        print(time.strftime("%m-%d %H:%M", time.gmtime(c)), len(sides), "sides", flush=True)

def line(name, rs):
    if not rs: print(f"{name:10} none"); return
    n = len(rs); w = sum(r["won"] for r in rs) / n; p = sum(r["price"] for r in rs) / n
    h = n // 2; a, b = rs[:h], rs[h:]
    hv = lambda L: (100 * sum(r["per1"] for r in L) / len(L)) if L else float("nan")
    print(f"{name:10} n={n:3} won {100*w:5.1f}%  avg price {p:5.1f}%  won-minus-price {100*w - p:+5.1f} pts  {hv(rs):+5.1f}c per $1 after fees  halves {hv(a):+.1f} / {hv(b):+.1f}")
print("\n== price-band replay, KXBTCD, last", HOURS, "hours, 15 min before the close, held to the close")
for lo, hi in BANDS: line(f"{lo}-{hi}%", sorted([r for r in rows if r["band"] == f"{lo}-{hi}"], key=lambda r: r["close"]))
json.dump(rows, open(os.path.join(D, "bands_result.json"), "w"))
