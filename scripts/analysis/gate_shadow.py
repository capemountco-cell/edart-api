"""Shadow test of sizing gates on fresh days (Dec 19, 2026, owner: "Yes let's do all of this").

Compares, on paper bets since FRESH (5:00 PM PT Dec 19), with real money's filters:
  A  today's gate ($5): 2+ wins, $1 ahead, last paper bet won
  B  A plus the last 20 paper bets ahead
  E  size by evidence ($0.25 / $1 / $5 from the last 30 paper bets); a loss steps down one size instead of pausing
and the behind-line skip (result of the bets it skips). Paper history before FRESH warms each rule up.

Usage: python3 -I gate_shadow.py picks.json markets.json
  picks.json   rows of public.scratch_hist_picks (rule, ticker, ts, side, price, secs, spot, spot60, spot300)
  markets.json {ticker: [floor_strike, result]} from Kalshi's public markets API
"""
import collections, datetime as dt, json, math, sys

FRESH = dt.datetime(2026, 12, 20, 1, 0, tzinfo=dt.timezone.utc)  # Dec 19 5:00 PM PT


def pnl(p, won):
    if not won:
        return -100.0
    c = 100 / p
    return c * (100 - p) - math.ceil(7 * c * (p / 100) * (1 - p / 100) - 1e-9)


def load(pf, mf):
    picks, mk = json.load(open(pf)), json.load(open(mf))
    rows = []
    for x in picks:
        m = mk.get(x["ticker"])
        if not m or m[1] not in ("yes", "no") or not m[0] or not x["spot"]:
            continue
        k, s, won = m[0], x["spot"], m[1] == x["side"]
        rows.append(dict(rule=x["rule"], t=dt.datetime.fromisoformat(x["ts"]), p=x["price"], won=won, v=pnl(x["price"], won),
                         dist=abs(s - k) / k * 100, behind=(s < k) if x["side"] == "yes" else (s > k)))
    return sorted(rows, key=lambda r: r["t"])


def realok(r, behind=True):
    return (r["rule"] == "fav72" or 50 <= r["p"] <= 60) and r["dist"] >= 0.02 and not (behind and r["behind"])


def gate_a(s):
    return 5 if s["w"] >= 2 and s["cum"] > 100 and s["last"] else 0


def gate_b(s):
    v = s["vh"][-20:]
    return 5 if gate_a(s) and len(v) >= 20 and sum(v) > 0 else 0


def gate_e(s):
    v = s["vh"][-30:]
    e = sum(v) / len(v) if v else -1
    top = 5 if (len(s["vh"]) >= 30 and e > 3) else 1 if (len(s["vh"]) >= 15 and e > 0) else 0.25
    if s["w"] < 2 or s["cum"] <= 0:
        return 0
    return top if s["last"] else {5: 1, 1: 0.25, 0.25: 0}[top]


def replay(rows, gate, behind=True):
    st = collections.defaultdict(lambda: dict(cum=0.0, w=0, vh=[], last=None))
    tot = peak = dd = 0.0
    n = 0
    for r in rows:
        s = st[r["rule"]]
        size = gate(s)
        if r["t"] >= FRESH and size > 0 and realok(r, behind):
            tot += size * r["v"] / 100
            n += 1
            peak = max(peak, tot)
            dd = max(dd, peak - tot)
        s["cum"] += r["v"]; s["w"] += r["won"]; s["last"] = r["won"]; s["vh"].append(r["v"])
    return n, tot, dd


if __name__ == "__main__":
    rows = load(sys.argv[1], sys.argv[2])
    fresh = [r for r in rows if r["t"] >= FRESH]
    print(f"fresh paper bets: {len(fresh)}")
    for name, g in (("A today's gate", gate_a), ("B + last 20 ahead", gate_b), ("E step down, no pause", gate_e)):
        n, tot, dd = replay(rows, g)
        print(f"{name:24} {n:4d} bets  ${tot:+8.2f}  worst drop ${dd:.2f}")
    sk = [r for r in fresh if (r["rule"] == "fav72" or 50 <= r["p"] <= 60) and r["dist"] >= 0.02 and r["behind"]]
    if sk:
        print(f"behind-line skip: {len(sk)} skipped bets, {sum(r['v'] for r in sk) / len(sk):+.1f}c per $1 (negative = skip helped)")
