"""Win-rate filter scan (the user, Nov 30 10:25 PM: "win rate is key, what can we do to improve that"). High setups on 1-min data (Nov 23-29), held to close, per $1 after fee, halves = older/newer. Usage: python3 winrate_scan.py data"""
import json, os, datetime as dt, math, sys
D=sys.argv[1]; M=json.load(open(f"{D}/markets.json"))
spot={c:{int(k):v for k,v in json.load(open(f"{D}/spot_{c}.json")).items()} for c in ("BTC","ETH","XRP")}
PT=dt.timezone(dt.timedelta(hours=-8)); rows=[]
for m in M:
  c=m["series"].replace("KX","").replace("15M","")
  if c not in spot or m.get("result") not in ("yes","no"): continue
  f=f"{D}/c_{m['ticker']}.json"
  if not os.path.exists(f): continue
  close=int(dt.datetime.fromisoformat(m["close_time"].replace("Z","+00:00")).timestamp())
  for k in sorted(json.load(open(f)),key=lambda k:k["end"]):
    left=close-k["end"]
    if not (300<=left<=600): continue
    t=k["end"]-60; s0,s1,s5,s15=spot[c].get(t),spot[c].get(t-60),spot[c].get(t-300),spot[c].get(t-900)
    if not (s0 and s1 and s5 and s15) or s0==s15: continue
    m1=abs(math.log(s0/s1))*1e4
    if m1>2.6: continue
    tow="yes" if s0>s15 else "no"; sg=1 if tow=="yes" else -1
    try: ask=float(k["ac"])*100 if tow=="yes" else (1-float(k["bc"]))*100
    except (TypeError,ValueError): continue
    if not (65<=ask<=72): continue
    won=m["result"]==tow; per1=(100/ask-1 if won else -1)-0.07*(1-ask/100)
    rows.append(dict(t=t,c=c,side="up" if tow=="yes" else "down",ask=ask,left=left,mv15=abs(math.log(s0/s15))*1e4,mv5=math.log(s0/s5)*1e4*sg,hr=dt.datetime.fromtimestamp(t,PT).hour,won=won,p=per1)); break
rows.sort(key=lambda r:r["t"]); mid=rows[len(rows)//2]["t"]
def show(name,L):
  A=[r for r in L if r["t"]<mid]; B=[r for r in L if r["t"]>=mid]
  f=lambda X:(100*sum(r["won"] for r in X)/max(len(X),1),100*sum(r["p"] for r in X)/max(len(X),1))
  (w,p),(wa,pa),(wb,pb)=f(L),f(A),f(B)
  print(f"{name:44s} n{len(L):4d} won {w:3.0f}% ({wa:3.0f}/{wb:3.0f})  {p:+5.1f}c/$1 ({pa:+5.1f}/{pb:+5.1f})  per day {len(L)/7:.1f}")
night=lambda r:r["hr"]>=21 or r["hr"]<3
for lab,fn in [("ALL",lambda r:True),
 ("15m <10bp",lambda r:r["mv15"]<10),
 ("15m <10bp, no night",lambda r:r["mv15"]<10 and not night(r)),
 ("15m <10bp, 5m not reversing",lambda r:r["mv15"]<10 and r["mv5"]>0),
 ("15m <10bp, ask 65-68",lambda r:r["mv15"]<10 and r["ask"]<=68),
 ("no night, ask 65-68",lambda r:not night(r) and r["ask"]<=68),
 ("15m <10bp, no night, 5m not rev",lambda r:r["mv15"]<10 and not night(r) and r["mv5"]>0),
 ("15m <10bp, no night, ask 65-68",lambda r:r["mv15"]<10 and not night(r) and r["ask"]<=68),
 ("15m <10bp, 3-9 AM",lambda r:r["mv15"]<10 and 3<=r["hr"]<9),
 ("15m <10bp, no night, 7.5+ min left",lambda r:r["mv15"]<10 and not night(r) and r["left"]>=450)]:
  show(lab,[r for r in rows if fn(r)])
