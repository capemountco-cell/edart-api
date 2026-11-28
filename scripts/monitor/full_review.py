src = open("improve_scan.py").read().split("def run(")[0]
g = {}; exec(src, g)
M, bars_of, f, ts, spot, fee, math = g["M"], g["bars_of"], g["f"], g["ts"], g["spot"], g["fee"], g["math"]
import collections
COINS = list(spot.keys())
def agree(t0, side, thr):
    sg = 1 if side == "yes" else -1; n = 0
    for c in COINS:
        a, b5 = spot[c].get(t0), spot[c].get(t0 - 300)
        if a is not None and b5 is not None and math.log(a / b5) * sg >= thr: n += 1
    return n
pth = lambda t: int(((t // 3600) - 8) % 24)
def run(lo_c=0.58, hi_c=0.80, maxrise=0.0, maxleft=13, minleft=10, minA=0.0004, aoff=lambda c, t, s: agree(t, s, 0.0002) >= 5,
        target=0.25, soft=0.40, hard=0.50, grace=1, hold=600, settle=(0.90, 5), coins=None, hours=None):
    out = []
    for m in M:
        cn = m["series"].replace("KX","").replace("15M","")
        if coins and cn not in coins: continue
        bars = bars_of(m)
        if len(bars) < 5: continue
        close = ts(m["close_time"]); om = (f(bars[0]["bc"]) + f(bars[0]["ac"])) / 2; op = {"yes": om, "no": 1 - om}
        sp = spot.get(cn, {})
        for i in range(1, len(bars)):
            b, pb = bars[i], bars[i-1]; left = (close - b["end"]) / 60
            if left > maxleft or left < minleft: continue
            if hours and pth(b["end"]) not in hours: continue
            mm = (f(b["bc"]) + f(b["ac"])) / 2; pm = (f(pb["bc"]) + f(pb["ac"])) / 2
            if mm == pm: continue
            side = "yes" if mm > pm else "no"; sg = 1 if side == "yes" else -1
            ask = f(b["ac"]) if side == "yes" else 1 - f(b["bc"])
            if not (lo_c <= ask <= hi_c) or ask > op[side] + maxrise + 1e-9: continue
            t0 = int(b["end"]) // 60 * 60 - 60; a, b5 = sp.get(t0), sp.get(t0 - 300)
            if a is None or b5 is None: break
            mv = math.log(a / b5) * sg
            if minA is not None and mv < minA and not (aoff and aoff(cn, t0, side)): break
            e = ask; hit = None; pnl = None
            for j in range(i + 1, len(bars)):
                x = bars[j]
                if side == "yes": hi, lo, bid = f(x["bh"]), f(x["bl"]), f(x["bc"])
                else: hi, lo, bid = (1 - f(x["al"]) if f(x["al"]) is not None else None), (1 - f(x["ah"]) if f(x["ah"]) is not None else None), 1 - f(x["ac"])
                if None in (hi, lo, bid): continue
                if lo <= e * (1 - hard): s = max(0.01, e * (1 - hard) - 0.01); pnl = s - e - fee(s) - fee(e); break
                if hit is None and lo <= e * (1 - soft): hit = j
                elif hit is not None:
                    if bid >= e * (1 - soft): hit = None
                    elif j - hit >= grace: s = max(0.01, bid - 0.01); pnl = s - e - fee(s) - fee(e); break
                if settle and (close - x["end"]) / 60 <= settle[1] and bid >= settle[0]: pnl = (1 if m["result"] == side else 0) - e - fee(e); break
                if hi >= e * (1 + target): pnl = e * target; break
                if x["end"] - b["end"] >= hold: pnl = bid - e - fee(bid) - fee(e); break
            if pnl is None: pnl = (1 if m["result"] == side else 0) - e - fee(e)
            out.append(dict(t=m["close_time"], pnl=pnl, e=e, mv=mv, cn=cn, h=pth(b["end"])))
            break
    return sorted(out, key=lambda r: r["t"])
def grow(r, strong=True, streak=True):
    bal = 24.0; st = 0
    for x in r:
        bet = max(1.0, bal * 0.06)
        if strong and x["mv"] >= 0.0008: bet *= 1.5
        if streak: bet *= 0.5 if st >= 3 else 0.75 if st >= 2 else 1
        bet = min(bet, bal); ret = x["pnl"] / x["e"]; bal += bet * ret; st = st + 1 if ret < 0 else 0
    return bal
pc = lambda s: 100 * sum(x["pnl"] for x in s) / max(1e-9, sum(x["e"] for x in s))
BASE = None
def rep(lab, r=None, **k):
    global BASE
    r = r if r is not None else run(**k); h = len(r) // 2; b = grow(r)
    if BASE is None: BASE = b
    flag = "  <-- better" if b > BASE * 1.03 and pc(r[:h]) >= pc(BASE_R[:len(BASE_R)//2]) - 0.3 and pc(r[h:]) >= pc(BASE_R[len(BASE_R)//2:]) - 0.3 else ""
    print(f"  {lab:48s} {len(r):3d} tr {100*sum(x['pnl']>0 for x in r)/max(1,len(r)):3.0f}% {pc(r):+5.1f}c/$1 halves {pc(r[:h]):+5.1f}/{pc(r[h:]):+5.1f}  $24->${b:6.2f}{flag}")
BASE_R = run(); rep("LIVE SETUP", BASE_R)
print("don't chase"); rep("off", maxrise=0.5); rep("allow +2c", maxrise=0.02); rep("allow +5c", maxrise=0.05)
print("price band"); [rep(f"{int(a*100)}-{int(b*100)}c", lo_c=a, hi_c=b) for a, b in ((0.55,0.80),(0.60,0.80),(0.58,0.75),(0.58,0.85),(0.62,0.80))]
print("buy timing (min left)"); [rep(f"{b}-{a} min left", maxleft=a, minleft=b) for a, b in ((14,10),(12,10),(13,9),(13,11))]
print("signal A"); rep("always on", aoff=None); rep("always off", minA=None); rep("off when 4+ coins trend", aoff=lambda c,t,s: agree(t,s,0.0002)>=4); rep("off when 6 coins trend", aoff=lambda c,t,s: agree(t,s,0.0002)>=6)
rep("off 0-8 AM PT only", aoff=lambda c,t,s: pth(t) < 8); rep("on only 0-8 AM PT", aoff=lambda c,t,s: pth(t) >= 8)
print("exits"); [rep(f"target +{int(x*100)}%", target=x) for x in (0.20, 0.30)]; rep("cut -50/-60 (old)", soft=0.5, hard=0.6); rep("cut -35/-45", soft=0.35, hard=0.45); rep("grace 2 min", grace=2); rep("no grace", grace=0)
rep("hold-to-settle off", settle=None); rep("settle at 85c/5min", settle=(0.85,5)); rep("sell after 8 min", hold=480)
r = BASE_R
print("sizing (same trades)"); print(f"  live $24->${grow(r):.2f} | no 1.5x strong ${grow(r, strong=False):.2f} | no streak shrink ${grow(r, streak=False):.2f}")
print("by Pacific time (live trades)")
for a, b in ((0,4),(4,8),(8,12),(12,16),(16,20),(20,24)):
    s = [x for x in r if a <= x["h"] < b]; print(f"  {a:2d}-{b:2d}h PT {len(s):3d} tr {pc(s):+6.1f}c/$1")
print("by coin"); [print(f"  {c:5s} {len([x for x in r if x['cn']==c]):3d} tr {pc([x for x in r if x['cn']==c]):+6.1f}c/$1") for c in sorted(set(x['cn'] for x in r))]
print("by entry price")
for a, b in ((0.58,0.64),(0.64,0.70),(0.70,0.75),(0.75,0.81)):
    s = [x for x in r if a <= x["e"] < b]; print(f"  {int(a*100)}-{int(b*100)}c {len(s):3d} tr {pc(s):+6.1f}c/$1")
