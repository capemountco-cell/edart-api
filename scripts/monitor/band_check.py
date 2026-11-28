# Stall check without the database: for each coin, the last ~80 min of settled 15-minute markets,
# every minute with 10-13 min left where a side was priced 58-80c (the buy band), and the result.
# Many hits on the winning side + no bot buys = a filter is blocking too much (or a bug).
# Usage: python3 band_check.py
import json,urllib.request,urllib.error,datetime as dt,time
B="https://api.elections.kalshi.com/trade-api/v2"
def g(u):
    for i in range(6):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(B+u,headers={"User-Agent":"mon/1"}),timeout=30))
        except urllib.error.HTTPError as e:
            if e.code!=429: raise
            time.sleep(2+2*i)
    return json.load(urllib.request.urlopen(urllib.request.Request(B+u,headers={"User-Agent":"mon/1"}),timeout=30))
now=dt.datetime.now(dt.timezone.utc)
for coin in ["BTC","ETH","SOL","XRP","DOGE","ZEC"]:
    s=f"KX{coin}15M"
    ms=g(f"/markets?series_ticker={s}&status=settled&limit=6")["markets"]
    out=[]
    for m in ms:
        close=dt.datetime.fromisoformat(m["close_time"].replace("Z","+00:00"))
        if close<now-dt.timedelta(minutes=80): continue
        st=int((close-dt.timedelta(minutes=15)).timestamp()); en=int(close.timestamp())
        c=g(f"/series/{s}/markets/{m['ticker']}/candlesticks?start_ts={st}&end_ts={en}&period_interval=1")["candlesticks"]
        hit=[]
        for k in c:
            left=(en-k["end_period_ts"])//60
            f=lambda x: round(float(x)*100) if x is not None else None
            ya=f(k.get("yes_ask",{}).get("close_dollars")); yb=f(k.get("yes_bid",{}).get("close_dollars"))
            if ya is None: continue
            na=100-yb if yb is not None else None
            if 10<=left<=13:
                if 58<=ya<=80: hit.append(f"up{ya}@{left}")
                if na and 58<=na<=80: hit.append(f"dn{na}@{left}")
        out.append(f"{m['ticker'][-11:]}:{m['result']}:{','.join(hit) or '-'}")
        time.sleep(1)
    print(coin," | ".join(out))
