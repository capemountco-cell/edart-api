exec(open("full_review.py").read().split("BASE_R = run()")[0])
six = lambda c,t,s: agree(t,s,0.0002)>=6 and not (4 <= pth(t) < 8)
def z(lab, **k):
    k.setdefault("aoff", six); r = run(coins={"ZEC"}, **k); h = len(r)//2
    gap = [x for x in r if x["pnl"] / x["e"] < -0.52]
    print(f"  {lab:40s} {len(r):3d} tr {100*sum(x['pnl']>0 for x in r)/max(1,len(r)):3.0f}% won {pc(r):+6.1f}c/$1 halves {pc(r[:h]):+5.1f}/{pc(r[h:]):+5.1f}  losses past -52%: {len(gap)}")
print("ZEC only, 5.2 days")
z("signal A always on", aoff=None)
z("target +20%", target=0.20)
z("cut -30% / hard -40%", soft=0.30, hard=0.40)
print("other coins: losses past -52% (gapped through the stop)")
for c in ("BTC","ETH","SOL","XRP","DOGE"):
    r = run(coins={c}, aoff=six); print(f"  {c}: {len(r)} tr, {len([x for x in r if x['pnl']/x['e'] < -0.52])} gapped, {pc(r):+.1f}c/$1")
