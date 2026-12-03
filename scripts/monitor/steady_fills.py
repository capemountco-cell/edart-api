#!/usr/bin/env python3
"""Steady-favourite test (97-99.9%, last 5-35 s): every buy order by size, filled or not. Orders are kept in
steady_orders.json next to this script (the activity endpoint only returns the last 50), so run it every check."""
import json, os, urllib.request
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
STORE = os.path.join(HERE, "steady_orders.json")
SERIES = ("KXGOLD15M", "KXCOPPER15M", "KXNATGAS15M", "KXCOFFEE15M", "KXINX15M", "KXNDQ15M", "KXDJIA15M", "KX10YRRATE15M", "KXEURUSD15M",
          "KXGBPUSD15M", "KXAUDUSD15M", "KXUSDJPY15M", "KXUSDCAD15M", "KXUSDMXN15M", "KXBCH15M", "KXADA15M", "KXTON15M")
SINCE = "2026-12-03T19:00:00"

d = json.load(urllib.request.urlopen(urllib.request.Request("https://edart-api.lovable.app/api/kalshi/activity?historyDays=1", headers={"User-Agent": "monemetrics-review/1.0"}), timeout=60))
store = json.load(open(STORE)) if os.path.exists(STORE) else {}
for o in d.get("orders", []):
    if o["created_time"] < SINCE or not o["ticker"].startswith(tuple(s + "-" for s in SERIES)):
        continue
    # A NO buy shows as side=no/buy, or as a YES sell; the price paid is the bought side's price.
    buy_no = (o["side"] == "no" and o["action"] == "buy") or (o["side"] == "yes" and o["action"] == "sell")
    buy_yes = o["side"] == "yes" and o["action"] == "buy"
    if not (buy_no or buy_yes):
        continue
    price = float(o["no_price_dollars"] if buy_no else o["yes_price_dollars"]) * 100
    if price < 96.5:
        continue
    cnt, filled = float(o["initial_count_fp"]), float(o["fill_count_fp"])
    store[o.get("order_id") or (o["created_time"] + o["ticker"])] = {"t": o["created_time"], "ticker": o["ticker"], "side": "no" if buy_no else "yes", "price": round(price, 1),
                                                                     "betCents": round(cnt * price), "count": cnt, "filled": filled}
json.dump(store, open(STORE, "w"), indent=0)
by = defaultdict(lambda: [0, 0, 0.0])
for r in store.values():
    k = min((1, 10, 25, 50, 100, 200), key=lambda s: abs(s - r["betCents"]))
    by[k][0] += 1; by[k][1] += r["filled"] >= r["count"] - 1e-9; by[k][2] += r["filled"] / r["count"] if r["count"] else 0
for r in sorted(store.values(), key=lambda r: r["t"])[-10:]:
    print(r["t"][11:19], r["ticker"], r["side"], f'{r["price"]}%', f'{r["betCents"]}c', "filled" if r["filled"] >= r["count"] - 1e-9 else f'filled {r["filled"]}/{r["count"]}')
for k in sorted(by):
    n, full, part = by[k]
    print(f"SIZE {k:>3}c: {n} tries, {full} filled in full ({100 * full / n:.0f}%), {100 * part / n:.0f}% of contracts filled")
