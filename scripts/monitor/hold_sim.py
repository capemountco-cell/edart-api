import sys
D=sys.argv[1]
rows=[]
for r in open(D+'/trades.txt').read().strip().split(';'):
    g,coin,t,sl,ask,w,x,mv1,sw1,mn=r.split(',')
    rows.append(dict(g=g,coin=coin,t=int(t),sl=int(sl),ask=float(ask),w=int(w),x=float(x) if x else None,mv1=float(mv1),sw1=float(sw1),mn=float(mn)))
rows.sort(key=lambda r:r['t'])
def fee(p): return 0.07*(p/100)*(1-p/100)
def ret(r,hold):
    if hold or r['x'] is None: v=100 if r['w'] else 0; return v/r['ask']-1
    v=r['x']; return v/r['ask']-1-fee(v)/(r['ask']/100)
# per-$1 by subgroup: hold vs exits, halves
H=[r for r in rows if r['g']=='H']; mid=(rows[0]['t']+rows[-1]['t'])/2
def stat(name,sub):
    if not sub: return
    def avg(f,s): return 100*sum(f(r) for r in s)/len(s) if s else float('nan')
    h1=[r for r in sub if r['t']<mid]; h2=[r for r in sub if r['t']>=mid]
    print(f"{name:34s} n={len(sub):3d} won={sum(r['w'] for r in sub)/len(sub)*100:3.0f}%  hold {avg(lambda r:ret(r,1),sub):+6.1f} ({avg(lambda r:ret(r,1),h1):+6.1f}/{avg(lambda r:ret(r,1),h2):+6.1f})  exits {avg(lambda r:ret(r,0),sub):+6.1f} ({avg(lambda r:ret(r,0),h1):+6.1f}/{avg(lambda r:ret(r,0),h2):+6.1f})")
print("HIGH subgroups: c per $1, hold (half1/half2) vs exits (half1/half2)")
stat("all high",H)
stat("price 65-68",[r for r in H if r['ask']<=68]); stat("price 69-72",[r for r in H if r['ask']>=69])
stat("8-10 min left (>=480s)",[r for r in H if r['sl']>=480]); stat("5-8 min left",[r for r in H if r['sl']<480])
stat("very calm (swing<=3bp)",[r for r in H if r['sw1']<=3]); stat("calm-ish (swing 3-5bp)",[r for r in H if r['sw1']>3])
for c in ('BTC','ETH','XRP'): stat(c,[r for r in H if r['coin']==c])
M=[r for r in rows if r['g']=='M']; print(); stat("MEDIUM (for comparison)",M)
# balance sim
def sim(start, high_hold, boost=True, med_hold=False):
    bal=start; hist=[]; lastloss=False; peak=bal; dd=0; hourly={}
    for r in rows:
        if r['g']=='H':
            recent=[p for (tt,p) in hist if r['t']-tt<=3600]
            lvl=0.045
            if boost:
                if recent: 
                    if sum(recent)>0: lvl=0.09
                elif hist and hist[-1][1]>0: lvl=0.09
            stake=min(bal*lvl,10.0); hold=high_hold
        else:
            stake=0.12 if lastloss else min(bal*0.015,10.0); hold=med_hold
        if stake<0.1 or bal<5: continue
        p=stake*ret(r,hold); bal+=p
        if r['g']=='H': hist.append((r['t'],p))
        if stake>=0.25: lastloss = p<0
        peak=max(peak,bal); dd=max(dd,(peak-bal)/peak)
        hourly.setdefault(r['t']//3600,0); hourly[r['t']//3600]+=p
    up=sum(1 for v in hourly.values() if v>0)
    return bal,dd,up,len(hourly)
hrs=(rows[-1]['t']-rows[0]['t'])/3600
print(f"\nBALANCE over the log ({hrs:.0f} h, {len(H)} high + {len(M)} medium trades; low tokens left out)")
for start in (23,30):
    for name,hh,b in (("old exits on everything",False,True),("high holds to close (live now)",True,True),("high holds, no hourBoost (4.5% flat)",True,False)):
        bal,dd,up,nh=sim(start,hh,b)
        print(f"  ${start} {name:40s} -> ${bal:6.2f} ({(bal/start-1)*100:+5.1f}%), worst drop {dd*100:4.1f}%, hours up {up}/{nh}")
