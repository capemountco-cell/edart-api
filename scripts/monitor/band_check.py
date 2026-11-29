# Stall check without the database: for each coin, the recent settled 15-minute markets,
# every minute with 10-13 min left where a side was priced 58-80c (the buy band), and the result.
# Many hits on the winning side + no bot buys = a filter is blocking too much (or a bug).
# Usage: python3 band_check.py [minutes=50]
# Built to finish in well under a minute: only live coins, only recent markets, short timeouts,
# a hard 90 s deadline, and each coin printed as soon as it's done (so a slow run still shows partial results).
import json,sys,urllib.request,urllib.error,datetime as dt,time
B="https://api.elections.kalshi.com/trade-api/v2"
MIN=int(sys.argv[1]) if len(sys.argv)>1 else 50
T0=time.time(); DEADLINE=90; stats={"calls":0,"429":0,"timeouts":0}
def g(u):
    for i in range(7):
        time.sleep(0.4)  # steady pace: Kalshi rate-limits bursts
        if time.time()-T0>DEADLINE: raise TimeoutError("deadline")
        stats["calls"]+=1
        try: return json.load(urllib.request.urlopen(urllib.request.Request(B+u,headers={"User-Agent":"mon/1"}),timeout=10))
        except urllib.error.HTTPError as e:
            if e.code!=429: raise
            stats["429"]+=1
            ra=e.headers.get("Retry-After"); time.sleep(min(float(ra),5) if ra else min(1+i,4))
        except (TimeoutError,OSError):
            stats["timeouts"]+=1; time.sleep(1)
    raise TimeoutError("gave up after retries")
def coins():
    try:
        r=json.load(open(__file__.rsplit("/",3)[0]+"/src/lib/rules.json"))
        return r.get("bounce",{}).get("coins") or ["BTC","ETH","SOL","XRP","DOGE"]
    except Exception: return ["BTC","ETH","SOL","XRP","DOGE"]
now=dt.datetime.now(dt.timezone.utc)
f=lambda x: round(float(x)*100) if x is not None else None
for coin in coins():
    s=f"KX{coin}15M"
    try:
        ms=g(f"/markets?series_ticker={s}&status=settled&limit={MIN//15+2}")["markets"]
        out=[]
        for m in ms:
            close=dt.datetime.fromisoformat(m["close_time"].replace("Z","+00:00"))
            if close<now-dt.timedelta(minutes=MIN): continue
            en=int(close.timestamp()); st=en-15*60
            c=g(f"/series/{s}/markets/{m['ticker']}/candlesticks?start_ts={st}&end_ts={en}&period_interval=1")["candlesticks"]
            hit=[]
            for k in c:
                left=(en-k["end_period_ts"])//60
                if not 10<=left<=13: continue
                ya=f(k.get("yes_ask",{}).get("close_dollars")); yb=f(k.get("yes_bid",{}).get("close_dollars"))
                if ya is None: continue
                na=100-yb if yb is not None else None
                if 58<=ya<=80: hit.append(f"up{ya}@{left}")
                if na and 58<=na<=80: hit.append(f"dn{na}@{left}")
            out.append(f"{m['ticker'][-11:]}:{m['result']}:{','.join(hit) or '-'}")
        print(coin," | ".join(out) or "(no settled markets in window)",flush=True)
    except Exception as e:
        print(coin,f"INCOMPLETE ({e})",flush=True)
print(f"band_check: {stats['calls']} calls, {stats['429']} rate-limited, {stats['timeouts']} timeouts, {time.time()-T0:.0f}s",flush=True)
