import os
"""Variants of the CURRENT rules (signal A 0.04%, don't chase, 2-min wait, grace cut -50%/60s/-65%, lock +20/3,
+25% target) replayed on 5.5 days of settled markets. Harsh 1-min replay: compare rows. Half-split for robustness."""
import json,os,math,datetime as dt,collections,statistics as stt,glob
S = os.environ.get("MONITOR_DATA", os.path.join(os.path.dirname(os.path.abspath(globals().get("__file__", "x"))), "data"))
ts=lambda s: dt.datetime.fromisoformat(s.replace("Z","+00:00")).timestamp()
fee=lambda p: math.ceil(7*p*(1-p))/100
f=lambda x: float(x) if x not in (None,"") else None
M=list({m["ticker"]: m for p in sorted(glob.glob(f"{S}/markets*.json")) for m in json.load(open(p))}.values())
spot={os.path.basename(p)[5:-5]:{int(k):v for k,v in json.load(open(p)).items()} for p in glob.glob(f"{S}/spot_*.json")}
BARS={}
def bars_of(m):
    if m["ticker"] not in BARS:
        p=f"{S}/c_{m['ticker']}.json"
        BARS[m["ticker"]]=[b for b in json.load(open(p)) if f(b["bc"]) is not None and f(b["ac"]) is not None] if os.path.exists(p) else []
    return BARS[m["ticker"]]
def run(maxrise=0.0,lo_c=0.58,hi_c=0.75,minA=0.0004,target=0.25,lock=0.20,give=0.03,soft=0.5,hard=0.65,grace=1,hold=600,maxleft=12,minleft=10,coin=None,minA_max=None):
    out=[]
    for m in M:
        cn=m["series"].replace("KX","").replace("15M","")
        if coin and cn!=coin: continue
        bars=bars_of(m)
        if len(bars)<5: continue
        close=ts(m["close_time"]); om=(f(bars[0]["bc"])+f(bars[0]["ac"]))/2; op={"yes":om,"no":1-om}
        for i in range(1,len(bars)):
            b,pb=bars[i],bars[i-1]; left=(close-b["end"])/60
            if left>maxleft or left<minleft: continue
            mm=(f(b["bc"])+f(b["ac"]))/2; pm=(f(pb["bc"])+f(pb["ac"]))/2
            if mm==pm: continue
            side="yes" if mm>pm else "no"
            ask=f(b["ac"]) if side=="yes" else 1-f(b["bc"])
            if not (lo_c<=ask<=hi_c) or ask>op[side]+maxrise+1e-9: continue
            sp=spot.get(cn,{}); t0=int(b["end"])//60*60-60; a,b5=sp.get(t0),sp.get(t0-300)
            if a is None or b5 is None: break
            mv=math.log(a/b5)*(1 if side=="yes" else -1)
            if mv<minA or (minA_max is not None and mv>=minA_max): break
            e=ask; peak=e; armed=False; pnl=None; hit=None
            for j in range(i+1,len(bars)):
                x=bars[j]
                if side=="yes": hi,lo,bid=f(x["bh"]),f(x["bl"]),f(x["bc"])
                else: hi,lo,bid=(1-f(x["al"]) if f(x["al"]) is not None else None),(1-f(x["ah"]) if f(x["ah"]) is not None else None),1-f(x["ac"])
                if None in (hi,lo,bid): continue
                if lo<=e*(1-hard): s=max(0.01,e*(1-hard)-0.01); pnl=s-e-fee(s)-fee(e); break
                if hit is None and lo<=e*(1-soft): hit=j
                elif hit is not None:
                    if bid>=e*(1-soft): hit=None
                    elif j-hit>=grace: s=max(0.01,bid-0.01); pnl=s-e-fee(s)-fee(e); break
                if lock and armed and lo<=peak-give: s=peak-give; pnl=s-e-fee(s)-fee(e); break
                if hi>=e*(1+target): pnl=min(0.99,e*(1+target))-e-fee(e)*0; pnl=e*target; break
                peak=max(peak,hi); armed=armed or (lock and peak>=e*(1+lock))
                if x["end"]-b["end"]>=hold: pnl=bid-e-fee(bid)-fee(e); break
            if pnl is None: pnl=(1 if m["result"]==side else 0)-e-fee(e)
            out.append((close,pnl,e,m["close_time"],mv)); break
    return out
def rep(lab,r):
    if not r: print(f"  {lab:40s} none"); return
    r=sorted(r); h=len(r)//2
    pd=lambda s: 100*sum(x[1] for x in s)/sum(x[2] for x in s)
    byw=collections.defaultdict(float)
    for x in r: byw[x[3]]+=x[1]
    print(f"  {lab:40s} {len(r):3d} buys {100*sum(x[1]>0 for x in r)/len(r):3.0f}% won {pd(r):+6.1f}c/$1 (halves {pd(r[:h]):+5.1f}/{pd(r[h:]):+5.1f}) worst win {100*min(byw.values()):+4.0f}c")
base=run(); rep("CURRENT RULES",base)
print("profit target:"); [rep(f"  target +{int(t*100)}%",run(target=t)) for t in (0.15,0.20,0.30,0.35,0.40)]
print("lock-in:"); rep("  lock-in off",run(lock=None)); [rep(f"  lock arms +{int(l*100)}%",run(lock=l)) for l in (0.12,0.15,0.25)]
print("price range:"); [rep(f"  {int(a*100)}-{int(b*100)}c",run(lo_c=a,hi_c=b)) for a,b in ((0.58,0.70),(0.58,0.80),(0.60,0.75),(0.62,0.75),(0.55,0.75))]
print("buy timing (minutes left):"); [rep(f"  {a}-{b} min left",run(maxleft=b,minleft=a)) for a,b in ((10,13),(11,12),(9,12),(8,12))]
print("max hold:"); [rep(f"  sell by {h//60} min",run(hold=h)) for h in (300,420,840)]
print("signal A strength (bet bigger on strong moves?):")
rep("  move 0.04-0.08%",run(minA=0.0004,minA_max=0.0008)); rep("  move 0.08-0.15%",run(minA=0.0008,minA_max=0.0015)); rep("  move 0.15%+",run(minA=0.0015))
print("by coin:"); [rep(f"  {c}",run(coin=c)) for c in ("BTC","ETH","SOL","XRP","DOGE","ZEC")]
