"""Would a stop-loss on the money-maker (hourly favourite) have made more than holding to the close?
(the user, Dec 4 12:10 PM PT, after the 11:45 AM loss: "why didn't you take profits, what can we learn from this loss" -> "Fix it").
Input: data/hfav/result_stop.json from the replay (hourly_fav_scan.py logic, picks with tickers). No orders.
For each pick, Kalshi 1-minute candles from 15 min before the close: the stop sells at the first minute whose low bid on
our side is <= the stop, filled at min(stop, that minute's closing bid) - 1 point (conservative), minus the taker fee.
Reports per stop: trades, how many stopped, stopped trades that would have won anyway, cents per $1 after fees.
Usage: python3 stop_study.py"""
import json, math, os, time, urllib.request, urllib.error
HERE = os.path.dirname(os.path.abspath(__file__)); D = os.path.join(HERE, "data", "hfav")
B = "https://api.elections.kalshi.com/trade-api/v2"; UA = {"User-Agent": "monemetrics-research/1.0"}
fee = lambda p: math.ceil(7 * p * (1 - p)) / 100

def get(url):
    for i in range(30):
        time.sleep(1.2)
        try: return json.load(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=25))
        except urllib.error.HTTPError as e:
            if e.code != 429: raise
            time.sleep(min(5 + 5 * i, 60))
        except Exception: time.sleep(5)
    raise RuntimeError("refused: " + url)

def bars(r):
    p = os.path.join(D, f"path_{r['ticker']}.json")
    if os.path.exists(p): return json.load(open(p))
    c = r["close"]; d = get(f"{B}/series/KXBTCD/markets/{r['ticker']}/candlesticks?start_ts={c - 900}&end_ts={c}&period_interval=1")
    json.dump(d, open(p, "w")); return d

f = lambda x: None if x is None else float(x) * 100
rows = json.load(open(os.path.join(D, "result_stop.json")))
paths = []
for r in rows:
    out = []
    for c in bars(r).get("candlesticks", []):
        if c["end_period_ts"] <= r["close"] - 840: continue  # bought in the first minute of the window
        yb, ya = c.get("yes_bid") or {}, c.get("yes_ask") or {}
        if r["side"] == "yes": lo, cl = f(yb.get("low_dollars")), f(yb.get("close_dollars"))
        else: lo, cl = (None if ya.get("high_dollars") is None else 100 - f(ya["high_dollars"])), (None if ya.get("close_dollars") is None else 100 - f(ya["close_dollars"]))
        if lo is not None and cl is not None: out.append((lo, cl))
    paths.append(out)

def sim(stop):
    tot, n, stopped, saved_wrong = 0, 0, 0, 0
    for r, path in zip(rows, paths):
        pp = math.ceil(r["price"]) / 100; cost = pp + fee(pp)
        got = 1.0 if r["won"] else 0.0
        if stop is not None:
            for lo, cl in path:
                if lo <= stop:
                    sell = max(min(stop, cl) - 1, 0) / 100; got = sell - fee(sell) if sell > 0 else 0
                    stopped += 1; saved_wrong += r["won"]; break
        tot += (got - cost) / cost; n += 1
    return n, stopped, saved_wrong, 100 * tot / max(n, 1)

h = len(rows) // 2
print(f"money-maker replay, {len(rows)} hours, won {sum(r['won'] for r in rows)}")
for s in (None, 85, 80, 75, 70, 65, 60, 50, 40, 30):
    n, st, sw, per = sim(s)
    a = rows, paths
    print(f"stop {'hold' if s is None else str(s)+'%':>5}: stopped {st:3} (of which would have won {sw:3}), {per:+.2f}c per $1")
