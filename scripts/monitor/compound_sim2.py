src = open("improve_scan.py").read().split("base=run()")[0]
g = {}; exec(src, g); run, ts = g["run"], g["ts"]
r = sorted(run(lock=None, hi_c=0.80, soft=0.40, hard=0.50))
def sim(rr, frac, floor, streak_on=True, strong=True):
    bal = 24.0; peak = bal; dd = 0; st = 0
    for x in rr:
        bet = max(floor, bal * frac)
        if strong and x[4] >= 0.0008: bet *= 1.5
        if streak_on: bet *= 0.5 if st >= 3 else 0.75 if st >= 2 else 1
        bet = min(bet, bal)
        ret = x[1] / x[2]; bal += bet * ret
        st = st + 1 if ret < 0 else 0
        peak = max(peak, bal); dd = max(dd, 1 - bal / peak)
    return bal, dd
for since, lab in (("2026-11-25T22:00", "Wed night -> this morning (103 trades, 2.5 days)"), ("2026-11-23", "full 5.2 days (204 trades)")):
    rr = [x for x in r if x[3] >= since]; print(lab)
    for name, frac, floor in (("Level 3, real 6% (no $1 minimum)", 0.06, 0), ("Level 3 with $1 minimum (live now)", 0.06, 1.0), ("Level 2, real 4.5%", 0.045, 0)):
        b, dd = sim(rr, frac, floor); b0, dd0 = sim(rr, frac, floor, streak_on=False)
        print(f"  {name:38s} ${b:6.2f} (worst drop {100*dd:.0f}%)   without streak shrink ${b0:6.2f} (worst drop {100*dd0:.0f}%)")
