import os
"""Cheap-contract (long-shot) test on settled Kalshi 15-minute crypto markets.
Rule: the first minute in a market where a side's ask is in [LO,HI] with left in [A,B] minutes; buy at the ask, hold to
settlement. One buy per market. Taker fee ceil(7*C*P*(1-P)) per contract (1 contract approx); also shown fee-free (maker).
Usage: longshot_test.py [since_iso]  (only markets closing after since_iso; default all)."""
import json,os,sys,math,datetime as dt,collections
S=os.environ.get("MONITOR_DATA", os.path.join(os.path.dirname(os.path.abspath(globals().get("__file__", "x"))), "data"))
ts=lambda s: dt.datetime.fromisoformat(s.replace("Z","+00:00")).timestamp()
since=ts(sys.argv[1]) if len(sys.argv)>1 else 0
M=[m for m in json.load(open(f"{S}/markets.json")) if ts(m["close_time"])>since]
def f(x):
    try: return float(x)
    except: return None
def run(LO,HI,A,B,taker=True,group=None):
    out=collections.defaultdict(list)
    for m in M:
        p=f"{S}/c_{m['ticker']}.json"
        if not os.path.exists(p): continue
        close=ts(m["close_time"])
        for b in json.load(open(p)):
            left=(close-b["end"])/60
            if not (A<=left<B): continue
            yb,ya=f(b["bc"]),f(b["ac"])
            if yb is None or ya is None or not 0<yb<ya<1: continue
            for side,ask in (("yes",ya),("no",1-yb)):
                if LO<=ask<=HI:
                    fee=math.ceil(7*ask*(1-ask))/100 if taker else 0
                    pnl=(1 if m["result"]==side else 0)-ask-fee
                    day=dt.datetime.utcfromtimestamp(close-8*3600).strftime("%a %m-%d")
                    key={"day":day,"coin":m["series"][2:-3],None:"all"}[group]
                    out[key].append((pnl,ask,pnl>0)); break
            else: continue
            break
    return out
def show(o,lab=""):
    for k in sorted(o):
        r=o[k]; c=sum(x[1] for x in r)
        print(f"   {lab}{k:10s} {len(r):4d} buys  won {100*sum(x[2] for x in r)/len(r):4.1f}%  avg paid {100*c/len(r):4.1f}c  {100*sum(x[0] for x in r)/c:+6.1f}c per $1")
print(f"{len(M)} settled markets" + (f" closing after {sys.argv[1]}" if since else ""))
for LO,HI in ((0.05,0.10),(0.10,0.15),(0.05,0.15),(0.15,0.25)):
    for A,B in ((10,14.01),(7,10),(4,7)):
        o=run(LO,HI,A,B)["all"] if run(LO,HI,A,B) else []
        if not o: continue
        c=sum(x[1] for x in o)
        print(f"{int(LO*100):2d}-{int(HI*100):2d}c, {A:2.0f}-{B:2.0f} min left: {len(o):4d} buys won {100*sum(x[2] for x in o)/len(o):4.1f}% avg paid {100*c/len(o):4.1f}c  taker {100*sum(x[0] for x in o)/c:+6.1f}c/$1")
print("\n5-15c with 10-14 min left, by day (taker fee):"); show(run(0.05,0.15,10,14.01,group="day"))
print("by coin:"); show(run(0.05,0.15,10,14.01,group="coin"))
print("fee-free (resting order filled at the same price):"); show(run(0.05,0.15,10,14.01,taker=False))
