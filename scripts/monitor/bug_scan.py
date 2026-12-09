"""Bug scan: checks the live bot against its own rules, so bugs are found by me, not by the user.

Run: python3 -I bug_scan.py [minutes]   (default 60)
Prints one BUG line per problem, or "NO BUGS". Exit code 1 when something is found.

Why it exists (the user, 2026-11-29: "Start checking for bugs regularly. This isn't ok that you have so many so
often"). Bugs found by hand on Nov 28-29, and the check that now catches each kind:
  - the $26 balance floor blocked every buy for 2 hours, read as a quiet market -> BLOCKED (anomalies.py) + BUY-NO-ORDER (bug_check.sql)
  - loss alerts looked back 8 minutes every 15, missing trades           -> COVERAGE (scheduled checks overlap; noted here)
  - candle reads gated to an empty window after a rule change             -> GATE-WINDOW below + CANDLE-MISS (bug_check.sql)
  - a flag rule that missed slow losses                                   -> slice_scan.py thresholds
Checks here (no database access; bug_check.sql covers the 2-second log):
  DRIFT        the deployed rules (/api/health) differ from src/lib/rules.json in the repo (deploy didn't land)
  GATE-WINDOW  a rule window that is empty or that a gate in the code can't reach (e.g. min > max)
  OFF-RULE     a buy outside every allowed timing window or the price band (any trade, win or loss)
  FAV-SOLD     an hourly favourite trade (rules.json hourlyFav) sold before the close
  LATE-CUT     a sale more than 8 points below the loss cut
  OVERSIZE     a buy bigger than the largest tier allows (top level x highest scale x 1.1)
  STALE        the activity feed or health endpoint didn't answer, or rules couldn't be read
"""
import datetime as dt
import json
import os
import re
import sys
import time
import urllib.request

