"""Monemetrics anomaly scan: looks for bugs in the live trading, not strategy results.

Run: python3 -I anomalies.py [minutes]   (default 30)
Prints one line per problem found, or "NO ANOMALIES". Exit code 1 when something is found.

Checks (over the last `minutes`):
  OVERSIZED  a trade that cost more than 1.6x the other coins' trades in the same window (double buys, sizing bugs)
  FLIP       a trade bought under 50c (the band is 55-80c; fee-free buys at 54c are by design):
             usually an accidental opposite-side position from a double sale
  LONG-HOLD  a trade held over 10.5 minutes (the rule sells by 10)
  EARLY-LOCK a winner sold under +20% within a minute of buying (lock-in peak bug, fixed 2026-11-28)
  DUP-BUY    two filled buy orders in the same market within 20 seconds
  STALL      no order for 30+ minutes (check the timer and Kalshi errors before calling it a stall)
Kalshi refusals ("insufficient balance", 429s, other order errors) are counted separately from
Supabase net._http_response by the caller, since this script has no database access.
"""
import json
import statistics
import sys
import time
import urllib.request
import datetime as dt

import os
S = os.path.dirname(os.path.abspath(__file__))
MIN = int(sys.argv[1]) if len(sys.argv) > 1 else 30
# The diagnostics token: EDART_DIAG_TOKEN if set, else none (the cloud environment's network secret adds it).
T = os.environ.get("EDART_DIAG_TOKEN", "")


def get(url):
    for i in range(5):
        try:
            req = urllib.request.Request(url, headers={**({"x-edart-diag-token": T} if T else {}), "User-Agent": "monemetrics-review/1.0"})
            return json.load(urllib.request.urlopen(req, timeout=120))
        except Exception:
            time.sleep(3 + 2 * i)
    print("SCAN FAILED: the diagnostics page didn't answer")
    sys.exit(2)


ts = lambda s: dt.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
d = get("https://edart-api.lovable.app/api/kalshi/activity?historyDays=7")
now = time.time()
since = now - MIN * 60
trades = sorted(d["history"]["trades"], key=lambda t: t["openedAt"])
recent = [t for t in trades if ts(t["openedAt"]) >= since]
found = []

for t in recent:
    a = ts(t["openedAt"])
    # compare with trades in the same 15-minute window (other coins), so a planned
    # change of bet size isn't flagged; fall back to the surrounding hour
    win = t["ticker"].split("-")[1]
    around = [u["costCents"] for u in trades if u is not t and u["ticker"].split("-")[1] == win]
    if len(around) < 3:
        around = [u["costCents"] for u in trades if abs(ts(u["openedAt"]) - a) < 3600 and u is not t]
    typical = statistics.median(around) if len(around) >= 3 else None
    if typical and t["costCents"] > 1.6 * typical:
        found.append(f"OVERSIZED {t['openedAt'][11:19]} {t['coin']} {t['side']} cost {t['costCents']:.0f}c vs typical {typical:.0f}c (profit {t['profitCents']:+.1f}c)")
    if t["boughtAtCents"] < 50:
        found.append(f"FLIP {t['openedAt'][11:19]} {t['coin']} {t['side']} bought at {t['boughtAtCents']}c (profit {t['profitCents']:+.1f}c)")
    if ts(t["closedAt"]) - a > 630 and t["how"] == "sold":
        found.append(f"LONG-HOLD {t['openedAt'][11:19]} {t['coin']} held {(ts(t['closedAt']) - a) / 60:.1f} min")
    if t["how"] == "sold" and t["boughtAtCents"] < t["soldAtCents"] < t["boughtAtCents"] * 1.2 and ts(t["closedAt"]) - a < 60:
        found.append(f"EARLY-LOCK {t['openedAt'][11:19]} {t['coin']} {t['side']} {t['boughtAtCents']}c -> {t['soldAtCents']}c after {ts(t['closedAt']) - a:.0f}s (small profit within a minute: the lock-in may be reading pre-buy prices again)")

