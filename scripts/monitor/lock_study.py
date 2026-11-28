exec(open("exit_study.py").read().split("def exitp")[0])
def exitp(t, arm=None, give=0.03, use_close=True):
    e = t["e"]; hit = None; peak = 0
    for n, (end, hi, lo, bid, cm, left) in enumerate(t["path"]):
        if lo <= e * 0.5: s = max(0.01, e * 0.5 - 0.01); return s - e - fee(s) - fee(e)
        if hit is None and lo <= e * 0.6: hit = n
        elif hit is not None:
            if bid >= e * 0.6: hit = None
            elif n - hit >= 1: s = max(0.01, bid - 0.01); return s - e - fee(s) - fee(e)
        if left <= 5 and bid >= 0.90: return t["settle"] - e - fee(e)
        if hi >= e * 1.25: return e * 0.25
        if arm is not None:
            # lock-in judged on the minute's closing bid (fairer than its low): armed once the best bid reached +arm
            if peak >= e * (1 + arm) and (bid if use_close else lo) <= peak - give:
                s = bid if use_close else peak - give; return s - e - fee(s) - fee(e)
            peak = max(peak, hi)
        if end - t["b0"] >= 600: return bid - e - fee(bid) - fee(e)
    return t["settle"] - e - fee(e)
def rep(lab, **k):
    r = [(exitp(t, **k), t["e"], t["t"]) for t in T]; r.sort(key=lambda x: x[2]); h = len(r) // 2
    pc = lambda s: 100 * sum(x[0] for x in s) / sum(x[1] for x in s)
    print(f"  {lab:46s} {100*sum(x[0]>0 for x in r)/len(r):.0f}% won {pc(r):+.1f}c/$1 (halves {pc(r[:h]):+.1f}/{pc(r[h:]):+.1f})")
rep("LIVE now: no lock-in")
for arm in (0.12, 0.15, 0.20):
    for give in (0.03, 0.05, 0.08):
        rep(f"lock-in: arm +{int(arm*100)}%, sell {int(give*100)}c below peak", arm=arm, give=give)
