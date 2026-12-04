#!/usr/bin/env python3
"""Paper tests of new ideas (Dec 3, the user: "Shouldn't you be trying out so many various concepts, hypotheses").
Nothing here places orders. Money is per $1 bet after Kalshi fees, at the price a trade actually happened (real fills can
be worse: see steady_fills.py).

  python3 paper_ideas.py steady   # ideas 1-2: steady-favourite variants on the 17 longshot 15-min series (backfill + forward)
  python3 paper_ideas.py snap     # idea 3/6: record the money-maker pick on ETH/SOL/XRP (and BTC as control) right now
  python3 paper_ideas.py report   # settle and print every idea

Ideas:
  S-base   97-99.9%, 5-35 s left, already 95%+ a minute before (the live steady-favourite rule)
  S-cap    same, capped at 99.5% (skips bets that pay under a penny)
  S-early  97-99.5%, 60-120 s left, already 95%+ 2-4 min before (more sellers, bigger bets may fill)
  H-<coin> money-maker rule on other coins' hourly ladders: 14-15 min before the hour, the side at 90-95% nearest 92.5%
  H30-<coin> same, 29-30 min before the hour (idea 6: earlier, cheaper entry)
"""
import json, os, sys, time, urllib.request, datetime as dt
from concurrent.futures import ThreadPoolExecutor

API = "https://api.elections.kalshi.com/trade-api/v2"
HERE = os.path.dirname(os.path.abspath(__file__))
STORE = os.path.join(HERE, "paper_ideas.json")
SERIES = ["KXGOLD15M", "KXCOPPER15M", "KXNATGAS15M", "KXCOFFEE15M", "KXINX15M", "KXNDQ15M", "KXDJIA15M", "KX10YRRATE15M",
          "KXEURUSD15M", "KXGBPUSD15M", "KXAUDUSD15M", "KXUSDJPY15M", "KXUSDCAD15M", "KXUSDMXN15M", "KXBCH15M", "KXADA15M", "KXTON15M"]
HOURLY = {"BTC": "KXBTCD", "ETH": "KXETHD", "SOL": "KXSOLD", "XRP": "KXXRPD"}
START = dt.datetime.fromisoformat(os.environ.get("START", "2026-11-30T08:00:00+00:00"))


def get(path):
    for i in range(5):
        try:
            return json.load(urllib.request.urlopen(urllib.request.Request(API + path, headers={"User-Agent": "research/1.0"}), timeout=30))
        except Exception:
            time.sleep(1.5 * (i + 1))
    return None


def ts(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))


def load():
    return json.load(open(STORE)) if os.path.exists(STORE) else {"steady": {}, "hourly": {}}


def save(st, part=None):
    # Two processes write this file (the steady backfill and the snap loop): merge so neither drops the other's rows.
    cur = load()
    for k in ("steady", "hourly"):
        if part in (None, k):
            cur[k].update(st[k])
    tmp = STORE + ".tmp"
    json.dump(cur, open(tmp, "w"))
    os.replace(tmp, STORE)


def pnl(price, won):
    p = price / 100
    n = 1 / p  # contracts for $1
    fee = 0.07 * n * p * (1 - p)
    return round(((n - 1) if won else -1) - fee, 4)  # dollars


# ---------- steady-favourite variants ----------
def steady_one(m):
    tk, close = m["ticker"], ts(m["close_time"])
    c = int(close.timestamp())
    d = get(f"/markets/trades?ticker={tk}&min_ts={c - 300}&max_ts={c - 5}&limit=1000")
    if d is None:
        return tk, None
    tr = sorted(d.get("trades", []), key=lambda t: t["created_time"])
    rows = [((close - ts(t["created_time"])).total_seconds(), float(t["yes_price_dollars"]) * 100) for t in tr]
    side_p = lambda yes, side: yes if side == "yes" else round(100 - yes, 2)
    out = {"close": m["close_time"], "result": m.get("result") or "", "bets": {}}

    def first(lo_s, hi_s, lo_p, hi_p):
        for left, y in sorted(rows, key=lambda r: -r[0]):
            if lo_s <= left <= hi_s:
                for side in ("yes", "no"):
                    p = side_p(y, side)
                    if lo_p <= p <= hi_p:
                        return side, p, left
        return None

    def before(side, lo_s, hi_s):
        ps = [side_p(y, side) for left, y in rows if lo_s <= left <= hi_s]
        return ps[-1] if ps else None  # rows are oldest first -> last = closest to lo_s... use the latest in window

    b = first(5, 35, 97, 99.9)
    if b and (before(b[0], 60, 120) or 0) >= 95:
        out["bets"]["S-base"] = [b[0], b[1]]
        if b[1] <= 99.5:
            out["bets"]["S-cap"] = [b[0], b[1]]
    e = first(60, 120, 97, 99.5)
    if e and (before(e[0], 120, 240) or 0) >= 95:
        out["bets"]["S-early"] = [e[0], e[1]]
    return tk, out


