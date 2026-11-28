exec(open("exit_study.py").read().split("def exitp")[0])
def exitp(t, hold=600):
    e = t["e"]; hit = None
    for n, (end, hi, lo, bid, cm, left) in enumerate(t["path"]):
        if lo <= e * 0.5: s = max(0.01, e * 0.5 - 0.01); return s - e - fee(s) - fee(e)
        if hit is None and lo <= e * 0.6: hit = n
        elif hit is not None:
            if bid >= e * 0.6: hit = None
            elif n - hit >= 1: s = max(0.01, bid - 0.01); return s - e - fee(s) - fee(e)
        if left <= 5 and bid >= 0.90: return t["settle"] - e - fee(e)
        if hi >= e * 1.25: return e * 0.25
        if end - t["b0"] >= hold: return bid - e - fee(bid) - fee(e)
    return t["settle"] - e - fee(e)
def rep(lab, **k):
    r = [(exitp(t, **k), t["e"], t["t"]) for t in T]; r.sort(key=lambda x: x[2]); h = len(r) // 2
    pc = lambda s: 100 * sum(x[0] for x in s) / sum(x[1] for x in s)
    print(f"  {lab:30s} {100*sum(x[0]>0 for x in r)/len(r):.0f}% won {pc(r):+.1f}c/$1 (halves {pc(r[:h]):+.1f}/{pc(r[h:]):+.1f})")
for h in (420, 540, 600, 660, 720, 9999): rep(f"sell after {h//60} min" if h < 9999 else "hold to close", hold=h)
