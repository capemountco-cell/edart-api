-- PAPER TEST (the user, Nov 29 ~10:20 AM PT: "We don't simulate a one hour trade? ... shouldn't we look into a new rule to
-- only cover those"): two add-on high-confidence rules, tracked on the 2-second log from 2026-11-29 18:20 UTC, no money.
-- Each counts only markets the live high rule (5-10 min left, 65-72%, calm minute) did NOT enter, first qualifying
-- tick, held to the close. BTC/ETH/XRP. Go live (small, one at a time) only if 20+ paper trades are positive in both
-- halves of the paper period; drop if clearly negative.
with base as (
  select ts, coin, ticker, seconds_left, up_ask, down_ask, spot,
    first_value(spot) over w60 spot60, max(spot) over w60 hi60, min(spot) over w60 lo60
  from tick_log where spot is not null and seconds_left between 25 and 780 and coin in ('BTC','ETH','XRP')
    and ts > timestamptz '2026-11-29 18:05:00+00'
  window w60 as (partition by ticker order by ts range between interval '60 seconds' preceding and current row)
),
mins as (select coin, date_trunc('minute', ts) m, avg(spot) s from tick_log where spot is not null and ts > timestamptz '2026-11-29 17:45:00+00' group by 1,2),
win as (select ticker, (array_agg(up_bid order by ts desc))[1] last_up, (array_agg(seconds_left order by ts desc))[1] last_sl from tick_log where ts > timestamptz '2026-11-29 18:05:00+00' group by 1),
c as (
  select b.ts, b.coin, b.ticker, b.seconds_left sl,
    case when b.spot > m.s then 'up' else 'down' end side,
    case when b.spot > m.s then b.up_ask else b.down_ask end ask,
    (case when b.spot > m.s then 'up' else 'down' end) = (case when coalesce(w.last_up,0) >= 50 then 'up' else 'down' end) won,
    abs(ln(b.spot/b.spot60))*1e4 mv1, ln(b.hi60/b.lo60)*1e4 sw1
  from base b join mins m on m.coin=b.coin and m.m = date_trunc('minute', b.ts) - interval '15 minutes'
  join win w on w.ticker=b.ticker where w.last_sl <= 20 and b.spot <> m.s
),
live as (select distinct ticker from c where sl between 300 and 600 and ask between 65 and 72 and mv1<=2.6 and sw1<=5),
adds as (
  select 'A 3-5 min, 65-72%, calm' r, * from c where sl between 180 and 300 and ask between 65 and 72 and mv1<=2.6 and sw1<=5
  union all select 'B 1-5 min, 73-82%, calm (late)', * from c where sl between 60 and 300 and ask between 73 and 82 and mv1<=2.6 and sw1<=5
  -- C (the user, Nov 29 2:40 PM: "What about buying at the very last minute"): the favourite at 95-98% with 25-60 s left.
  -- Replay (2-second log, ~3 days, held to the close, fees in): 75-94% loses (-5 to -11c per $1); 95-97% n 55 +0.05c,
  -- 98-99% n 81 +0.2c: break-even, each upset costs ~25-50 wins. Paper only until 100+ trades show an edge.
  union all select 'C last minute, favourite 95-98%', * from c where sl between 25 and 60 and ask between 95 and 98
  -- D (decision replay, Nov 30 6:15 PM PT): 5-10 min left, the side AGAINST the 15-min move at 65-72% while the move's
  -- own side never reached 65-72 (the bot skips these). 36 h log, held: 48 setups, 43 won, +29.9c per $1 (halves +18.2
  -- n 10 / +32.9 n 38); every coin positive. Suspiciously strong for a 65-72% price (live high trades win 3/7 vs the
  -- log's 75%, so the log may be optimistic): paper first.
  union all select 'D against the move, 65-72%, 5-10 min', d.* from (
    select c.ts, c.coin, c.ticker, c.sl, case when c.side='up' then 'down' else 'up' end side,
      case when c.side='up' then x.down_ask else x.up_ask end ask, not c.won won, c.mv1, c.sw1
    from c join tick_log x on x.ticker = c.ticker and x.ts = c.ts
    where c.sl between 300 and 600 and c.ticker not in (select ticker from c where sl between 300 and 600 and ask between 65 and 72)
      and (case when c.side='up' then x.down_ask else x.up_ask end) between 65 and 72) d
),
e as (select distinct on (r, ticker) * from adds where ticker not in (select ticker from live) and ts > timestamptz '2026-11-29 18:20:00+00' order by r, ticker, ts)
select r, count(*) n, sum(won::int) won,
  round((avg((case when won then 100 else 0 end)/ask - 1)*100)::numeric,1) per1,
  string_agg(to_char(ts at time zone 'America/Los_Angeles','HH12:MI AM')||' '||coin||' '||side||' '||round(ask)||'% '||case when won then 'won' else 'lost' end, '; ' order by ts) trades
from e group by r order by r;
