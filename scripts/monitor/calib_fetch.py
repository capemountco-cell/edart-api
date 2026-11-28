"""Collect settled Kalshi 15-minute crypto markets (last DAYS days) and their 1-minute candles.
Writes calib/markets.json and calib/c_<ticker>.json. Safe to re-run (cached)."""
import concurrent.futures as cf
import datetime as dt
import json
import os
import sys
import time
import urllib.request

S = os.environ.get("MONITOR_DATA", os.path.join(os.path.dirname(os.path.abspath(globals().get("__file__", "x"))), "data"))
os.makedirs(S, exist_ok=True)
B = "https://api.elections.kalshi.com/trade-api/v2"
UA = {"User-Agent": "monemetrics-research/1.0"}
DAYS = float(sys.argv[1]) if len(sys.argv) > 1 else 5
SERIES = ["KXBTC15M", "KXETH15M", "KXSOL15M", "KXXRP15M", "KXDOGE15M", "KXZEC15M"]


def get(url):
    for i in range(10):
        try:
            return json.load(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60))
        except Exception:
            time.sleep(1.5 * (i + 1))
    return None


now = time.time()
since = int(now - DAYS * 86400)
markets = []
for s in SERIES:
    cur = ""
    while True:
        r = get(f"{B}/markets?series_ticker={s}&status=settled&min_close_ts={since}&limit=1000" + (f"&cursor={cur}" if cur else ""))
        if not r:
            break
        for m in r.get("markets", []):
            if m.get("result") in ("yes", "no"):
                markets.append({k: m.get(k) for k in ("ticker", "result", "floor_strike", "open_time", "close_time", "expiration_value")} | {"series": s})
        cur = r.get("cursor") or ""
        if not cur:
            break
print(len(markets), "settled markets", flush=True)
json.dump(markets, open(f"{S}/markets.json", "w"))


def candles(m):
    f = f"{S}/c_{m['ticker']}.json"
    if os.path.exists(f):
        return
    o = int(dt.datetime.fromisoformat(m["open_time"].replace("Z", "+00:00")).timestamp())
    c = int(dt.datetime.fromisoformat(m["close_time"].replace("Z", "+00:00")).timestamp())
    r = get(f"{B}/series/{m['series']}/markets/{m['ticker']}/candlesticks?start_ts={o - 60}&end_ts={c}&period_interval=1")
    if r is None:
        return
    out = []
    for k in r.get("candlesticks", []):
        b, a = k.get("yes_bid", {}), k.get("yes_ask", {})
        out.append({"end": k["end_period_ts"], "bc": b.get("close_dollars"), "ac": a.get("close_dollars"),
                    "bh": b.get("high_dollars"), "bl": b.get("low_dollars"), "ah": a.get("high_dollars"), "al": a.get("low_dollars")})
    json.dump(out, open(f, "w"))
    time.sleep(0.15)


done = 0
with cf.ThreadPoolExecutor(4) as ex:
    for _ in ex.map(candles, markets):
        done += 1
        if done % 300 == 0:
            print(done, "candles", flush=True)
print("done", done, flush=True)
