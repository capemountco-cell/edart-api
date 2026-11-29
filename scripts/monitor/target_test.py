"""Replay profit targets and a skip-the-window-start filter on every real trade since
5 PM PT yesterday, using Kalshi's public trade tape over each trade's 10 minutes.

Per trade (its real entry price and size): sell at the first print >= entry*(1+target)
(a fee-free standing sell), or cut at the first print <= entry*0.5 (1c worse, taker fee),
or sell at the last print by 10 minutes (taker fee). Doubled trades are halved to a
normal bet, since that bug is fixed. Compare rows with each other (the 10% row is the
simulation's version of today's setup); prints overstate dips a little.
"""
import concurrent.futures as cf
import datetime as dt
import json
import math
import os
import statistics
import time
import urllib.request

S = os.path.dirname(os.environ.get("MONITOR_DATA", os.path.join(os.path.dirname(os.path.abspath(globals().get("__file__", "x"))), "data")))
# The diagnostics token: env var, else a local file, else none (the Monemetrics environment's proxy adds it).
T = os.environ.get("EDART_DIAG_TOKEN") or (open(f"{S}/diag-token.txt").read().strip() if os.path.exists(f"{S}/diag-token.txt") else "")
UA = {"User-Agent": "monemetrics-review/1.0"}
os.makedirs(f"{S}/tape", exist_ok=True)


def get(url, h=None):
    for i in range(8):
        try:
            return json.load(urllib.request.urlopen(urllib.request.Request(url, headers={**UA, **(h or {})}), timeout=60))
        except Exception:
            time.sleep(2 + 2 * i)
    raise SystemExit("fetch failed " + url)


ts = lambda s: dt.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
MON = {m: i + 1 for i, m in enumerate("JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split())}


def close_of(ticker):
    # KXBTC15M-26NOV271515-15 -> 2026-11-27 15:15 Eastern (EST, UTC-5 in November)
    p = ticker.split("-")[1]
    y, mo, d, hh, mm = 2000 + int(p[:2]), MON[p[2:5]], int(p[5:7]), int(p[7:9]), int(p[9:11])
    return dt.datetime(y, mo, d, hh, mm, tzinfo=dt.timezone.utc).timestamp() + 5 * 3600


def candles(tk, close):
    f = f"{S}/tape/c_{tk}.json"
    if os.path.exists(f):
        return json.load(open(f))
    series = tk.split("-")[0]
    r = get(f"https://api.elections.kalshi.com/trade-api/v2/series/{series}/markets/{tk}/candlesticks?start_ts={int(close - 960)}&end_ts={int(close)}&period_interval=1")
    out = []
    for k in r.get("candlesticks", []):
        bid, ask = k.get("yes_bid", {}), k.get("yes_ask", {})
        out.append({"end": k["end_period_ts"], "bh": bid.get("high_dollars"), "bl": bid.get("low_dollars"), "bc": bid.get("close_dollars"),
                    "ah": ask.get("high_dollars"), "al": ask.get("low_dollars"), "ac": ask.get("close_dollars")})
    json.dump(out, open(f, "w"))
    return out


fee = lambda C, p: max(1, math.ceil(7 * C * p * (1 - p) - 1e-9)) if C > 0 else 0

d = get("https://edart-api.lovable.app/api/kalshi/activity?historyDays=2", {"x-edart-diag-token": T})
trades = [t for t in d["history"]["trades"] if t["openedAt"] >= "2026-11-27T01:00" and 50 <= t["boughtAtCents"] <= 82]
trades.sort(key=lambda t: t["openedAt"])
for t in trades:
    t["a"] = ts(t["openedAt"])
    t["close"] = close_of(t["ticker"])
    t["into"] = t["a"] - (t["close"] - 900)
# halve doubled trades (cost > 1.6x the median of trades within an hour)
for t in trades:
    around = [u["costCents"] for u in trades if abs(u["a"] - t["a"]) < 3600 and u is not t]
    t["k"] = 0.5 if around and t["costCents"] > 1.6 * statistics.median(around) else 1.0


markets = sorted({(t["ticker"], t["close"]) for t in trades})
with cf.ThreadPoolExecutor(4) as ex:
    got = dict(zip([m[0] for m in markets], ex.map(lambda m: candles(*m), markets)))

paths = []
for t in trades:
    end = min(t["a"] + 600, t["close"] - 30)
    path = []
    for k in got.get(t["ticker"], []):
        # a 1-minute bar covers (end-60, end]; use bars after the buy's minute up to the exit time
        if k["end"] - 60 < t["a"] - 1e-9 or k["end"] - 60 >= end:
            continue
        f = lambda v: None if v in (None, "") else float(v) * 100
        if t["side"] == "up":
            hi, lo, cl = f(k["bh"]), f(k["bl"]), f(k["bc"])
        else:  # the Down side's bid is 100 minus the YES ask
            hi = None if f(k["al"]) is None else 100 - f(k["al"])
            lo = None if f(k["ah"]) is None else 100 - f(k["ah"])
            cl = None if f(k["ac"]) is None else 100 - f(k["ac"])
        if hi is None or lo is None:
            continue
        path.append((k["end"], hi, lo, cl))
    paths.append((t, path))


def sim(t, path, target):
    e = t["boughtAtCents"]
    C = t["contracts"] * t["k"]
    cost = t["costCents"] * t["k"]
    for _, hi, lo, cl in path:
        # inside one minute the order is unknown: count the cut first (cautious)
        if lo <= e * 0.5:
            sp = max(1, min(lo, e * 0.5) - 1)
            return C * sp - fee(C, sp / 100) - cost
        if hi >= e * (1 + target):
            return C * min(99, e * (1 + target)) - cost
    if not path:
        return t["profitCents"] * t["k"]
    sp = path[-1][3] if path[-1][3] is not None else path[-1][2]
    return C * sp - fee(C, sp / 100) - cost


cost_all = sum(t["costCents"] * t["k"] for t, _ in paths)
print(f"{len(paths)} trades since 5 PM PT yesterday (doubled ones halved); actual result {sum(t['profitCents'] * t['k'] for t, _ in paths):+.0f}c")
print("target | all trades                | skip first 60s            | skip first 120s")
for target in (0.10, 0.15, 0.20, 0.25, 0.30):
    row = []
    for skip in (0, 60, 120):
        sel = [(t, p) for t, p in paths if t["into"] >= skip]
        r = [sim(t, p, target) for t, p in sel]
        c = sum(t["costCents"] * t["k"] for t, _ in sel) or 1
        w = sum(x > 0.5 for x in r)
        row.append(f"{len(sel):3d} tr {w:3d} won {sum(r):+6.0f}c {100 * sum(r) / c:+5.2f}c/$1")
    print(f"  {int(target * 100):2d}%  | " + " | ".join(row))