MIN = int(sys.argv[1]) if len(sys.argv) > 1 else 60
S = os.path.dirname(os.path.abspath(__file__))
T = os.environ.get("EDART_DIAG_TOKEN", "")
ET = dt.timezone(dt.timedelta(hours=-5))
MONTHS = {m: i + 1 for i, m in enumerate("JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split())}
bugs = []


def get(url):
    for i in range(4):
        try:
            req = urllib.request.Request(url, headers={**({"x-edart-diag-token": T} if T else {}), "User-Agent": "monemetrics-review/1.0"})
            return json.load(urllib.request.urlopen(req, timeout=120))
        except Exception:
            time.sleep(3 + 2 * i)
    return None


repo = json.load(open(os.path.join(S, "..", "..", "src", "lib", "rules.json")))
health = get("https://edart-api.lovable.app/api/health")
act = get("https://edart-api.lovable.app/api/kalshi/activity?historyDays=1")
if not health or not health.get("ok"):
    bugs.append("STALE health endpoint didn't answer ok")
if not act:
    bugs.append("STALE activity feed didn't answer")

# DRIFT: the deployed bounce rules vs the repo's.
if health and health.get("rules"):
    live, mine = health["rules"].get("bounce") or {}, repo.get("bounce") or {}
    for k in ("fromCents", "toCents", "minSecondsLeft", "maxSecondsLeft", "maxRiseCents", "coins", "confidence", "sideScale", "coinScale"):
        if json.dumps(live.get(k), sort_keys=True) != json.dumps(mine.get(k), sort_keys=True):
            bugs.append(f"DRIFT bounce.{k}: deployed {json.dumps(live.get(k))} vs repo {json.dumps(mine.get(k))}")
    for k in ("takeProfit", "cutLossPct", "balanceFloor", "drawdownStop", "holdToSettle", "lockGain"):
        if json.dumps(health["rules"].get(k), sort_keys=True) != json.dumps(repo.get(k), sort_keys=True):
            bugs.append(f"DRIFT {k}: deployed {json.dumps(health['rules'].get(k))} vs repo {json.dumps(repo.get(k))}")

# GATE-WINDOW: every buy window must be non-empty or intentionally replaced by tier windows; list them.
b = repo.get("bounce") or {}
conf = b.get("confidence") or {}
windows = []
if b.get("minSecondsLeft") is not None:
    lo, hi = b["minSecondsLeft"], b.get("maxSecondsLeft", 900)
    if lo <= hi:
        windows.append(("normal", lo, hi))
if conf:
    windows.append(("high", conf["minSecondsLeft"], conf["maxSecondsLeft"]))
    if conf.get("medium"):
        windows.append(("medium", conf["medium"]["minSecondsLeft"], conf["medium"]["maxSecondsLeft"]))
    # The add-on test (confidence.addOn, Nov 29): calm, 3-5 min left, held to the close (its first trade read as OFF-RULE).
    if conf.get("addOn"):
        windows.append(("addon", conf["addOn"]["minSecondsLeft"], conf["addOn"]["maxSecondsLeft"]))
    # The late trial (confidence.late, Nov 30 5:57 AM PT): 1-5 min left at 73-82%, held to the close.
    if conf.get("late"):
        windows.append(("late", conf["late"]["minSecondsLeft"], conf["late"]["maxSecondsLeft"]))
for name, lo, hi in windows:
    if lo > hi:
        bugs.append(f"GATE-WINDOW {name} window is empty ({lo}-{hi} s)")
if not windows:
    bugs.append("GATE-WINDOW no buy window at all: the bot can't buy")
# The candle gate in tick.ts must cover every window that needs candles (normal, medium); high-confidence buys skip
# don't-chase so they don't need them. Check the code still mentions the medium window in candleWorth.
tick = open(os.path.join(S, "..", "..", "src", "routes", "api", "kalshi", "tick.ts")).read()
cw = tick[tick.find("const candleWorth"): tick.find("const candleWorth") + 900]
if conf.get("medium") and "confidence?.medium" not in cw:
    bugs.append("GATE-WINDOW candleWorth (tick.ts) doesn't cover the medium-confidence window: medium buys can't see the previous window")

# Trades: OFF-RULE, LATE-CUT, OVERSIZE.
if act:
    since = time.time() - MIN * 60
    ts = lambda s: dt.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
    levels = (b.get("autoLevel") or {}).get("levels") or [[0.06, 100]]
    top = max(l[0] for l in levels)
    scales = [conf.get("highScale", 1), conf.get("lowScale", 1), (conf.get("medium") or {}).get("scale", 1), (b.get("strongMove") or {}).get("scale", 1) if not conf else 1]
    bal = act.get("balanceCents") or 0
    # The activity page once returned a non-number here (Nov 29 11:08 AM PT) and crashed the whole scan; skip sizing then.
    if not isinstance(bal, (int, float)):
        print(f"size check skipped: balance field was {type(bal).__name__}, not a number")
        bal = 0
    hmax = ((conf.get("highLevel") or {}).get("maxFraction") or 0)
    cap = max(max(b.get("betCents", 0), bal * top) * max(scales), bal * hmax) * 1.1 + 5
    cut = repo.get("cutLossPct") or 0.3
    changed = os.environ.get("RULES_SINCE", "2026-11-29T12:08:00Z")
    for t in act["history"]["trades"]:
        if ts(t["openedAt"]) < since:
            continue
        m = re.search(r"-(\d\d)([A-Z]{3})(\d\d)(\d\d)(\d\d)-", t["ticker"])
        left = None
        if m:
            close = dt.datetime(2000 + int(m.group(1)), MONTHS[m.group(2)], int(m.group(3)), int(m.group(4)), int(m.group(5)), tzinfo=ET)
            left = close.timestamp() - ts(t["openedAt"])
        tag = f"{t['coin']} {t['ticker']} {t['side']} bought {t['boughtAtCents']:.0f}% at {t['openedAt'][11:19]} UTC"
        # The hourly favourite trial (rules.json hourlyFav, Nov 30): its own 90-95% band, held to the close; its first
        # trade (5:45 PM) read as OFF-RULE against the 15-minute band.
        hf = repo.get("hourlyFav") or {}
        # Every trade in its series is the hourly favourite (Dec 1 11:45 AM PT: picked at 90-95%, filled cheaper at 81%,
        # read as OFF-RULE against the main bot's 65-72% band). A fill BELOW its band is a cheaper fill, not a bug.
        if hf and t["ticker"].startswith(hf.get("series", "~") + "-"):
            if t["boughtAtCents"] > hf["hiCents"] + 2.5:
                bugs.append(f"OFF-RULE {tag}: hourly favourite outside its {hf['loCents']}-{hf['hiCents']}% band")
            # Cap check (Dec 2 9 AM PT: $2-$10 cap ladder): no money-maker bet may cost more than the top cap step (+5% for fees).
            # Since Dec 4 the share rule (untilLoss) sizes the money-maker: at most maxCents ($50), calmBand.maxCents and
            # calmFixed.cents ($100) in calm hours. Dec 6 5:28 PM PT: a $50 bet read as OVERSIZE against the old $20 ladder step.
            _lad = hf.get("capLadder") or {}
            _ul = hf.get("untilLoss") or {}
            if _ul and t["openedAt"] >= _ul.get("since", ""):
                # Dec 8 PT: calm $200 (cap 20000), near-calm and jumpy up to $125 (cap 12500), owner one-tap up to $200.
                # The 3:45 PM $125 near-calm bet read as OVERSIZE against the old 10000c cap.
                _top = max([min(_ul.get("maxCents", 1000), 5000), min(_ul.get("jumpyCents") or 0, 12500), 20000 if t["openedAt"] >= "2026-12-09T00:00" else 0]
                           + [min(x, 20000 if k == "calmFixed" else 12500 if k == "nearCalm" else 10000) for k, x in (("calmBand", (_ul.get("calmBand") or {}).get("maxCents")), ("calmFixed", (_ul.get("calmFixed") or {}).get("cents")), ("nearCalm", (_ul.get("nearCalm") or {}).get("cents"))) if x])
                if t.get("costCents", 0) > _top * 1.05:
                    bugs.append(f"OVERSIZE {tag}: cost {t['costCents']:.0f}c above the share-rule cap {_top}c")
            elif _lad.get("steps") and t["openedAt"] >= _lad.get("since", "") and t.get("costCents", 0) > max(_lad["steps"]) * 1.05:
                bugs.append(f"OVERSIZE {tag}: cost {t['costCents']:.0f}c above the top cap step {max(_lad['steps'])}c")
            if t.get("how") == "sold":
                bugs.append(f"FAV-SOLD {tag}: an hourly favourite trade was sold before the close (it holds to settlement)")
            continue
        # The 1-cent near-close favourite test (rules.json closeFav, Nov 30): its own series, band and timings, held to
        # the close; its first trades read as OFF-RULE against the 15-minute band.
        # A market can be in several tests (Nov 30 7:28 PM PT: hourly gold is in both the 90-95% 15-min-before test and the
        # 5-10% underdog test, and a 93% buy read as OFF-RULE against the underdog band): judge it by the test whose band
        # and timing it fits, else the first test that lists the market.
        # The 1-cent model-edge (confidence) test (Dec 2 9:50 AM PT): its own series, 10-11 min window, any price 50-97%.
        me = repo.get("modelEdge") or {}
        if me and any(t["ticker"].startswith(s_ + "-") for s_ in me.get("series", [])) and left is not None and me["minLeft"] - 10 <= left <= me["maxLeft"] + 10:
            if t.get("costCents", 0) > me.get("betCents", 1) * 2.5 + 1:
                bugs.append(f"OVERSIZE {tag}: model-edge test cost {t.get('costCents')}c (bet {me.get('betCents', 1)}c)")
            if t["boughtAtCents"] > me["hiCents"] + 1:
                bugs.append(f"OFF-RULE {tag}: model-edge test above its {me['hiCents']}% top")
            if t.get("how") == "sold":
                bugs.append(f"MICRO-SOLD {tag}: a model-edge test trade was sold before the close (it holds to settlement)")
            continue
        def _fits(c):
            ws = c.get("windows") or [{"minLeft": c.get("minLeft", 0), "maxLeft": c.get("maxLeft", 900)}]
            return (c["loCents"] - 1.5 <= t["boughtAtCents"] <= c["hiCents"] + 1) and (left is None or any(w["minLeft"] - 10 <= left <= w["maxLeft"] + 10 for w in ws))
        _cands = [c for c in [repo.get("closeFav") or {}] + (repo.get("closeFavExtra") or [])
                  if c and any(t["ticker"].startswith(s_ + "-") for s_ in c.get("series", []))]
        cf = next((c for c in _cands if _fits(c)), _cands[0] if _cands else {})
        if cf:
            wins = cf.get("windows") or [{"minLeft": cf.get("minLeft", 0), "maxLeft": cf.get("maxLeft", 900)}]
            # A fill BELOW the band is a cheaper fill, not a bug (Dec 2 12:28 AM PT: Solana "no" sent at 90%, filled at 84%
            # against a resting order). Only a fill above the band means the bot paid more than its rule allows.
            if t["boughtAtCents"] > cf["hiCents"] + 1:
                bugs.append(f"OFF-RULE {tag}: 1-cent test outside its {cf['loCents']}-{cf['hiCents']}% band")
            if left is not None and not any(w["minLeft"] - 10 <= left <= w["maxLeft"] + 10 for w in wins):
                bugs.append(f"OFF-RULE {tag}: 1-cent test bought with {left / 60:.1f} min left, outside its timings")
            # A time-boxed trial bet (Dec 2 6:05 AM PT: research at $0.50 until 7 AM PT) is the allowed size while it runs.
            tr = cf.get("trial") or {}
            bet = tr["betCents"] if tr and t["openedAt"] < tr.get("until", "") else cf.get("betCents", 1)
            if t.get("costCents", 0) > bet * 2.5 + 1:
                bugs.append(f"OVERSIZE {tag}: test cost {t.get('costCents')}c (bet {bet}c)")
            if t.get("how") == "sold":
                bugs.append(f"MICRO-SOLD {tag}: a 1-cent test trade was sold before the close (it holds to settlement)")
            continue
        if t["openedAt"] >= changed and left is not None and not any(lo - 5 <= left <= hi + 5 for _, lo, hi in windows):
            bugs.append(f"OFF-RULE {tag} with {left / 60:.1f} min left, outside every buy window {[(n, lo, hi) for n, lo, hi in windows]}")
        _lt = (conf or {}).get("late")
        _in_late = bool(_lt) and left is not None and left <= _lt["maxSecondsLeft"] + 10 and _lt["fromCents"] - 1.5 <= t["boughtAtCents"] <= _lt["toCents"] + 2.5
        if t["openedAt"] >= changed and not _in_late and not (b.get("fromCents", 0) - 1.5 <= t["boughtAtCents"] <= b.get("toCents", 100) + 2.5):
            bugs.append(f"OFF-RULE {tag}: price outside the {b.get('fromCents')}-{b.get('toCents')}% band")
        # HIGH-SOLD (Nov 30 2:05 AM PT: a high BTC Up bought with 599 s left was sold at +25% by a server copy without the
        # in-memory record; it settled at 100%): a high-confidence trade must hold to settlement under highHoldToSettle.
        if conf.get("highHoldToSettle") and t.get("tier") == "high" and t.get("how") == "sold":
            bugs.append(f"HIGH-SOLD {tag}: sold at {t.get('soldAtCents')}% before the close (high trades hold to settlement)")
        # On the sale price, not profit (fees add a few points to every loss): sold more than 8 points past the cut.
        if t.get("how") == "sold" and t.get("soldAtCents") is not None and t["soldAtCents"] / t["boughtAtCents"] - 1 <= -(cut + 0.08):
            bugs.append(f"LATE-CUT {tag}: sold at {t['soldAtCents']}% ({100 * (t['soldAtCents'] / t['boughtAtCents'] - 1):+.0f}% on price), more than 8 points past the -{round(cut * 100)}% cut")
        if t["openedAt"] >= changed and t.get("costCents", 0) > cap:
            bugs.append(f"OVERSIZE {tag}: cost ${t['costCents'] / 100:.2f} over the ${cap / 100:.2f} most any tier allows")

print("\n".join(bugs) if bugs else "NO BUGS")
sys.exit(1 if bugs else 0)
