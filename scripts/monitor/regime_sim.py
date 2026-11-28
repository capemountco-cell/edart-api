src = open("improve_scan.py").read().split("base=run()")[0]
src = src.replace("if mv<minA or", "if (mv<minA and not REGIME(cn,t0,side,m)) or")
g = {}; exec(src, g); run, spot, math, ts = g["run"], g["spot"], g["math"], g["ts"]
import collections
COINS = list(spot.keys())
def agree(t0, side, thr):
    sg = 1 if side == "yes" else -1; n = 0; tot = 0
    for c in COINS:
        a, b5 = spot[c].get(t0), spot[c].get(t0 - 300)
        if a is None or b5 is None: continue
        tot += 1
        if math.log(a / b5) * sg >= thr: n += 1
    return n, tot
def sim(rr, frac=0.06, floor=1.0):
    bal = 24.0; peak = bal; dd = 0; st = 0; P = C = 0; w = 0
    for x in rr:
        bet = max(floor, bal * frac)
        if x[4] >= 0.0008: bet *= 1.5
        bet *= 0.5 if st >= 3 else 0.75 if st >= 2 else 1
        bet = min(bet, bal); ret = x[1] / x[2]; bal += bet * ret
        st = st + 1 if ret < 0 else 0; P += x[1]; C += x[2]; w += ret > 0
        peak = max(peak, bal); dd = max(dd, 1 - bal / peak)
    return bal, dd, len(rr), 100 * w / max(1, len(rr)), 100 * P / max(C, 1e-9)
base = dict(lock=None, hi_c=0.80, soft=0.40, hard=0.50)
def show(lab, regime):
    g["REGIME"] = regime
    r = sorted(run(**base)); h = len(r) // 2
    pc = lambda s: 100 * sum(x[1] for x in s) / sum(x[2] for x in s)
    for since, sl in (("2026-11-25T22:00", "2.5d"), ("2026-11-23", "5.2d")):
        rr = [x for x in r if x[3] >= since]; b, dd, n, w, p = sim(rr)
        print(f"  {lab:46s} {sl}: {n:3d} trades {w:3.0f}% won {p:+5.1f}c/$1 -> ${b:6.2f} (drop {100*dd:.0f}%)", end="")
        if sl == "5.2d": print(f"  halves {pc(r[:h]):+.1f}/{pc(r[h:]):+.1f}")
        else: print()
show("signal A always ON", lambda c, t, s, m: False)
show("signal A always OFF", lambda c, t, s, m: True)
for k, thr in ((3, 0.0004), (4, 0.0004), (4, 0.0002), (5, 0.0002), (3, 0.0008)):
    show(f"OFF when {k}+ coins moved >={thr*100:.2f}% our way", lambda c, t, s, m, k=k, thr=thr: agree(t, s, thr)[0] >= k)
def pt_hour(t): return ((t // 3600) - 8) % 24
for a, b in ((6, 16), (8, 16), (0, 8), (16, 24)):
    show(f"OFF {a}:00-{b}:00 PT (time-based)", lambda c, t, s, m, a=a, b=b: a <= pt_hour(t) < b)
