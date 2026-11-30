-- Bug checks on the 2-second log (Supabase owmjaetntlnugtaelvkr), last 60 minutes, BTC/ETH/SOL/XRP.
-- Each row is a problem; no rows = no bugs. EVERY row gets a cause before reporting (never print a count without asking why). Run with bug_scan.py on every bug check.
with recent as (
  select * from tick_log where ts > now() - interval '60 minutes' and coin in ('BTC','ETH','SOL','XRP')
),
-- BUY-NO-ORDER: the bot decided to buy, no order went out and no position followed within 10 s (a hidden blocker:
-- balance floor, safety stop, daily limit, refusals). One row per market.
buy_no_order as (
  -- Only a RUN of 3+ consecutive BUY rows in one market (no NO BUY between them) counts: a signal that flickers on single
  -- ticks (a flat 15-min direction flipping sides, Nov 30 10:37 PM) is rightly dropped by the re-check right before buying.
  select 'BUY-NO-ORDER' as bug, ticker, min(ts) as first_seen, count(*) as ticks, left(min(verdict), 100) as detail
  from (
    select r.*, sum(case when r.verdict ilike 'BUY%' and r."order" is null then 0 else 1 end) over (partition by r.ticker order by r.ts) run
    from recent r
  ) x
  where x.verdict ilike 'BUY%' and x."order" is null
    and not exists (select 1 from recent q where q.ticker = x.ticker and q.ts between x.ts and x.ts + interval '10 seconds' and (q.pos_side is not null or q."order" is not null))
  group by ticker, run having count(*) >= 3
),
-- CANDLE-MISS: the bot couldn't read the window open / previous window (rate limits or a gate that skips the read).
candle_miss as (
  select 'CANDLE-MISS', ticker, min(ts), count(*), left(min(verdict), 100) from recent
  where verdict ilike '%couldn''t read%' group by ticker having count(*) >= 5
),
-- NO-CUT: a held position whose bid sat 30%+ under its entry for over 10 s without a sell order (high-confidence trades
-- hold to the close since 2026-11-29 17:30 UTC and are left out; HIGH-SOLD checks them the other way).
no_cut as (
  select 'NO-CUT', ticker, min(ts), count(*), 'bid ' || min(case when pos_side = 'up' then up_bid else down_bid end)::text || '% vs entry ' || max(pos_entry_cents)::text || '%'
  from recent where pos_side is not null and pos_entry_cents > 0
    and (case when pos_side = 'up' then up_bid else down_bid end) < pos_entry_cents * 0.70 and "order" is null
    and verdict not ilike 'HOLD: high confidence, held to the close%' and verdict not ilike 'HOLD: late test, held to the close%' and verdict not ilike 'HOLD: medium, held to the close%'
  group by ticker having count(*) >= 6
),
-- NO-TARGET: a held position whose bid sat at its +25% target for over 10 s without a sale (and not held for the $1).
no_target as (
  select 'NO-TARGET', ticker, min(ts), count(*), 'bid at target, verdict: ' || left(min(verdict), 70)
  from recent where pos_side is not null and pos_entry_cents > 0
    and (case when pos_side = 'up' then up_bid else down_bid end) >= pos_entry_cents * 1.25 and "order" is null
    and verdict not ilike '%hold%for the $1%' and verdict not ilike '%held for%' and verdict not ilike 'HOLD: high confidence, held to the close%' and seconds_left > 540
  group by ticker having count(*) >= 6
),
-- CALM-MISS: a "high confidence" buy whose own logged spot moved more than 2.6 bp in the 60 s before (the calm check
-- failed to see a spike; found Nov 29 on BTC Up KXBTC15M-26NOV290715-15).
calm_miss as (
  select 'CALM-MISS', r.ticker, r.ts, null::bigint,
         'spot moved ' || round((abs(ln(r.spot / p.spot)) * 1e4)::numeric, 1)::text || ' bp in the 60 s before a high-confidence buy'
  from recent r
  join lateral (select spot from tick_log q where q.ticker = r.ticker and q.spot is not null and q.ts <= r.ts - interval '60 seconds' order by q.ts desc limit 1) p on true
  -- Window-edge tolerance (Nov 30 3:50 AM PT, ETH Up 71%): a jump exactly ~60 s before the buy slides out of the bot's
  -- 60 s look-back a second or two earlier on one copy than on the log (copies at :00-:03 read 5.7 bp, the :06 copy's
  -- base was the post-jump sample, 2.5 bp). Flag only when every log spot 54-68 s back is more than 2.6 bp away (widened Nov 30 5:28 AM PT: BTC Up 5:24 AM, readings 3.0-3.5 bp next to one copy's calm).
  join lateral (select min(abs(ln(r.spot / q.spot))) * 1e4 mn from tick_log q where q.ticker = r.ticker and q.spot > 0 and q.ts between r.ts - interval '68 seconds' and r.ts - interval '54 seconds') e on true
  where r.verdict ilike 'BUY%high confidence%' and r.spot is not null and abs(ln(r.spot / p.spot)) * 1e4 > 2.6 and coalesce(e.mn, 99) > 2.6
),
-- CALM-SWING: a high-confidence buy whose own logged spot swung more than 5 bp (high/low) in the 60 s before
-- (found Nov 29 on SOL Up KXSOL15M-26NOV290800-00: 11 bp swing, bought 67%, cut at 38%).
calm_swing as (
  select 'CALM-SWING', r.ticker, r.ts, null::bigint,
         'spot swung ' || round((ln(g.hi / g.lo) * 1e4)::numeric, 1)::text || ' bp in the 60 s before a high-confidence buy'
  from recent r
  join lateral (select max(spot) hi, min(spot) lo from tick_log q where q.ticker = r.ticker and q.ts between r.ts - interval '60 seconds' and r.ts) g on true
  where r.verdict ilike 'BUY%high confidence%' and g.lo > 0 and ln(g.hi / g.lo) * 1e4 > 5
),
-- SWING-UNKNOWN: the calm check couldn't measure the last minute's swing 5+ times in an hour (price history lost on a
-- restart and the trade backfill failed; found Nov 29 13:08 on XRP). Unknown blocks high confidence, so it hides trades.
swing_unknown as (
  select 'SWING-UNKNOWN', null::text, min(ts), count(*), 'last-minute swing unknown ' || count(*)::text || 'x in the hour'
  from recent where verdict ilike '%swing unknown%' having count(*) >= 5
),
-- UNKNOWN-READING: ANY verdict that says a reading was unknown / missing / couldn't be read, even once or twice (the user,
-- Nov 29: "It's then an issue you look into always", after I printed 2 "swing unknown" skips without asking why).
-- Every row here gets a cause before the check is reported: harmless with the reason, or fixed.
unknown_reading as (
  select 'UNKNOWN-READING', min(ticker), min(ts), count(*), left(regexp_replace(verdict, '[0-9.]+', '#', 'g'), 100)
  from recent where verdict ilike '%unknown%' or verdict ilike '%couldn''t%' or verdict ilike '%no reading%'
  group by left(regexp_replace(verdict, '[0-9.]+', '#', 'g'), 100)
),
-- MISSED-HIGH: an independent recompute of the high-confidence price test from raw log prices (the user, Nov 29: "are you
-- rechecking if this was correct too?"). 5-10 min left, no position, the coin clearly moved one way over 15 min (>4 bp,
-- past the gap between the log's spot and the bot's 1-minute candle reference), the ask on that side at 65-72%, a calm
-- last minute, and yet the bot said "no 65-72 price on the side". SOL is left out of high confidence, so it's skipped.
missed_high as (
  select 'MISSED-HIGH', r.ticker, min(r.ts), count(*), left(min(r.verdict), 100)
  from recent r
  join lateral (select spot from tick_log x where x.coin = r.coin and x.spot is not null and x.ts <= r.ts - interval '15 minutes' order by x.ts desc limit 1) p15 on true
  join lateral (select spot from tick_log x where x.ticker = r.ticker and x.spot is not null and x.ts <= r.ts - interval '60 seconds' order by x.ts desc limit 1) p on true
  join lateral (select max(spot) hi, min(spot) lo from tick_log x where x.ticker = r.ticker and x.ts between r.ts - interval '60 seconds' and r.ts) g on true
  where r.coin <> 'SOL' and r.seconds_left between 300 and 600 and r.spot is not null and r.pos_side is null
    and abs(ln(r.spot / p15.spot)) * 1e4 > 4
    and (case when r.spot > p15.spot then r.up_ask else r.down_ask end) between 65 and 72
    and abs(ln(r.spot / p.spot)) * 1e4 <= 2.6 and g.lo > 0 and ln(g.hi / g.lo) * 1e4 <= 5
    and r.verdict ilike '%no 65-72%price on the side%'
  group by r.ticker
),
-- HIGH-SOLD: a high-confidence (or against-the-move trial, Nov 30 7:06 PM) position sold before the close (it should hold to settlement since 2026-11-29 ~17:30 UTC,
-- bounce.confidence.highHoldToSettle). A SELL order on a ticker where a high-confidence buy filled, after the change.
high_sold as (
  select 'HIGH-SOLD', s.ticker, min(s.ts), count(*), left(min(s.verdict), 100)
  from recent s
  where s.verdict ilike 'SELL NOW%' and s."order" is not null and s.ts > '2026-11-29T17:45:00Z'
    -- Retired Nov 30 11:50 UTC (PR #316): high trades take the +25% target / -30% cut again, so a sale is expected.
    and s.ts < '2026-11-30T11:48:00Z'
    and exists (select 1 from recent b where b.ticker = s.ticker and b.ts < s.ts and (b.verdict ilike 'BUY%high confidence%' or b.verdict ilike 'BUY%against-the-move test%') and b."order" is not null)
  group by s.ticker
),
-- REBUY-BLOCK-HIGH: since 2026-11-29 17:25 UTC high-confidence setups are exempt from the no-re-buy rule
-- (bounce.rebuyHighAfterLoss); a "no re-buy here" verdict with 5-10 min left (only high buys then) means it wasn't applied.
rebuy_block_high as (
  select 'REBUY-BLOCK-HIGH', ticker, min(ts), count(*), left(min(verdict), 100)
  from recent where ts > '2026-11-29T17:26:00Z' and verdict ilike '%no re-buy here%' and seconds_left <= 600
  group by ticker
),
-- UNKNOWN-COST: a "last-minute move unknown" skip (a server copy with too little price history, e.g. right after a deploy;
-- Coinbase trade backfill can't fill an XRP/ETH minute with 8+ s between trades) on a setup that WAS calm on the merged
-- log (move <=2.6 bp, swing <=5 bp, ask 65-72) while no other copy in the 15 s before / 5 s after rejected it as
-- moved/swung (their move includes the lagging candle move the log can't recompute: ETH 11:08:43 AM, 9.7 bp) and no buy
-- followed in that market. I.e. the unknown actually cost a high trade (Nov 29 review: 15 unknowns since 18:30 UTC, 0 cost).
unknown_cost as (
  select 'UNKNOWN-COST', r.ticker, min(r.ts), count(*), left(min(r.verdict), 100)
  from recent r
  join lateral (select spot from tick_log x where x.coin = r.coin and x.spot is not null and x.ts <= r.ts - interval '60 seconds' order by x.ts desc limit 1) p on true
  join lateral (select max(spot) hi, min(spot) lo from tick_log x where x.coin = r.coin and x.ts between r.ts - interval '60 seconds' and r.ts) g on true
  where r.verdict ilike '%last-minute move unknown%' and r.coin <> 'SOL' and r.spot is not null
    and (r.up_ask between 65 and 72 or r.down_ask between 65 and 72)
    and abs(ln(r.spot / p.spot)) * 1e4 <= 2.6 and g.lo > 0 and ln(g.hi / g.lo) * 1e4 <= 5
    and not exists (select 1 from recent q where q.ticker = r.ticker and q.ts between r.ts - interval '15 seconds' and r.ts + interval '5 seconds' and (q.verdict ilike '%moved % bp in the last minute%' or q.verdict ilike '%swung%'))
    and not exists (select 1 from recent b where b.ticker = r.ticker and b.ts > r.ts and b.verdict ilike 'BUY%' and b."order" is not null)
  group by r.ticker
),
-- SIZECAP-NOHOLD: a buy refused by the stacking cap while nothing was held in that market (Nov 30 3:07 AM PT: the first
-- morning-climb buy, $2.30, was refused "this market already holds a full bet" 4 times; fixed in guards.withinSizeCap).
sizecap_nohold as (
  select 'SIZECAP-NOHOLD', ticker, min(ts), count(*), left(min("order"::text), 100)
  from recent where "order"::text ilike '%size cap%' and pos_side is null group by ticker
),
-- STALE-LOG: the log stopped arriving (ingestion or the bot itself).
stale as (
  select 'STALE-LOG', null::text, max(ts), null::bigint, 'last tick ' || extract(epoch from now() - max(ts))::int || ' s ago'
  from tick_log having max(ts) < now() - interval '3 minutes'
)
select * from buy_no_order
union all select * from candle_miss
union all select * from no_cut
union all select * from no_target
union all select * from calm_miss
union all select * from calm_swing
union all select * from swing_unknown
union all select * from unknown_reading
union all select * from missed_high
union all select * from high_sold
union all select * from rebuy_block_high
union all select * from unknown_cost
union all select * from sizecap_nohold
union all select * from stale
order by 3;
