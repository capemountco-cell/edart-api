"""Fetch strike and result of every 15-min crypto market since Dec 16, 2026 from Kalshi's public API. Usage: python3 kalshi_markets.py out.json"""
import json, urllib.request, time
K="https://api.elections.kalshi.com/trade-api/v2"
def get(u):
    for i in range(6):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"bot"}),timeout=30))
        except Exception as e: time.sleep(3+i*3)
    raise SystemExit("fail "+u)
import os,sys
out=json.load(open(sys.argv[1])) if os.path.exists(sys.argv[1]) else {}  # keep older markets (warm-up history)
for s in ["KXBTC15M","KXETH15M","KXBNB15M","KXDOGE15M","KXHYPE15M","KXSOL15M","KXXRP15M","KXZEC15M"]:
    cur="";n=0
    while True:
        d=get(f"{K}/markets?series_ticker={s}&min_close_ts=1797638400&limit=1000"+(f"&cursor={cur}" if cur else ""))
        for m in d.get("markets",[]):
            out[m["ticker"]]=[m.get("floor_strike"),m.get("result")]; n+=1
        cur=d.get("cursor") or ""
        if not cur or not d.get("markets"): break
        time.sleep(0.5)
    print(s,n,flush=True)
json.dump(out,open(sys.argv[1],"w"))
