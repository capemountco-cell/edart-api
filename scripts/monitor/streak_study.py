"""Streak vs hour-type study (Dec 7 3:15 PM PT, owner question: does a long win streak make the next bet safer?). Usage: python3 streak_study.py <rows_feat.json from the 31-day replay>"""
import json, math, collections, statistics as st
R = sorted(json.load(open(__import__('sys').argv[1] if len(__import__('sys').argv)>1 else 'conf3/rows_feat.json')), key=lambda r: r['close'])
fee = lambda p: math.ceil(7*p*(1-p))/100
def pnl(r, dollars):
    p = r['price']; n = dollars / (p + fee(p))
    return n*(1-p-fee(p)) if r['won'] else -n*(p+fee(p))
def kind(w):
    if w is None: return 'other'
    if w < 0.55: return 'calm'
    if 0.7 <= w < 1.2: return 'band'
    return 'other'
print("N", len(R), "days", round((R[-1]['close']-R[0]['close'])/86400,1))
# 1. hour types
for k in ('calm','band','other'):
    s=[r for r in R if kind(r['width_pct'])==k]; w=sum(r['won'] for r in s)
    c=sum(pnl(r,1) for r in s)/len(s)*100
    h=len(s)//2; c1=sum(pnl(r,1) for r in s[:h])/h*100; c2=sum(pnl(r,1) for r in s[h:])/(len(s)-h)*100
    print(f"{k:6} n={len(s):3} share={len(s)/len(R):.0%} won={w/len(s):.1%} per$1={c:+.1f}c halves {c1:+.1f}/{c2:+.1f}")
# 2. streaks
streaks=[]; cur=0; cond=collections.defaultdict(lambda:[0,0])
for r in R:
    cond[min(cur,16)][0]+=1; cond[min(cur,16)][1]+=r['won']
    if r['won']: cur+=1
    else: streaks.append(cur); cur=0
print("wins before each loss:", streaks)
print("losses", len(streaks), "mean", round(st.mean(streaks),1), "median", st.median(streaks))
for th in (4,8,10,12,15,20):
    print(f"  P(streak >= {th}) = {sum(s>=th for s in streaks)/len(streaks):.0%}")
print("win rate of the NEXT bet, by wins in a row before it:")
for k in sorted(cond):
    n,w=cond[k]; print(f"  after {k:2}{'+' if k==16 else ' '} wins: n={n:3} won={w/n:.1%}")
grp=[(0,3),(4,7),(8,11),(12,99)]
for a,b in grp:
    n=sum(cond[k][0] for k in cond if a<=k<=b); w=sum(cond[k][1] for k in cond if a<=k<=b); print(f"  group {a}-{b}: n={n} won={w/n:.1%}")
# 3. sizing plans
def sim(f):
    cur=0; tot=0; day=collections.defaultdict(float); worst=0
    for r in R:
        d=f(r,cur); v=pnl(r,d); tot+=v; day[r['close']//86400 - 0]+=v
        cur = cur+1 if r['won'] else 0
    days=list(day.values()); return tot, min(days), sum(x<0 for x in days), len(days)
plans = {
 "current (calm $50, band $25, other $1)": lambda r,c: 50 if kind(r['width_pct'])=='calm' else 25 if kind(r['width_pct'])=='band' else 1,
 "owner idea: $1 wins 0-3, $75 wins 4-7, $5 after": lambda r,c: 1 if c<4 else 75 if c<8 else 5,
 "owner idea + only calm hours big": lambda r,c: (1 if c<4 else 75 if c<8 else 5) if kind(r['width_pct'])=='calm' else 1,
 "flat $50 every hour": lambda r,c: 50,
 "calm $50, everything else $1": lambda r,c: 50 if kind(r['width_pct'])=='calm' else 1,
}
for name,f in plans.items():
    t,wd,nd,dd=sim(f); print(f"{name:52} total ${t:+.0f} over {dd} days (${t/dd:+.1f}/day) worst day ${wd:+.0f} losing days {nd}")
print("calm hours only, next-bet win rate by streak group:")
cur=0; g=collections.defaultdict(lambda:[0,0])
for r in R:
    if kind(r['width_pct'])=='calm':
        key=next(f"{a}-{b}" for a,b in grp if a<=cur<=b); g[key][0]+=1; g[key][1]+=r['won']
    cur=cur+1 if r['won'] else 0
for k,(n,w) in g.items(): print(f"  {k}: n={n} won={w/n:.1%}")
