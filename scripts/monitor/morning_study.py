"""Morning study (the user, Nov 30 10 PM: "I want all of our mornings so far to be setup to measure this").
High-confidence setup on 1-minute data, every market in data/ (Nov 23-29): 5-10 min left, the side the coin moved toward
over 15 min (Coinbase 1-min closes), ask 65-72%, calm last minute (|1-min move| <= 2.6 bp), SOL excluded; first such
minute per market, held to the close, per $1 after the taker fee. Grouped by Pacific day and 3-hour block.
Approximation: 1-minute candles (the live bot uses ~2 s prices), so counts and win rates are a guide, not exact."""
import json, os, collections, datetime as dt, math
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
M = json.load(open(f"{D}/markets.json"))
spot = {c: {int(k): v for k, v in json.load(open(f"{D}/spot_{c}.json")).items()} for c in ("BTC", "ETH", "XRP")}
PT = dt.timezone(dt.timedelta(hours=-8))
rows = []
for m in M:
    c = m["series"].replace("KX", "").replace("15M", "")
    if c not in spot or m.get("result") not in ("yes", "no"): continue
    f = f"{D}/c_{m['ticker']}.json"
    if not os.path.exists(f): continue
    close = int(dt.datetime.fromisoformat(m["close_time"].replace("Z", "+00:00")).timestamp())
    for k in sorted(json.load(open(f)), key=lambda k: k["end"]):
        left = close - k["end"]
        if not (300 <= left <= 600): continue
        t = k["end"] - 60  # minute start of the candle that just closed
        s0, s1, s15 = spot[c].get(t), spot[c].get(t - 60), spot[c].get(t - 900)
        if not (s0 and s1 and s15) or s0 == s15: continue
        if abs(math.log(s0 / s1)) * 1e4 > 2.6: continue
        tow = "yes" if s0 > s15 else "no"
        try: ask = float(k["ac"]) * 100 if tow == "yes" else (1 - float(k["bc"])) * 100
        except (TypeError, ValueError): continue
        if not (65 <= ask <= 72): continue
        won = m["result"] == tow
        per1 = (100 / ask - 1 if won else -1) - 0.07 * (1 - ask / 100)
        when = dt.datetime.fromtimestamp(t, PT)
        rows.append((when, c, tow, ask, won, per1)); break
by_blk = collections.defaultdict(list); by_day = collections.defaultdict(list)
for r in rows:
    by_blk[f"{(r[0].hour // 3) * 3:02d}-{(r[0].hour // 3) * 3 + 3:02d}"].append(r)
    if 3 <= r[0].hour < 9: by_day[r[0].strftime("%a %b %d")].append(r)
def line(L): n = len(L); w = sum(r[4] for r in L); return f"n {n:3d}  won {w:3d} ({100*w/max(n,1):3.0f}%)  {100*sum(r[5] for r in L)/max(n,1):+6.1f}c per $1"
print("ALL HOURS by 3-hour block (Pacific):")
for b in sorted(by_blk): print(" ", b, line(by_blk[b]))
print("3-9 AM, each morning:")
for d in sorted(by_day, key=lambda d: by_day[d][0][0]): print(" ", d, line(by_day[d]))
allm = [r for L in by_day.values() for r in L]; print("  ALL MORNINGS", line(allm))

# Distance from the line (the user, Nov 30 10 PM: "yes do that"): how far the coin's price is from the window's strike
# at the buy, in bp, against the result. Halves = older / newer half of the period.
strike = {m["ticker"]: m.get("floor_strike") for m in M}
rows2 = []
for m in M:
    c = m["series"].replace("KX", "").replace("15M", "")
    if c not in spot or m.get("result") not in ("yes", "no") or not strike.get(m["ticker"]): continue
    f = f"{D}/c_{m['ticker']}.json"
    if not os.path.exists(f): continue
    close = int(dt.datetime.fromisoformat(m["close_time"].replace("Z", "+00:00")).timestamp())
    for k in sorted(json.load(open(f)), key=lambda k: k["end"]):
        left = close - k["end"]
        if not (300 <= left <= 600): continue
        t = k["end"] - 60
        s0, s1, s15 = spot[c].get(t), spot[c].get(t - 60), spot[c].get(t - 900)
        if not (s0 and s1 and s15) or s0 == s15 or abs(math.log(s0 / s1)) * 1e4 > 2.6: continue
        tow = "yes" if s0 > s15 else "no"
        try: ask = float(k["ac"]) * 100 if tow == "yes" else (1 - float(k["bc"])) * 100
        except (TypeError, ValueError): continue
        if not (65 <= ask <= 72): continue
        dist = math.log(s0 / strike[m["ticker"]]) * 1e4 * (1 if tow == "yes" else -1)  # + = on our side of the line
        won = m["result"] == tow
        rows2.append((t, dist, won, (100 / ask - 1 if won else -1) - 0.07 * (1 - ask / 100))); break
rows2.sort(); mid = rows2[len(rows2) // 2][0]
print("DISTANCE FROM THE LINE at the buy (bp, + = on our side), all hours:")
for lo, hi in ((-99, 0), (0, 2), (2, 4), (4, 6), (6, 10), (10, 99)):
    L = [r for r in rows2 if lo <= r[1] < hi]; A = [r for r in L if r[0] < mid]; B = [r for r in L if r[0] >= mid]
    if L: print(f"  {lo:>3} to {hi:<3} bp: n {len(L):3d} won {100*sum(r[2] for r in L)/len(L):3.0f}%  {100*sum(r[3] for r in L)/len(L):+6.1f}c per $1  halves {100*sum(r[3] for r in A)/max(len(A),1):+6.1f} / {100*sum(r[3] for r in B)/max(len(B),1):+6.1f}")
for cut in (2, 3, 4, 5):
    L = [r for r in rows2 if r[1] >= cut]; A = [r for r in L if r[0] < mid]; B = [r for r in L if r[0] >= mid]
    print(f"  only buy when {cut}+ bp from the line: n {len(L)} won {100*sum(r[2] for r in L)/len(L):.0f}%  {100*sum(r[3] for r in L)/len(L):+.1f}c per $1  halves {100*sum(r[3] for r in A)/max(len(A),1):+.1f} / {100*sum(r[3] for r in B)/max(len(B),1):+.1f}")
L = rows2; print(f"  all (no filter): n {len(L)} {100*sum(r[3] for r in L)/len(L):+.1f}c per $1")
