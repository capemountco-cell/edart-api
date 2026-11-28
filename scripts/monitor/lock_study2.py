exec(open("exit_study.py").read().split("def exitp")[0])
def exitp(t, arm=0.15, give=0.05, after=300, cm_against=None):
    e = t["e"]; hit = None; peak = 0
    for n, (end, hi, lo, bid, cm, left) in enumerate(t["path"]):
        if lo <= e * 0.5: s = max(0.01, e * 0.5 - 0.01); return s - e - fee(s) - fee(e)
        if hit is None and lo <= e * 0.6: hit = n
        elif hit is not None:
            if bid >= e * 0.6: hit = None
            elif n - hit >= 1: s = max(0.01, bid - 0.01); return s - e - fee(s) - fee(e)
        if left <= 5 and bid >= 0.90: return t["settle"] - e - fee(e)
        if hi >= e * 1.25: return e * 0.25
        held = end - t["b0"]
        cond = held >= after and (cm_against is None or (cm is not None and cm <= -cm_against))
        if arm is not None and cond and peak >= e * (1 + arm) and bid <= peak - give:
            return bid - e - fee(bid) - fee(e)
        peak = max(peak, hi)
        if held >= 600: return bid - e - fee(bid) - fee(e)
    return t["settle"] - e - fee(e)
def rep(lab, **k):
    r = [(exitp(t, **k), t["e"], t["t"]) for t in T]; r.sort(key=lambda x: x[2]); h = len(r) // 2
    pc = lambda s: 100 * sum(x[0] for x in s) / sum(x[1] for x in s)
    print(f"  {lab:60s} {100*sum(x[0]>0 for x in r)/len(r):.0f}% won {pc(r):+.1f}c/$1 (halves {pc(r[:h]):+.1f}/{pc(r[h:]):+.1f})")
rep("LIVE now: no lock-in", arm=None)
for after in (300, 420, 480):
    for arm, give in ((0.15, 0.05), (0.20, 0.05), (0.10, 0.05)):
        rep(f"lock-in only after {after//60} min held: arm +{int(arm*100)}%, give {int(give*100)}c", arm=arm, give=give, after=after)
for th in (0.0, 0.0003):
    rep(f"lock-in +15%/5c only when the coin itself turns against us (>={th*100:.2f}%)", arm=0.15, give=0.05, after=0, cm_against=th)
