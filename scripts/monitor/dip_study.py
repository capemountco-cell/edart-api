src = open("improve_scan.py").read().split("base=run()")[0]
g = {}; exec(src, g)
M, bars_of, f, ts, spot, fee, math = g["M"], g["bars_of"], g["f"], g["ts"], g["spot"], g["fee"], g["math"]
import collections
rows = []
for m in M:
    cn = m["series"].replace("KX","").replace("15M",""); bars = bars_of(m)
    if len(bars) < 5: continue
    close = ts(m["close_time"]); om = (f(bars[0]["bc"]) + f(bars[0]["ac"])) / 2; op = {"yes": om, "no": 1 - om}
    strike = m["floor_strike"]; sp = spot.get(cn, {})
    for i in range(1, len(bars)):
        b, pb = bars[i], bars[i-1]; left = (close - b["end"]) / 60
        if left > 12 or left < 10: continue
        mm = (f(b["bc"]) + f(b["ac"])) / 2; pm = (f(pb["bc"]) + f(pb["ac"])) / 2
        if mm == pm: continue
        side = "yes" if mm > pm else "no"; sg = 1 if side == "yes" else -1
        ask = f(b["ac"]) if side == "yes" else 1 - f(b["bc"])
        if not (0.58 <= ask <= 0.80) or ask > op[side] + 1e-9: continue
        t0 = int(b["end"]) // 60 * 60 - 60; a, b5 = sp.get(t0), sp.get(t0 - 300)
        if a is None or b5 is None: break
        if math.log(a / b5) * sg < 0.0004: break
        e = ask; path = []
        for j in range(i + 1, len(bars)):
            x = bars[j]
            if side == "yes": hi, lo, bid = f(x["bh"]), f(x["bl"]), f(x["bc"])
            else: hi, lo, bid = (1 - f(x["al"]) if f(x["al"]) is not None else None), (1 - f(x["ah"]) if f(x["ah"]) is not None else None), 1 - f(x["ac"])
            if None in (hi, lo, bid): continue
            path.append((x["end"], hi, lo, bid))
        settle = 1 if m["result"] == side else 0
        # first dip to -40%
        k = next((n for n, p in enumerate(path) if p[2] <= e * 0.6), None)
        if k is None: break
        # target hit before dip? then not a dip trade
        if any(p[1] >= e * 1.25 for p in path[:k]): break
        tdip = path[k][0]; tm = int(tdip) // 60 * 60 - 60
        s_now, s_prev = sp.get(tm), sp.get(tm - 60)
        dist = None if s_now is None else (s_now - strike) / strike * sg   # >0: coin still on our side of the target
        mv1 = None if (s_now is None or s_prev is None) else math.log(s_now / s_prev) * sg
        def exit_with(soft, hard, grace_min, hold=600):
            hit = None
            for n, (end, hi, lo, bid) in enumerate(path):
                if lo <= e * (1 - hard): s = max(0.01, e * (1 - hard) - 0.01); return s - e - fee(s) - fee(e)
                if hit is None and lo <= e * (1 - soft): hit = n
                elif hit is not None:
                    if bid >= e * (1 - soft): hit = None
                    elif n - hit >= grace_min: s = max(0.01, bid - 0.01); return s - e - fee(s) - fee(e)
                if hi >= e * 1.25: return e * 0.25
                if end - b["end"] >= hold: return bid - e - fee(bid) - fee(e)
            return settle - e - fee(e)
        rows.append(dict(coin=cn, e=e, left=(close - tdip) / 60, mins_in=(tdip - b["end"]) / 60, dist=dist, mv1=mv1,
            cut=exit_with(0.40, 0.50, 1), old=exit_with(0.50, 0.60, 1), wide=exit_with(0.40, 0.75, 3), settle=settle))
        break
print(len(rows), "buys dipped to -40% before hitting +25%")
def summ(lab, R):
    if not R: print(f"  {lab:42s} none"); return
    s = lambda k: 100 * sum(r[k] for r in R) / sum(r["e"] for r in R)
    rec = sum(r["wide"] > 0 for r in R)
    print(f"  {lab:42s} n={len(R):3d} recovered-to-win {rec:2d}  cut-40/50 {s('cut'):+6.1f}c  old-50/60 {s('old'):+6.1f}c  hold-to-75%/3min {s('wide'):+6.1f}c per $1")
summ("ALL dips", rows)
summ("coin still on our side of target", [r for r in rows if r["dist"] is not None and r["dist"] > 0])
summ("coin crossed against us", [r for r in rows if r["dist"] is not None and r["dist"] <= 0])
summ("coin moving back our way (last min)", [r for r in rows if r["mv1"] is not None and r["mv1"] > 0])
summ("coin still moving against us", [r for r in rows if r["mv1"] is not None and r["mv1"] <= 0])
summ("on our side AND moving back", [r for r in rows if r["dist"] and r["dist"] > 0 and r["mv1"] and r["mv1"] > 0])
summ("dip with 6+ min left", [r for r in rows if r["left"] >= 6])
summ("dip with <6 min left", [r for r in rows if r["left"] < 6])
summ("dip within 2 min of buying", [r for r in rows if r["mins_in"] <= 2])
summ("dip later than 2 min", [r for r in rows if r["mins_in"] > 2])
