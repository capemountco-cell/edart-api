import sys
D=sys.argv[1]
rows=[]
for r in open(D+'/trades.txt').read().strip().split(';'):
    g,coin,t,sl,ask,w,x,mv1,sw1,mn=r.split(',')
    rows.append(dict(g=g,coin=coin,t=int(t),sl=int(sl),ask=float(ask),w=int(w),x=float(x) if x else None,close=round((int(t)+int(sl))/300)))
def fee(p): return 0.07*(p/100)*(1-p/100)
def exit_ret(r):
    v=r['x'] if r['x'] is not None else (100 if r['w'] else 0)
    return v/r['ask']-1-(0 if v in (0,100) else fee(v)/(r['ask']/100))
def hold_ret(r): return (100 if r['w'] else 0)/r['ask']-1
mid=(min(r['t'] for r in rows)+max(r['t'] for r in rows))/2
blocked=[];after_win=[]
for h in [r for r in rows if r['g']=='H']:
    m=[r for r in rows if r['g']=='M' and r['coin']==h['coin'] and r['close']==h['close'] and r['t']<h['t']]
    if not m: continue
    (blocked if exit_ret(m[0])<0 else after_win).append((m[0],h))
def show(name,pairs):
    if not pairs: print(name,'none'); return
    hs=[h for _,h in pairs]; a=lambda s:100*sum(hold_ret(h) for h in s)/len(s) if s else float('nan')
    h1=[h for h in hs if h['t']<mid]; h2=[h for h in hs if h['t']>=mid]
    print(f"{name}: n={len(hs)} won {sum(h['w'] for h in hs)}/{len(hs)}  hold per $1 {a(hs):+.1f}c (halves {a(h1):+.1f} n={len(h1)} / {a(h2):+.1f} n={len(h2)})")
    for m,h in pairs: print(f"   {h['coin']} medium paid {m['ask']:.0f}% -> {exit_ret(m)*100:+.0f}%, then high {h['ask']:.0f}% with {h['sl']//60} min left: {'WON' if h['w'] else 'lost'}")
show("High setups AFTER a losing medium trade in the same window (blocked today by no-re-buy)",blocked)
show("High setups after a WINNING medium trade (allowed)",after_win)
allh=[r for r in rows if r['g']=='H']; print(f"All high setups: won {sum(r['w'] for r in allh)}/{len(allh)}, hold {100*sum(hold_ret(r) for r in allh)/len(allh):+.1f}c per $1")
