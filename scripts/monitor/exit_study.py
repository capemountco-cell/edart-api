src = open("improve_scan.py").read().split("base=run()")[0]
g = {}; exec(src, g)
M, bars_of, f, ts, spot, fee, math = g["M"], g["bars_of"], g["f"], g["ts"], g["spot"], g["fee"], g["math"]
def trades():
    out = []
    for m in M:
        cn = m["series"].replace("KX","").replace("15M",""); bars = bars_of(m)
        if len(bars) < 5: continue
        close = ts(m["close_time"]); om = (f(bars[0]["bc"]) + f(bars[0]["ac"])) / 2; op = {"yes": om, "no": 1 - om}
        sp = spot.get(cn, {})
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
            mv = math.log(a / b5) * sg
            if mv < 0.0004: break
            path = []
            for j in range(i + 1, len(bars)):
                x = bars[j]
                if side == "yes": hi, lo, bid = f(x["bh"]), f(x["bl"]), f(x["bc"])
                else: hi, lo, bid = (1 - f(x["al"]) if f(x["al"]) is not None else None), (1 - f(x["ah"]) if f(x["ah"]) is not None else None), 1 - f(x["ac"])
                if None in (hi, lo, bid): continue
                tm = int(x["end"]) // 60 * 60 - 60
                s1, s0 = sp.get(tm), sp.get(tm - 60)
                cm = None if s1 is None or s0 is None else math.log(s1 / s0) * sg
                path.append((x["end"], hi, lo, bid, cm, (close - x["end"]) / 60))
            out.append(dict(e=ask, b0=b["end"], path=path, settle=1 if m["result"] == side else 0, mv=mv, t=m["close_time"]))
            break
    return out
T = trades()
def exitp(t, ride_thr=None, trail=0.05, settle_at=None, settle_left=3):
    e = t["e"]; hit = None; riding = False; peak = 0
    for n, (end, hi, lo, bid, cm, left) in enumerate(t["path"]):
        if not riding:
            if lo <= e * 0.5: s = max(0.01, e * 0.5 - 0.01); return s - e - fee(s) - fee(e)
            if hit is None and lo <= e * 0.6: hit = n
            elif hit is not None:
                if bid >= e * 0.6: hit = None
                elif n - hit >= 1: s = max(0.01, bid - 0.01); return s - e - fee(s) - fee(e)
        if settle_at is not None and left <= settle_left and bid >= settle_at: return t["settle"] - e - fee(e)
        if not riding and hi >= e * 1.25:
            if ride_thr is not None and cm is not None and cm >= ride_thr:
                riding = True; peak = hi
            else: return e * 0.25
        if riding:
            peak = max(peak, hi)
            if lo <= peak - trail: s = peak - trail; return s - e - fee(s)
        if not riding and end - t["b0"] >= 600: return bid - e - fee(bid) - fee(e)
    return t["settle"] - e - fee(e)
def rep(lab, **k):
    r = [(exitp(t, **k), t["e"], t["t"]) for t in T]; r.sort(key=lambda x: x[2]); h = len(r) // 2
    pc = lambda s: 100 * sum(x[0] for x in s) / sum(x[1] for x in s)
    print(f"  {lab:52s} {len(r)} trades {100*sum(x[0]>0 for x in r)/len(r):.0f}% won {pc(r):+.1f}c/$1 (halves {pc(r[:h]):+.1f}/{pc(r[h:]):+.1f})")
rep("LIVE: sell at +25%")
for thr in (0.0, 0.0002, 0.0005):
    for tr in (0.03, 0.05, 0.08):
        rep(f"ride past +25% if coin moved >={thr*100:.2f}% our way last min, trail {int(tr*100)}c", ride_thr=thr, trail=tr)
for sa, sl in ((0.90, 3), (0.90, 5), (0.85, 3), (0.95, 5)):
    rep(f"hold to settle if bid >= {int(sa*100)}c with <= {sl} min left", settle_at=sa, settle_left=sl)
