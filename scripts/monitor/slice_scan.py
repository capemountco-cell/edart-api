"""Slice scan: which kinds of trades are losing money, so a losing pattern can't hide.

Run: python3 -I slice_scan.py [days]   (default 7)
Slices live trades (bought at 50c+) by time left at entry, entry price, coin, side and Pacific hour block.
Prints every slice with 15+ trades, flags LOSING slices (-5c per $1 or worse with 30+ trades, or both halves negative and -3c or worse)
and prints the average win vs average loss with the win rate needed to break even.

Why it exists (2026-11-29): early buys (10-13 min left) lost in every replay and live for days, and nobody
sliced by entry timing until the user asked about confidence. This scan runs on every strategy check.
"""
import collections
import datetime as dt
import json
import os
import re
import sys
import time
import urllib.request

DAYS = int(sys.argv[1]) if len(sys.argv) > 1 else 7
T = os.environ.get("EDART_DIAG_TOKEN", "")
ET = dt.timezone(dt.timedelta(hours=-5))
PT = dt.timezone(dt.timedelta(hours=-8))
MONTHS = {m: i + 1 for i, m in enumerate("JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split())}


def get(url):
    for i in range(5):
        try:
            req = urllib.request.Request(url, headers={**({"x-edart-diag-token": T} if T else {}), "User-Agent": "monemetrics-review/1.0"})
            return json.load(urllib.request.urlopen(req, timeout=120))
        except Exception:
            time.sleep(3 + 2 * i)
    print("SCAN FAILED: the diagnostics page didn't answer")
    sys.exit(2)


def secs_left(t):
    m = re.search(r"-(\d\d)([A-Z]{3})(\d\d)(\d\d)(\d\d)-", t["ticker"])
    if not m:
        return None
    close = dt.datetime(2000 + int(m.group(1)), MONTHS[m.group(2)], int(m.group(3)), int(m.group(4)), int(m.group(5)), tzinfo=ET)
    return (close - dt.datetime.fromisoformat(t["openedAt"].replace("Z", "+00:00"))).total_seconds()


d = get(f"https://edart-api.lovable.app/api/kalshi/activity?historyDays={DAYS}")
trades = sorted((t for t in d["history"]["trades"] if t["boughtAtCents"] >= 50), key=lambda t: t["openedAt"])
if not trades:
    print("NO TRADES")
    sys.exit(0)
mid = trades[len(trades) // 2]["openedAt"]


def bucket_left(s):
    if s is None:
        return "?"
    for lo, name in ((780, "13+ min"), (600, "10-13 min"), (300, "5-10 min"), (0, "<5 min")):
        if s >= lo:
            return name
    return "<5 min"


def bucket_px(p):
    return "50-64c" if p < 65 else "65-72c" if p <= 72 else "73-80c" if p <= 80 else "81c+"


dims = {
    "time left": lambda t: bucket_left(secs_left(t)),
    "price": lambda t: bucket_px(t["boughtAtCents"]),
    "coin": lambda t: t["coin"],
    "side": lambda t: t["side"],
    "PT hours": lambda t: f"{(dt.datetime.fromisoformat(t['openedAt'].replace('Z', '+00:00')).astimezone(PT).hour // 3) * 3:02d}-{(dt.datetime.fromisoformat(t['openedAt'].replace('Z', '+00:00')).astimezone(PT).hour // 3) * 3 + 3:02d}",
}
flags = []
for dim, f in dims.items():
    g = collections.defaultdict(list)
    for t in trades:
        g[f(t)].append(t)
    for k, ts in sorted(g.items()):
        if len(ts) < 15:
            continue
        cost = sum(t["costCents"] for t in ts) or 1
        p = sum(t["profitCents"] for t in ts)
        won = sum(t["profitCents"] > 0 for t in ts) / len(ts)
        halves = []
        for part in ([t for t in ts if t["openedAt"] < mid], [t for t in ts if t["openedAt"] >= mid]):
            c = sum(t["costCents"] for t in part)
            halves.append(100 * sum(t["profitCents"] for t in part) / c if c else None)
        per = 100 * p / cost
        # LOSING: -5c per $1 or worse overall (n 30+), or both halves negative and -3c or worse overall.
        # (The first version needed both halves under -5c and missed the 10-13 min slice at -7.5c, halves -0.4 / -13.6.)
        losing = (len(ts) >= 30 and per <= -5) or (per <= -3 and all(h is not None and h < 0 for h in halves))
        line = f"{dim:9} {k:10} n={len(ts):3d} won {won:.0%} {p / 100:+7.2f} {100 * p / cost:+6.1f}c/$1 halves {halves[0] if halves[0] is not None else float('nan'):+.1f} / {halves[1] if halves[1] is not None else float('nan'):+.1f}"
        print(("LOSING " if losing else "       ") + line)
        if losing:
            flags.append(f"{dim} {k}")
w = [t["profitCents"] for t in trades if t["profitCents"] > 0]
l = [-t["profitCents"] for t in trades if t["profitCents"] <= 0]
aw, al = (sum(w) / len(w) if w else 0), (sum(l) / len(l) if l else 0)
print(f"WIN/LOSS avg win {aw / 100:+.2f} vs avg loss {-al / 100:+.2f}; break-even needs {al / (aw + al):.0%} wins, actual {len(w) / len(trades):.0%} over {len(trades)} trades")
if len(w) / len(trades) < al / (aw + al):
    flags.append(f"wins too small for the losses ({len(w) / len(trades):.0%} won, {al / (aw + al):.0%} needed)")
print("FLAGS " + ("; ".join(flags) if flags else "none"))