buys = [o for o in d.get("orders", []) if o.get("client_order_id", "").startswith(("edart-b-", "edart-mb-")) and float(o.get("fill_count_fp") or 0) > 0 and ts(o["created_time"]) >= since]
buys.sort(key=lambda o: o["created_time"])
for x, y in zip(buys, buys[1:]):
    if x["ticker"] == y["ticker"] and ts(y["created_time"]) - ts(x["created_time"]) < 20:
        found.append(f"DUP-BUY {x['ticker']} at {x['created_time'][11:19]} and {y['created_time'][11:19]}")

# Buy blockers the bot applies before any order: name them, so a "stall" isn't misread as the market (2026-11-29:
# the $26 balance floor blocked every buy for 2 hours while the checks blamed the price range).
try:
    _r = json.load(open(os.path.join(S, "..", "..", "src", "lib", "rules.json")))
    _floor = (_r.get("balanceFloor") or {}).get("cents")
    _held = sum(float(p.get("market_exposure_dollars") or 0) * 100 for p in d.get("positions", []))
    if _floor and d.get("balanceCents") is not None and d["balanceCents"] + _held < _floor:
        found.append(f"BLOCKED balance floor: cash plus open positions is under the ${_floor / 100:.2f} floor; no buys until it's back above")
    # The 40% safety stop (drawdownStop), mirrored from ledger.drawdownFrom: drop from the best running point of trades
    # closed since drawdownStop.since, over balance + drop. Nov 30 9:52-11 PM PT it halted every buy for an hour and
    # this check never said so (only the floor and the daily limit were checked).
    _ds = _r.get("drawdownStop") or {}
    if _ds.get("fraction"):
        _since = (_ds.get("since") or "2000-01-01T00:00")[:16]
        _cut = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=_ds.get("days", 7))).strftime("%Y-%m-%dT%H:%M")
        _hist = (d.get("history") or {}).get("trades") or (d.get("today") or {}).get("trades") or []
        _run = 0.0; _peak = 0.0
        for _t in sorted((t for t in _hist if t["closedAt"][:16] >= max(_since, _cut)), key=lambda t: t["closedAt"]):
            _run += _t["profitCents"]; _peak = max(_peak, _run)
        _drop = _peak - _run
        _base = (d.get("balanceCents") or 0) + _drop
        _share = _drop / _base if _base > 0 else 0
        if _share >= _ds["fraction"]:
            found.append(f"BLOCKED safety stop: down ${_drop / 100:.2f} ({_share * 100:.0f}%) from the best point since {_since}; no buys until the user says resume")
        elif _share >= 0.30:
            found.append(f"SAFETY-STOP WARNING: down ${_drop / 100:.2f} ({_share * 100:.0f}%) from the best point since {_since}; stop at {_ds['fraction'] * 100:.0f}%")
    _dl = _r.get("dailyLossFraction")
    # The bot counts the day from midnight Pacific (the runner's daySinceSec); the activity feed's "today" is the last
    # 24 hours, so summing it gave a false BLOCKED (Nov 30 5:08 PM PT: feed -8.17 vs the bot's -2.64). Recount here.
    _pt = dt.timezone(dt.timedelta(hours=-8))
    _mid = dt.datetime.now(_pt).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M")
    _today = sum(t["profitCents"] for t in (d.get("today") or {}).get("trades", []) if t["closedAt"] >= _mid)
    # The user can switch the limit off for a while (dailyLossOffUntil); then it isn't a blocker (Nov 29 16:08: this
    # line kept reporting BLOCKED after the user's "Resume normally").
    _off = _r.get("dailyLossOffUntil")
    _off_now = bool(_off) and dt.datetime.now(dt.timezone.utc) < dt.datetime.fromisoformat(_off.replace("Z", "+00:00"))
    if _dl and not _off_now and _today is not None and d.get("balanceCents") and -_today >= max(50, d["balanceCents"] * _dl):
        found.append(f"BLOCKED daily loss limit: today's loss {_today / 100:+.2f} reached {round(_dl * 100)}% of the balance")
except Exception as e:
    found.append(f"BLOCK-CHECK FAILED {e}")

