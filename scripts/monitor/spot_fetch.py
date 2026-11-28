"""1-minute Coinbase closes for the six coins over the last DAYS days -> calib/spot_<COIN>.json {unix_minute_start: close}."""
import json
import os
import sys
import time
import urllib.request

S = os.environ.get("MONITOR_DATA", os.path.join(os.path.dirname(os.path.abspath(globals().get("__file__", "x"))), "data"))
os.makedirs(S, exist_ok=True)
DAYS = float(sys.argv[1]) if len(sys.argv) > 1 else 5.2
UA = {"User-Agent": "monemetrics-research/1.0"}
now = int(time.time()) // 60 * 60
start = now - int(DAYS * 86400)
for coin in ["BTC", "ETH", "SOL", "XRP", "DOGE", "ZEC"]:
    f = f"{S}/spot_{coin}.json"
    out = json.load(open(f)) if os.path.exists(f) else {}
    t = start
    while t < now:
        e = min(now, t + 300 * 60)
        if all(str(m) in out for m in range(t, e, 60)):
            t = e
            continue
        iso = lambda x: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(x))
        url = f"https://api.exchange.coinbase.com/products/{coin}-USD/candles?granularity=60&start={iso(t)}&end={iso(e)}"
        for i in range(8):
            try:
                rows = json.load(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60))
                break
            except Exception:
                time.sleep(2 + 2 * i)
                rows = []
        for r in rows:  # [time, low, high, open, close, volume]
            out[str(int(r[0]))] = r[4]
        t = e
        time.sleep(0.35)
    json.dump(out, open(f, "w"))
    print(coin, len(out), "minutes", flush=True)
