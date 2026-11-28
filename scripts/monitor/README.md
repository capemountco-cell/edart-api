# Monemetrics monitoring scripts

Run from this folder. No secrets live here: the diagnostics token comes from the cloud
environment's network secret for edart-api.lovable.app (header x-edart-diag-token), or from
EDART_DIAG_TOKEN if set.

- `anomalies.py [minutes]` - the 15-minute check: summary, today's tally, big losses, and alarms
  (LOSING, DAILY-LIMIT, STALL, OVERSIZED, FLIP, LONG-HOLD, EARLY-LOCK, DUP-BUY, SIZE-VS-PLAN).
- Replay data: `python3 calib_fetch.py 5` (Kalshi markets + 1-minute candles) and
  `python3 spot_fetch.py` (Coinbase 1-minute prices) fill `data/` (gitignored; set MONITOR_DATA to move it).
- Replays: `full_review.py` (every rule vs the live setup, with $24 compounding), `exit_study.py`,
  `lock_study*.py`, `hold_study.py`, `peak_study.py`, `dip_study.py`, `zec_study.py`,
  `regime_sim.py`, `compound_sim2.py`, built on `improve_scan.py`.

Rules and their history: `src/lib/rules.json` and `src/lib/rules-log.md`.
