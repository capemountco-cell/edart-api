-- DECISION REPLAY (the user, Nov 29: "You should always be going back to confirm this was a correct decision ... with past
-- data and see if we would have made a profit"). For every window in the 2-second log, the first entry each rule would take
-- or skip, played out with the live exits (+25% target, -30% cut, first touch on the log, else settlement), per $1 after
-- taker fees, split into halves. A skip is right if its group loses; a taken group must make money in both halves.
-- Approximations: direction = spot vs the coin's average spot in the minute 15 min earlier (the bot uses the 1-minute
-- candle close); the break-even lock and the last-2-minute sale aren't played; one entry per window and group.
-- Run with mcp__Supabase__execute_sql (project owmjaetntlnugtaelvkr). Last 36 hours only (the full log passed the 60 s
-- query limit on Nov 30 at ~170 MB); halves = older / newer 18 hours.
with tl as (select ticker, ts, up_bid, down_bid from tick_log where ts > now() - interval '36 hours' and coin in ('BTC','ETH','SOL','XRP')),
base as (
  select ts, coin, ticker, seconds_left, up_bid, up_ask, down_bid, down_ask, spot,
    first_value(spot) over w60 spot60, max(spot) over w60 hi60, min(spot) over w60 lo60,
    first_value(spot) over w300 spot300
  from tick_log where coin in ('BTC','ETH','SOL','XRP') and spot is not null and ts > now() - interval '36 hours'
  window w60 as (partition by ticker order by ts range between interval '60 seconds' preceding and current row),
         w300 as (partition by coin order by ts range between interval '300 seconds' preceding and current row)
),
mins as (select coin, date_trunc('minute', ts) m, avg(spot) s from tick_log where spot is not null and ts > now() - interval '37 hours' group by 1,2),
win as (
  select ticker, coin, min(ts) t0,
    (array_agg(up_bid order by ts desc))[1] last_up, (array_agg(down_bid order by ts desc))[1] last_down,
    (array_agg(seconds_left order by ts desc))[1] last_sl
  from tick_log where coin in ('BTC','ETH','SOL','XRP') and ts > now() - interval '36 hours' group by 1,2
),
win2 as (
  select w.*, case when coalesce(last_up,0) >= 50 then 'up' when coalesce(last_down,0) >= 50 then 'down' end settled,
    lag(case when coalesce(last_up,0) >= 50 then 'up' when coalesce(last_down,0) >= 50 then 'down' end) over (partition by coin order by t0) prev_side
  from win w
),
c as (
  select b.*, case when b.spot > m.s then 'up' else 'down' end tow
  from base b join mins m on m.coin=b.coin and m.m = date_trunc('minute', b.ts) - interval '15 minutes'
  where b.seconds_left between 300 and 780 and b.spot <> m.s
),
c2 as (
  select c.*, w.prev_side, w.settled, w.last_sl,
    case when tow='up' then up_ask else down_ask end ask_tow,
    case when tow='up' then down_ask else up_ask end ask_against,
    abs(ln(spot/spot60))*1e4 mv1, ln(hi60/lo60)*1e4 sw1,
    (case when tow='up' then 1 else -1 end) * ln(spot/spot300)*1e4 mv5_toward
  from c join win2 w using (ticker, coin)
  where w.last_sl <= 20
),
flags as (
  select ticker, bool_or(seconds_left <= 600 and ask_tow between 65 and 72 and mv1 <= 2.6 and sw1 <= 5) calm_hi,
    bool_or(seconds_left <= 600 and ask_tow between 65 and 72) any_hi, bool_or(seconds_left > 600 and ask_tow between 65 and 72) any_med
  from c2 group by ticker
),
cand as (
  select 'A high taken (5-10, calm, not SOL)' g, ticker, coin, ts, tow side, ask_tow ask, settled from c2
    where seconds_left <= 600 and ask_tow between 65 and 72 and mv1 <= 2.6 and sw1 <= 5 and coin <> 'SOL'
  union all
  select 'B high skipped: not calm (5-10)', ticker, coin, ts, tow, ask_tow, settled from c2 x join flags f using (ticker)
    where seconds_left <= 600 and ask_tow between 65 and 72 and coin <> 'SOL' and (mv1 > 2.6 or sw1 > 5) and not f.calm_hi
  union all
  select 'C SOL high (excluded)', ticker, coin, ts, tow, ask_tow, settled from c2
    where seconds_left <= 600 and ask_tow between 65 and 72 and mv1 <= 2.6 and sw1 <= 5 and coin = 'SOL'
  union all
  select 'D skipped: 65-72 only AGAINST the move (5-10)', ticker, coin, ts, case when tow='up' then 'down' else 'up' end, ask_against, settled from c2 x join flags f using (ticker)
    where seconds_left <= 600 and ask_against between 65 and 72 and not f.any_hi
  union all
  select 'E medium taken (10-13, prev same side, calm 5m)', ticker, coin, ts, tow, ask_tow, settled from c2
    where seconds_left > 600 and ask_tow between 65 and 72 and tow = prev_side and mv5_toward < 5
  union all
  select 'F 10-13 skipped: prev window other side', ticker, coin, ts, tow, ask_tow, settled from c2
    where seconds_left > 600 and ask_tow between 65 and 72 and tow <> prev_side
  union all
  select 'G 10-13 skipped: moved 5bp+ in 5m', ticker, coin, ts, tow, ask_tow, settled from c2
    where seconds_left > 600 and ask_tow between 65 and 72 and tow = prev_side and mv5_toward >= 5
  union all
  select 'H 10-13 skipped: 65-72 only AGAINST the move', ticker, coin, ts, case when tow='up' then 'down' else 'up' end, ask_against, settled from c2 x join flags f using (ticker)
    where seconds_left > 600 and ask_against between 65 and 72 and not f.any_med
),
e as (select distinct on (g, ticker) * from cand order by g, ticker, ts),
sim as (
  -- One hash join instead of per-entry subqueries (the correlated version passed the 60 s limit on Nov 30).
  select e.g, e.ticker, e.coin, e.ts, e.side, e.ask, e.settled,
    (array_agg(case when e.side='up' then x.up_bid else x.down_bid end order by x.ts) filter (where (case when e.side='up' then x.up_bid else x.down_bid end) >= e.ask*1.25))[1] tg_px,
    min(x.ts) filter (where (case when e.side='up' then x.up_bid else x.down_bid end) >= e.ask*1.25) t_tg,
    (array_agg(case when e.side='up' then x.up_bid else x.down_bid end order by x.ts) filter (where (case when e.side='up' then x.up_bid else x.down_bid end) <= e.ask*0.70))[1] cut_px,
    min(x.ts) filter (where (case when e.side='up' then x.up_bid else x.down_bid end) <= e.ask*0.70) t_cut
  from e left join tl x on x.ticker = e.ticker and x.ts > e.ts
  group by e.g, e.ticker, e.coin, e.ts, e.side, e.ask, e.settled
),
px as (
  select s.*,
    case when t_tg is not null and (t_cut is null or t_tg < t_cut) then tg_px
         when t_cut is not null then cut_px
         else case when settled = s.side then 100 else 0 end end exit_px,
    case when settled = s.side then 100 else 0 end settle_px
  from sim s
),
pl as (
  select px.*,
    exit_px/ask - 1 - 0.07*(1-ask/100.0)
      - case when exit_px in (0,100) then 0 else 0.07*(exit_px/100.0)*(1-exit_px/100.0)/(ask/100.0) end per1,
    settle_px/ask - 1 - 0.07*(1-ask/100.0) hold1,
    exit_px > ask won,
    ts < now() - interval '18 hours' first_half
  from px
)
select g, count(*) n, sum(won::int) won, sum((settle_px = 100)::int) settled_won,
  round((avg(per1)*100)::numeric,1) c_per_1,
  round(((avg(per1) filter (where first_half))*100)::numeric,1) half1, count(*) filter (where first_half) n1,
  round(((avg(per1) filter (where not first_half))*100)::numeric,1) half2, count(*) filter (where not first_half) n2,
  round((avg(hold1)*100)::numeric,1) hold_c_per_1
from pl group by g order by g;
