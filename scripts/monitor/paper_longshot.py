#!/usr/bin/env python3
"""Paper version of the last-seconds longshot test (the user, Dec 2 7:20 PM PT: "paper trading should take over now,
same bets, not real $"). Real bets ended 2026-12-03 03:25 UTC.

Rebuilds the bets the bot would have placed from Kalshi's public trades: for each 15-minute market in the longshot
series, the first trade 5-35 s before the close where either side traded at 0.1-3% is a paper bet of 1 cent on that
side at that price (1 cent / price = contracts; a win pays $1 per contract). Scored at settlement.

Usage: python3 paper_longshot.py [hours_back]   (default: since the switch). Prints the tally; caches markets in
paper_longshot.json next to this file.
"""
import json, os, sys, time, urllib.request, datetime as dt

SERIES = ["KXGOLD15M", "KXCOPPER15M", "KXNATGAS15M", "KXCOFFEE15M", "KXINX15M", "KXNDQ15M", "KXDJIA15M", "KX10YRRATE15M",
          "KXEURUSD15M", "KXGBPUSD15M", "KXAUDUSD15M", "KXUSDJPY15M", "KXUSDCAD15M", "KXUSDMXN15M", "KXBCH15M", "KXADA15M", "KXTON15M"]
# --fav (the user, Dec 2 10:35 PM PT): the opposite side, the 97-99.9% favourite in the same last 5-35 s, $1 paper per bet.
FAV = "--fav" in sys.argv
if FAV: sys.argv.remove("--fav")
START = dt.datetime.fromisoformat(os.environ.get("PAPER_START", "2026-12-03T06:40:00+00:00" if FAV else "2026-12-03T03:25:00+00:00"))
API = "https://api.elections.kalshi.com/trade-api/v2"
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "paper_fav.json" if FAV else "paper_longshot.json")
LO, HI = (97.0, 99.9) if FAV else (0.1, 3.0)  # cents
MIN_LEFT, MAX_LEFT = 5, 35  # seconds
BET = 100.0 if FAV else 1.0  # cents staked per paper bet
FEE = None  # Kalshi fee 0.07*p*(1-p) per contract, computed per bet


def get(path):
    for i in range(4):
        try:
            time.sleep(0.25)
            return json.load(urllib.request.urlopen(urllib.request.Request(API + path, headers={"User-Agent": "research/1.0"}), timeout=30))
        except Exception:
            time.sleep(2 * (i + 1))
    return {}


def ts(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))


def main():
    since = START
    if len(sys.argv) > 1:
        since = max(START, dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=float(sys.argv[1])))
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    now = dt.datetime.now(dt.timezone.utc)
    for s in SERIES:
        cur = ""
        while True:
            d = get(f"/markets?series_ticker={s}&min_close_ts={int(START.timestamp())}&limit=200" + (f"&cursor={cur}" if cur else ""))
            for m in d.get("markets", []):
                tk, close = m["ticker"], ts(m["close_time"])
                if close > now or close < START: continue
                c = cache.get(tk)
                if c and c.get("done"): continue
                res = m.get("result") or ""
                if c is None:
                    tr = get(f"/markets/trades?ticker={tk}&min_ts={int(close.timestamp()) - (120 if FAV else MAX_LEFT)}&max_ts={int(close.timestamp()) - MIN_LEFT}&limit=1000").get("trades", [])
                    tr.sort(key=lambda t: t["created_time"])
                    bet = None
                    for t in tr:
                        if not (MIN_LEFT <= (close - ts(t["created_time"])).total_seconds() <= MAX_LEFT): continue
                        for side in ("yes", "no"):
                            p = float(t[f"{side}_price_dollars"]) * 100
                            if LO <= p <= HI:
                                bet = {"side": side, "price": round(p, 2), "at": t["created_time"]}; break
                        if bet: break
                    if bet and FAV:  # stability: this side's last trade 60-120 s before the close (Dec 3 study: 97%+ that was already 95%+ won 99.6%)
                        early = [float(t[f"{bet['side']}_price_dollars"]) * 100 for t in tr if 60 <= (close - ts(t["created_time"])).total_seconds() <= 120]
                        bet["early"] = round(early[-1], 2) if early else None
                    c = {"close": m["close_time"], "bet": bet}
                if res in ("yes", "no"):
                    c["result"] = res; c["done"] = True
                cache[tk] = c
            cur = d.get("cursor") or ""
            if not cur: break
    json.dump(cache, open(CACHE, "w"), indent=0)
    bets = [(tk, c) for tk, c in cache.items() if c.get("bet") and c.get("done") and ts(c["close"]) >= since]
    won = [(tk, c) for tk, c in bets if c["bet"]["side"] == c["result"]]
    def one(c):
        p = c["bet"]["price"] / 100; n = BET / 100 / p  # contracts
        fee = 0.07 * n * p * (1 - p) * 100  # cents
        return (n * 100 - BET if c["bet"]["side"] == c["result"] else -BET) - fee
    pnl = sum(one(c) for _, c in bets)
    pend = sum(1 for c in cache.values() if c.get("bet") and not c.get("done"))
    print(f"PAPER {'favourite 97-99.9% ($1 each)' if FAV else 'longshot'} since {since:%Y-%m-%d %H:%M} UTC: {len(bets)} bets, {len(won)} won, {pnl:+.1f}c ({pend} awaiting settlement)")
    if FAV:
        st = [(tk, c) for tk, c in bets if c["bet"]["price"] >= 97 and (c["bet"].get("early") or 0) >= 95]
        if st:
            print(f"  STABLE 97%+ (was 95%+ 1-2 min before): {len(st)} bets, {sum(1 for _, c in st if c['bet']['side'] == c['result'])} won, {sum(one(c) for _, c in st):+.1f}c")
        for tk, c in bets:
            if c["bet"]["side"] != c["result"]: print(f"  LOSS {tk} {c['bet']['side']} at {c['bet']['price']}% -> -$1")
    else:
        for tk, c in won:
            print(f"  WIN {tk} {c['bet']['side']} at {c['bet']['price']}% -> pays ${BET / c['bet']['price']:.2f} on 1c")


if __name__ == "__main__":
    main()