def steady():
    st = load()
    end = dt.datetime.now(dt.timezone.utc)
    for s in SERIES:
        ms, cur = [], ""
        while True:
            d = get(f"/markets?series_ticker={s}&min_close_ts={int(START.timestamp())}&max_close_ts={int(end.timestamp())}&limit=200" + (f"&cursor={cur}" if cur else ""))
            if d is None:
                break
            ms += [m for m in d.get("markets", []) if m.get("result") in ("yes", "no") and m["ticker"] not in st["steady"]]
            cur = d.get("cursor") or ""
            if not cur:
                break
        with ThreadPoolExecutor(6) as ex:
            for tk, rec in ex.map(steady_one, ms):
                if rec is not None:
                    st["steady"][tk] = rec
        save(st, "steady")


# ---------- money-maker rule on other coins (forward only: snapshot of open markets) ----------
def snap():
    st = load()
    now = dt.datetime.now(dt.timezone.utc)
    nxt = (now.replace(minute=0, second=0, microsecond=0) + dt.timedelta(hours=1))
    left = (nxt - now).total_seconds()
    # Wider windows (Dec 3 8:30 PM PT): the 15-minute checks run snap at about :31 and :46, so the loop that ran every 30 s is no longer needed.
    tag = "H" if 720 <= left <= 900 else "H30" if 1680 <= left <= 1800 else None
    if not tag:
        print(f"snap: {left:.0f} s before the hour, not in a window (720-900 or 1680-1800)")
        return
    for coin, s in HOURLY.items():
        d = get(f"/markets?series_ticker={s}&status=open&min_close_ts={int(nxt.timestamp())}&max_close_ts={int(nxt.timestamp())}&limit=1000")
        best = None
        for m in (d or {}).get("markets", []):
            ya, yb = m.get("yes_ask_dollars"), m.get("yes_bid_dollars")
            for side, p in (("yes", float(ya) * 100 if ya else None), ("no", 100 - float(yb) * 100 if yb else None)):
                if p is not None and 90 <= p <= 95 and (best is None or abs(p - 92.5) < abs(best[2] - 92.5)):
                    best = (m["ticker"], side, round(p, 1))
        key = f"{tag}-{coin}|{nxt.isoformat()}"
        if best and key not in st["hourly"]:
            st["hourly"][key] = {"ticker": best[0], "side": best[1], "price": best[2], "at": now.isoformat()}
            print("snap", key, best)
    save(st, "hourly")


def report():
    st = load()
    # settle hourly picks
    for k, r in st["hourly"].items():
        if "result" not in r:
            m = (get(f"/markets/{r['ticker']}") or {}).get("market", {})
            if m.get("result") in ("yes", "no"):
                r["result"] = m["result"]
    save(st)
    agg = {}
    for tk, r in st["steady"].items():
        for idea, (side, p) in r["bets"].items():
            agg.setdefault(idea, []).append((r["close"], side == r["result"], p))
    for k, r in st["hourly"].items():
        if "result" in r:
            agg.setdefault(k.split("|")[0], []).append((r["at"], r["side"] == r["result"], r["price"]))
    print(f"PAPER IDEAS (per $1 bet, after fees; steady since {START:%b %d})")
    for idea in sorted(agg):
        xs = sorted(agg[idea])
        n, w = len(xs), sum(1 for x in xs if x[1])
        tot = sum(pnl(p, won) for _, won, p in xs)
        half = n // 2
        h1 = sum(pnl(p, won) for _, won, p in xs[:half]) / max(half, 1) * 100
        h2 = sum(pnl(p, won) for _, won, p in xs[half:]) / max(n - half, 1) * 100
        avg = sum(p for *_, p in xs) / n
        print(f"  {idea:10s} {n:4d} bets, {w} won ({100 * w / n:.1f}% vs {avg:.1f}% price), {tot:+.2f} $ ({tot / n * 100:+.2f}c per $1; halves {h1:+.2f} / {h2:+.2f})")


if __name__ == "__main__":
    {"steady": steady, "snap": snap, "report": report}[sys.argv[1] if len(sys.argv) > 1 else "report"]()
