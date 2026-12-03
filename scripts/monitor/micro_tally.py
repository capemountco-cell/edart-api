#!/usr/bin/env python3
"""1-cent test tally (Nov 30): every near-close favourite / last-minute / against-the-move 1-cent trade, by group,
price band, timing and trend variant, judged by WIN RATE MINUS AVERAGE PRICE (the user's rule #1), not win rate.
A group earns a $0.25 trial only when the lower 95% bound of (win rate - avg price) is above 0, with 50+ trades at
90-95% or 100+ at 95-99% (one bet per underlying per timing). Usage: python3 micro_tally.py [hours=24]"""
import json, math, re, sys, urllib.request, datetime as dt

HOURS = float(sys.argv[1]) if len(sys.argv) > 1 else 24
req = urllib.request.Request("https://edart-api.lovable.app/api/kalshi/activity?historyDays=2", headers={"User-Agent": "monemetrics-review/1.0"})
act = json.load(urllib.request.urlopen(req, timeout=60))
since = dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=HOURS)
ET = dt.timezone(dt.timedelta(hours=-5))
MON = {m: i + 1 for i, m in enumerate("JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split())}

def underlying(series):
    k = series[2:] if series.startswith("KX") else series
    if "YRRATE" in k: return "RATES"
    if re.match(r"(WTI|BRENT)", k): return "OIL"
    if re.match(r"(INX|SPX)", k): return "SPX"
    if re.match(r"(NDQ|NASDAQ100)", k): return "NDX"
    if re.match(r"(DJIA|DJI)", k): return "DOW"
    fx = re.match(r"(USD|EUR|GBP|AUD|NZD)[A-Z]{3}", k)
    if fx: return fx.group(0)
    k = re.sub(r"(15M|AH|HA|H)$", "", k); k = re.sub(r"(DUD|UD|AD|Z|AB)$", "", k)
    m = re.match(r"^(BTC|ETH|SOL|XRP|DOGE|BNB|HYPE|ZEC|NEAR|GOLD|SILVER)D$", k)
    return m.group(1) if m else k

def _h(key):
    h = 0
    for ch in key: h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    return h % 2 == 0

# Until the cutover, half the MARKETS had the price check for good (hash of the group). From the cutover (the user
# approved Nov 30, 2:25 PM PT) the flip is per market AND close time (hourly.ts trendVariant), so both halves see the
# same markets. "-w" labels mark trades from the new, fair split.
CUTOVER = dt.datetime(2026, 11, 30, 22, 40, tzinfo=dt.timezone.utc)
def trend(group, opened=None, close=None):
    if opened is not None and close is not None and opened >= CUTOVER: return _h(f"{group}:{int(close.timestamp())}")
    return _h(group)

def close_of(ticker):
    m = re.search(r"-(\d\d)([A-Z]{3})(\d\d)(\d\d)(\d\d)?-", ticker)
    if not m: return None
    return dt.datetime(2000 + int(m[1]), MON[m[2]], int(m[3]), int(m[4]), int(m[5] or 0), tzinfo=ET)

rows = []
for t in act["history"]["trades"]:
    op = dt.datetime.fromisoformat(t["openedAt"].replace("Z", "+00:00"))
    c0 = close_of(t["ticker"]); left0 = (c0 - op).total_seconds() if c0 else None
    # The 1-cent model-edge (confidence) test (Dec 2 10:11 AM PT): its series, 10-11 min before the hour, any price 50-97%.
    medge = t["ticker"].split("-")[0] in ("KXETHD", "KXSOLD", "KXXRPD", "KXDOGED") and left0 is not None and 590 <= left0 <= 670 and op >= dt.datetime(2026, 12, 2, 18, 11, tzinfo=dt.timezone.utc)
    if op < since or t["costCents"] > 6 or (not medge and 15 < t["boughtAtCents"] < 65): continue  # 1-cent tests only (5-10% = the underdog test)  # 1-cent tests only
    c = close_of(t["ticker"]); left = (c - op).total_seconds() if c else None
    series = t["ticker"].split("-")[0]
    # The hourly favourite (BTC hourly ladder, 1 cent since 2:00 PM PT) is its own rule, not a 1-cent favourite test.
    # The underdog test (Nov 30 6:35 PM PT) buys the 5-10% side in the near-close windows.
    test = "model-edge" if medge else "hourly-fav" if series == "KXBTCD" else "underdog" if t["boughtAtCents"] <= 15 else "against" if t["boughtAtCents"] < 85 else "last-minute" if left is not None and left < 90 else "close-fav"
    g = underlying(series)
    rows.append(dict(t=t, g=g, test=test, band=("3-5" if t["boughtAtCents"] < 5 else "5-10" if t["boughtAtCents"] <= 10 else "10-15") if t["boughtAtCents"] <= 15 else "65-72" if t["boughtAtCents"] < 85 else "90-95" if t["boughtAtCents"] < 95 else "95-99",
                     timing=("15m" if left and left > 780 else "10m" if left and left > 450 else "5m" if left and left > 210 else "3m" if left and left > 90 else "<90s"),
                     variant="n/a" if series == "KXBTCD" else ("trend" if trend(g, op, c) else "plain") + ("-w" if op >= CUTOVER else ""), won=t["how"] == "settled-won", price=t["boughtAtCents"] / 100))

def line(name, rs):
    n = len(rs)
    if not n: return
    w = sum(r["won"] for r in rs) / n; p = sum(r["price"] for r in rs) / n
    edge = w - p
    z = 1.96  # Wilson lower bound on the win rate (honest at 100% won on a few trades), minus the average price
    lo = (w + z * z / (2 * n) - z * math.sqrt(w * (1 - w) / n + z * z / (4 * n * n))) / (1 + z * z / n) - p
    hi = (w + z * z / (2 * n) + z * math.sqrt(w * (1 - w) / n + z * z / (4 * n * n))) / (1 + z * z / n) - p
    cents = sum(r["t"]["profitCents"] for r in rs)
    # Pre-set decisions (Nov 30, the user: "we can make decisions and react quickly"): decided by the numbers, not by
    # the last trade. PROMOTE = the scale-up rule is met; DROP = even the best case is under the price after 30+ trades.
    need = 100 if p < 0.2 or p >= 0.95 else 50  # underdogs win rarely: judged at 100+ (the user agreed, Nov 30)
    verdict = "PROMOTE?" if n >= need and lo > 0 else "DROP" if n >= 30 and hi < 0 else f"collecting ({n}/{need})"
    print(f"{name:28} n={n:4} won {w*100:5.1f}% avg price {p*100:5.1f}%  edge {edge*100:+5.1f} pts (low {lo*100:+5.1f}, high {hi*100:+5.1f})  {cents:+.2f}c  {verdict}")

line("ALL", rows)
# The live test (closeFavExtra) buys 14-15 min before the close; the dropped 3-10 min near-close test must not be mixed
# in (Nov 30 5:13 PM PT: the mixed line showed DROP on 33 trades while the live test had 9).
METALS_OIL = {"GOLD", "SILVER", "PLATINUM", "PALLADIUM", "COPPER", "OIL", "NATGAS"}  # their 15-min-before entry was dropped Dec 1 12:45 AM PT
line("LIVE: last-seconds longshot test (1-3%, 5-35 s left)", [r for r in rows if r["t"]["boughtAtCents"] <= 3.5 and r["timing"] == "<90s" and r["t"]["openedAt"] >= "2026-12-02T18:40"])
line("LIVE: steady-favourite test (97-99.9%, steady a minute before, 5-35 s left)", [r for r in rows if r["t"]["boughtAtCents"] >= 96.5 and r["timing"] == "<90s" and r["t"]["openedAt"] >= "2026-12-03T15:30"])
line("LIVE: model-edge (confidence) test", [r for r in rows if r["test"] == "model-edge"])
line("LIVE: 15-min-before favourite test (crypto/daily, still running)", [r for r in rows if r["test"] == "close-fav" and r["timing"] == "15m" and r["g"] not in METALS_OIL])
line("  dropped: 15-min-before metals/oil", [r for r in rows if r["test"] == "close-fav" and r["timing"] == "15m" and r["g"] in METALS_OIL])
for key in ("test", "band", "timing", "variant", "g"):
    print(f"-- by {key}")
    for v in sorted({r[key] for r in rows}):
        line(f"  {v}", [r for r in rows if r[key] == v])

# Underdog decision (the user, Dec 1 6:35 AM PT: "Yes do that"): the 5-10% range is off; the 3-4% and 11-15% ranges run
# at 1 cent until each has ~100 trades (all-time, not the 24 h window). Then: keep one only if it clearly wins more often
# than its price (Wilson lower bound above price); if neither does, switch the whole underdog test off and tell the user.
try:
    act7 = json.load(urllib.request.urlopen(urllib.request.Request("https://edart-api.lovable.app/api/kalshi/activity?historyDays=7", headers={"User-Agent": "monemetrics-review/1.0"}), timeout=60))
    ud = [t for t in act7["history"]["trades"] if t["boughtAtCents"] <= 15 and t["costCents"] <= 6 and not t["ticker"].startswith("KXBTCD")]
    print("-- UNDERDOG DECISION (all-time; judge each range at 100 trades)")
    for name, f in (("3-4%", lambda c: c < 5), ("11-15%", lambda c: c > 10)):
        rs = [t for t in ud if f(t["boughtAtCents"])]
        n = len(rs)
        if not n: print(f"  {name}: none"); continue
        w = sum(t["how"] == "settled-won" for t in rs) / n; p = sum(t["boughtAtCents"] for t in rs) / n / 100
        z = 1.96; lo = (w + z*z/(2*n) - z*math.sqrt(w*(1-w)/n + z*z/(4*n*n))) / (1 + z*z/n) - p
        state = ("KEEP (clearly above price)" if lo > 0 else "DROP-DUE: not clearly above price at 100 trades") if n >= 100 else f"collecting ({n}/100)"
        print(f"  {name}: n={n} won {w*100:.1f}% vs price {p*100:.1f}%  {sum(t['profitCents'] for t in rs):+.1f}c  {state}")
except Exception as e:
    print("underdog decision: could not read history:", e)
