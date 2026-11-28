exec(open("full_review.py").read().split("def run(lo_c")[0])
# Find trades that reached +15..+24% (not yet +25%) and then dipped >=3c from their best: the "84c then dip" moment.
rows = []
for m in M:
    cn = m["series"].replace("KX","").replace("15M",""); bars = bars_of(m)
    if len(bars) < 5: continue
    close = ts(m["close_time"]); om = (f(bars[0]["bc"]) + f(bars[0]["ac"])) / 2; op = {"yes": om, "no": 1 - om}
    sp = spot.get(cn, {}); strike = m["floor_strike"]
    for i in range(1, len(bars)):
        b, pb = bars[i], bars[i-1]; left = (close - b["end"]) / 60
        if left > 13 or left < 10: continue
        mm = (f(b["bc"]) + f(b["ac"])) / 2; pm = (f(pb["bc"]) + f(pb["ac"])) / 2
        if mm == pm: continue
        side = "yes" if mm > pm else "no"; sg = 1 if side == "yes" else -1
        ask = f(b["ac"]) if side == "yes" else 1 - f(b["bc"])
        if not (0.58 <= ask <= 0.80) or ask > op[side] + 1e-9: continue
        t0 = int(b["end"]) // 60 * 60 - 60; a, b5 = sp.get(t0), sp.get(t0 - 300)
        if a is None or b5 is None: break
        mv = math.log(a / b5) * sg
        if mv < 0.0004 and not agree(t0, side, 0.0002) >= 6: break
        e = ask; peak = 0; hit = None; moment = None; res = None
        for j in range(i + 1, len(bars)):
            x = bars[j]
            if side == "yes": hi, lo, bid = f(x["bh"]), f(x["bl"]), f(x["bc"])
            else: hi, lo, bid = (1 - f(x["al"]) if f(x["al"]) is not None else None), (1 - f(x["ah"]) if f(x["ah"]) is not None else None), 1 - f(x["ac"])
            if None in (hi, lo, bid): continue
            if moment is None and peak >= e * 1.15 and bid <= peak - 0.03 and hi < e * 1.25:
                tm = int(x["end"]) // 60 * 60 - 60; s1 = sp.get(tm)
                dist = None if s1 is None else (s1 - strike) / strike * sg
                others = sum(1 for c in COINS if c != cn and spot[c].get(tm) and spot[c].get(tm - 60) and math.log(spot[c][tm] / spot[c][tm - 60]) * sg < 0)
                moment = dict(bid=bid, dist=dist, others=others, left=(close - x["end"]) / 60)
            if lo <= e * 0.5: res = max(0.01, e * 0.5 - 0.01) - e; break
            if hit is None and lo <= e * 0.6: hit = j
            elif hit is not None:
                if bid >= e * 0.6: hit = None
                elif j - hit >= 1: res = bid - e; break
            if (close - x["end"]) / 60 <= 5 and bid >= 0.90: res = (1 if m["result"] == side else 0) - e; break
            if hi >= e * 1.25: res = e * 0.25; break
            peak = max(peak, hi)
            if x["end"] - b["end"] >= 600: res = bid - e; break
        if res is None: res = (1 if m["result"] == side else 0) - e
        if moment: rows.append(dict(e=e, hold=res, sell=moment["bid"] - e - fee(moment["bid"]), **moment))
        break
print(len(rows), "trades reached +15-24% then dipped 3c+ (the DOGE moment)")
def g(lab, R):
    if not R: print(f"  {lab:50s} none"); return
    h = sum(r["hold"] for r in R); s = sum(r["sell"] for r in R); E = sum(r["e"] for r in R)
    print(f"  {lab:50s} n={len(R):3d}  keep holding {100*h/E:+6.1f}c/$1   sell at the dip {100*s/E:+6.1f}c/$1   {'SELL better' if s > h else 'hold better'}")
g("all", rows)
for lo_, hi_ in ((None, 0.0005), (0.0005, 0.0015), (0.0015, None)):
    g(f"coin past the target line by {lo_ or 0:.2%}-{hi_ or 1:.2%}", [r for r in rows if r["dist"] is not None and (lo_ is None or r["dist"] >= lo_) and (hi_ is None or r["dist"] < hi_)])
g("coin back on the wrong side of the line", [r for r in rows if r["dist"] is not None and r["dist"] < 0])
for k in (3, 4, 5):
    g(f"{k}+ other coins moving against us that minute", [r for r in rows if r["others"] >= k])
g("6+ min left at the dip", [r for r in rows if r["left"] >= 6]); g("<6 min left at the dip", [r for r in rows if r["left"] < 6])