orders = d.get("orders", [])
if orders:
    last = max(ts(o["created_time"]) for o in orders)
    if now - last > 30 * 60:
        found.append(f"STALL no order for {(now - last) / 60:.0f} minutes (last at {dt.datetime.fromtimestamp(last, dt.timezone.utc).isoformat()[11:19]} UTC)")
else:
    # The activity feed only lists recent orders, so an empty list means a long stall, not "all fine".
    lastc = max((ts(t["openedAt"]) for t in d.get("history", {}).get("trades", [])), default=None)
    found.append("STALL no orders in the activity feed's recent window" + (f" (last buy {(now - lastc) / 60:.0f} minutes ago)" if lastc else ""))

# Every closed trade, one line each (the user, Nov 29: "It needs to flag individual trades too ... What if a single
# trade like before loses $0.50"). Losses are checked against the live rules; anything a known rule should have
# prevented, or a loss of $0.50+, or a sale far below the -30% cut, is flagged for a tick_log look (trade_check.sql).
_re = __import__("re")
_MON = {m: i + 1 for i, m in enumerate("JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split())}
try:
    _rules = json.load(open(os.path.join(S, "..", "..", "src", "lib", "rules.json")))
except Exception:
    _rules = {}
_b = _rules.get("bounce") or {}


def _research(t):
    """A research test trade: a 1-cent buy, or one placed during a closeFav* trial (e.g. $0.50 for an hour)."""
    if t["costCents"] <= 6:
        return True
    if t.get("coin") == "BTCH":
        return False
    for cf in [_rules.get("closeFav") or {}] + list(_rules.get("closeFavExtra") or []):
        tr = (cf or {}).get("trial") or {}
        # Trials last one hour (the user's rule), so only trades in the hour before "until" count.
        start = (dt.datetime.fromisoformat(tr["until"].replace("Z", "+00:00")) - dt.timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%S") if tr else ""
        if tr and start <= t.get("openedAt", "") < tr.get("until", "") and t["costCents"] <= tr.get("betCents", 0) * 2.5 + 1:
            return True
    return False


_cut = _rules.get("cutLossPct") or 0.3
for t in sorted((t for t in trades if t.get("closedAt") and ts(t["closedAt"]) >= since), key=lambda t: t["closedAt"]):
    # 15-minute tickers end -YYMONDDHHMM-; hourly ones (KXBTCD-26NOV2918-T...) -YYMONDDHH- with the close on the hour.
    m = _re.search(r"-(\d\d)([A-Z]{3})(\d\d)(\d\d)(\d\d)?-", t["ticker"])
    left = None
    if m:
        close = dt.datetime(2000 + int(m.group(1)), _MON[m.group(2)], int(m.group(3)), int(m.group(4)), int(m.group(5) or 0), tzinfo=dt.timezone(dt.timedelta(hours=-5)))
        left = close.timestamp() - ts(t["openedAt"])
    pct = 100 * t["profitCents"] / t["costCents"] if t["costCents"] else 0
    sold = t.get("soldAtCents")
    head = f"{t['coin']} {t['ticker']} {t['side']} {t['boughtAtCents']:.0f}c -> {sold if sold is not None else '?'}{'c' if sold is not None else ''} {t['profitCents'] / 100:+.2f} ({pct:+.0f}%), bought with {left / 60 if left else 0:.1f} min left, {t.get('how', '?')}"
    if t["profitCents"] >= 0:
        found.append(f"WIN {head}")
        continue
    why = []
    # The hourly favourite (BTCH, 90-95% with ~15 min left) and the 1-cent tests have their own rules (bug_scan.py checks
    # them); judging them by the main bot's 13-minute / 65-72% limits printed a false "BUG?" (Nov 30 3:08 PM PT).
    _own = t["coin"] == "BTCH" or _research(t)
    if t["profitCents"] <= -50:
        why.append("loss $0.50+")
    # On the sale price (fees add a few points to every loss): more than 8 points past the cut.
    if sold is not None and t.get("how") == "sold" and sold / t["boughtAtCents"] - 1 <= -(_cut + 0.08):
        why.append(f"sold far below the -{round(_cut * 100)}% cut")
    if not _own and left is not None and _b.get("maxSecondsLeft") and left > _b["maxSecondsLeft"] + 5:
        why.append(f"bought with {left / 60:.1f} min left, outside the rule (max {_b['maxSecondsLeft'] / 60:.1f}): BUG?")
    # Fee-free waiting orders buy a cent or so under the ask (by design), so allow 1.5 below the band.
    _lt = (_b.get("confidence") or {}).get("late")
    _in_late = bool(_lt) and left is not None and left <= _lt["maxSecondsLeft"] + 10 and _lt["fromCents"] - 1.5 <= t["boughtAtCents"] <= _lt["toCents"] + 2.5
    if not _own and _b.get("fromCents") is not None and not _in_late and not (_b["fromCents"] - 1.5 <= t["boughtAtCents"] <= _b["toCents"] + 2.5):
        why.append(f"bought at {t['boughtAtCents']:.0f}c, outside the {_b['fromCents']}-{_b['toCents']}c band: BUG?")
    found.append(("LOSS-FLAG " if why else "LOSS ") + head + (" | " + "; ".join(why) if why else "") + " | check: trade_check.sql with this ticker")

p = sum(t["profitCents"] for t in recent)
c = sum(t["costCents"] for t in recent) or 1
w = sum(t["profitCents"] > 0.5 for t in recent)
big = [t for t in recent if t["profitCents"] <= -0.2 * t["costCents"]]
# RULES NOW, from rules.json (the scheduled prompts' rule summaries go stale; Nov 30 they still said "daily loss limit
# off" and "climb held" hours after both changed, and I misread a stall twice). Trust this line over any prompt text.
try:
    _r2 = json.load(open(os.path.join(S, "..", "..", "src", "lib", "rules.json")))
    _b = _r2.get("bounce") or {}; _c = _b.get("confidence") or {}; _hl = _c.get("highLevel") or {}
    _now = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M")
    _ov = [o for o in (_hl.get("overrides") or []) if o.get("from", "")[:16] <= _now < o.get("until", "")[:16]]
    _bo = _r2.get("boostHours") or {}; _hf = _c.get("highFilter"); _ds = _r2.get("drawdownStop") or {}
    _off = _r2.get("dailyLossOffUntil")
    _dlon = bool(_r2.get("dailyLossFraction")) and not (_off and _now < _off[:16])
    print("RULES NOW: high size " + (f"{_ov[0]['fraction'] * 1.5 * 100:.1f}% (after a loss {_ov[0].get('onLossFraction', _ov[0]['fraction']) * 1.5 * 100:.1f}%)" if _ov else "ladder")
          + (f"; morning {_bo['fromMinutePT'] // 60}-{_bo['toMinutePT'] // 60} PT x{_bo.get('highScale')}" + (f", climb {_bo['climb']['base'] * 100:.0f}% +{_bo['climb']['step'] * 100:.0f}%/win to {_bo['climb']['max'] * 100:.0f}%" if _bo.get("climb") else ", no climb") if _bo else "")
          + (f"; high filter outside morning: 15-min move <{_hf['maxMove15'] * 1e4:.0f} bp, ask <={_hf['maxAskCents']}%" if _hf else "")
          + f"; medium {'off' if _c.get('skipMedium') else 'on'}; safety stop {(_ds.get('fraction') or 0) * 100:.0f}% since {(_ds.get('since') or '')[:16]}"
          + f"; daily loss limit {'ON ' + str(round(_r2['dailyLossFraction'] * 100)) + '%' if _dlon else 'off'}")
except Exception as e:
    print(f"RULES NOW: couldn't read rules.json ({e})")
print(f"SUMMARY last {MIN} min: {len(recent)} trades, {w} won, {p / 100:+.2f}, {100 * p / c:+.1f}c per $1, {len(big)} losses of 20%+")
for t in big:
    print(f"  BIG LOSS {t['openedAt'][11:19]} {t['coin']} {t['side']} {t['boughtAtCents']}c -> {t['soldAtCents']}c {t['profitCents']:+.1f}c")
for f in found:
    print(f)
if not found:
    print("NO ANOMALIES")
# DAILY-LIMIT: the bot refuses all buys once today's loss (since midnight PT) passes
# dailyLossFraction x the current balance. Only the shown coin's refusal reaches the
# logs, so this went unseen for 5 hours on 2026-11-28; check it from the numbers.
try:
    rules = json.load(open(os.path.join(S, "..", "..", "src", "lib", "rules.json")))
    frac = rules.get("dailyLossFraction")
    nowdt = dt.datetime.now(dt.timezone.utc)
    mid = (nowdt - dt.timedelta(hours=8)).replace(hour=0, minute=0, second=0, microsecond=0) + dt.timedelta(hours=8)
    day_p = sum(t["profitCents"] for t in trades if ts(t["closedAt"]) >= mid.timestamp())
    bal = float(d.get("balanceCents") or 0)
    off = rules.get("dailyLossOffUntil")
    if off and nowdt.timestamp() < ts(off): frac = None  # switched off by the user until then
    if frac and bal > 0 and -day_p > frac * bal:
        print(f"DAILY-LIMIT holding buys: today {day_p / 100:+.2f} past {frac:.0%} of the balance (${frac * bal / 100:.2f}); resumes at midnight PT")
        found.append('daily')
except Exception as e:
    print("daily-limit check failed:", e)
# LOSS WATCH (the user: react to losing swiftly, as a high priority).
try:
    now_s = time.time()
    def stat(L):
        p = sum(t["profitCents"] for t in L); c = sum(t["costCents"] for t in L) or 1
        return len(L), sum(t["profitCents"] > 0.5 for t in L), p, 100 * p / c
    # The user (Nov 29): "I never want to know since 9am yesterday I want to know since today & since the rule changes".
    # TODAY = since midnight Pacific; SINCE-CHANGE = since the latest rule change (RULES_SINCE; update it with each change).
    pt = dt.timezone(dt.timedelta(hours=-8))
    midnight = dt.datetime.now(pt).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M")
    rules_since = os.environ.get("RULES_SINCE", "2026-11-29T11:27")
    for label, cut in (("all trades since midnight PT (incl. switched-off setups; do NOT report)", midnight), (f"SINCE-CHANGE (rules from {rules_since} UTC)", rules_since)):
        n, w, p, pc = stat([t for t in trades if t["openedAt"] >= cut])
        print(f"{label}: {n} trades, {w} won / {n - w} lost, {p / 100:+.2f}, {pc:+.1f}c per $1")
    # The user (Nov 30 2:50 PM PT): today's total mixed setups since switched off with the ones still running, "blocking me
    # from really understanding how well today is performing". Every report shows the two separately. RUNNING = the hourly
    # favourite (BTCH) and the 1-cent tests (cost <= 6c); everything else today came from setups now paused/off. Update
    # this split if a setup above 1 cent goes live again.
    tod = [t for t in trades if t["openedAt"] >= midnight]
    run = [t for t in tod if t["coin"] == "BTCH" or _research(t)]
    off = [t for t in tod if not (t["coin"] == "BTCH" or _research(t))]
    # The user (Nov 30 4:05 PM PT): "Don't mention this anymore as I don't need to know about our old losses" -> report
    # only the still-running line; the switched-off setups' result is no longer printed.
    # The user (Dec 1 6:05 AM PT): "Yes always split the data that way money maker vs research" -> every report gives the
    # money-maker (hourly favourite, BTCH) and the research (1-cent tests) as separate lines, then the total.
    mm = [t for t in run if t["coin"] == "BTCH"]
    rs = [t for t in run if t["coin"] != "BTCH"]
    for label, L in (("TODAY TO REPORT - MONEY-MAKER (hourly favourite)", mm), ("TODAY TO REPORT - RESEARCH (1c tests)", rs), ("TODAY TO REPORT - still running (hourly favourite + 1c tests)", run)):
        n, p = len(L), sum(t["profitCents"] for t in L)
        w = sum(t["profitCents"] > 0 for t in L)  # > 0, not > 0.5c: a 1-cent win makes well under half a cent
        print(f"{label}: {n} trades, {w} won, {p / 100:+.2f}")
    last2 = [t for t in trades if ts(t["closedAt"]) >= now_s - 7200]
    n2, w2, p2, pc2 = stat(last2)
    closed = sorted(trades, key=lambda t: t["closedAt"])
    streak = 0
    for t in reversed(closed):
        if t["profitCents"] < -0.5: streak += 1
        else: break
    # The user (Nov 29 ~10:45 AM PT): "Why didn't you update me on our recent streak of losers?" Every report leads with
    # the run once 3+ trades in a row lose: each trade in Las Vegas time (the user's request), coin, side, dollars.
    if streak >= 3:
        from zoneinfo import ZoneInfo
        run = list(reversed(closed))[:streak][::-1]
        lv = lambda iso: dt.datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(ZoneInfo("America/Los_Angeles")).strftime("%-I:%M %p")
        print(f"LOSS-FLAG STREAK: {streak} losses in a row, {sum(t['profitCents'] for t in run) / 100:+.2f} in the run: "
              + "; ".join(f"{lv(t['openedAt'])} {t['coin']} {t['side']} {t['boughtAtCents']:.0f}% {t['profitCents'] / 100:+.2f}" for t in run)
              + " | say it to the user plainly with the cause of each loss and what is being done")
    wins_by_window = {}
    for t in [t for t in trades if ts(t["closedAt"]) >= now_s - 1800 and t["profitCents"] < -0.5]:
        wins_by_window.setdefault(t["ticker"].split("-")[1], []).append(t["coin"])
    cluster = {k: v for k, v in wins_by_window.items() if len(v) >= 2}
    if streak >= 2 or (n2 >= 4 and pc2 <= -5) or cluster:
        print(f"LOSING: last 2 h {n2} trades, {w2} won, {p2 / 100:+.2f} ({pc2:+.1f}c per $1); losing streak {streak}; same-window losses {cluster or 'none'}")
        found.append("losing")
except Exception as e:
    print("loss watch failed:", e)

# SIZE-VS-PLAN: actual bet as a share of the balance vs the level's intended share
# (the betCents minimum made Level 3 bets ~12-19% of the balance instead of 6%; I described 6%).
try:
    b = rules.get("bounce", {}); frac = b.get("betFraction"); floor = (b.get("betCents") or 0) / 100
    # The bot picks its level from autoLevel at run time, so judge sizes against the highest level it can use.
    lv = (b.get("autoLevel") or {}).get("levels")
    if lv: frac, floor = max(l[0] for l in lv), max(l[1] for l in lv) / 100
    bal = float(d.get("balanceCents") or 0) / 100
    if frac and bal > 0:
        strong = (b.get("strongMove") or {}).get("scale", 1)
        plan_hi = max(floor, frac * bal) * strong
        recent_b = [t for t in trades if ts(t["openedAt"]) >= time.time() - 3 * 3600]
        # Only the main bot's own trades: the hourly favourite (cap ladder) and research tests are sized by their own rules (bug_scan.py).
        over = [t for t in recent_b if t["coin"] != "BTCH" and not _research(t) and t["costCents"] / 100 > 1.3 * plan_hi]
        if floor > frac * bal:
            # The user chose to keep the $1 minimum at Level 3 while winning (Nov 28 11:20 AM PT): note it, no alarm.
            print(f"size note: ${floor:.2f} minimum = {100 * floor / bal:.0f}%-{100 * floor * strong / bal:.0f}% of the balance per bet (user's choice while winning)")
        if over:
            print(f"SIZE-VS-PLAN: {len(over)} trades in 3 h cost more than 1.3x the planned top bet (${plan_hi:.2f}): " + ", ".join(f"{t['coin']} ${t['costCents'] / 100:.2f}" for t in over[:5]))
            found.append("size")
except Exception as e:
    print("size check failed:", e)

sys.exit(1 if found else 0)

