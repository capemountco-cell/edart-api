-- SKIPPED MEDIUM TRACKER (the user, Nov 30 9:25 PM: "turn it off but keep tracking if it would have won").
-- Since skipMedium went live, every medium setup logs "NO BUY: medium confidence, skipped (would buy Up/Down at X¢)".
-- First skip per market, held to the close (settled from the market's last bid) and, for comparison, the old medium exits
-- (+25% target, -30% cut, first touch on the log), per $1 after the taker fee. Run with mcp__Supabase__execute_sql
-- (project owmjaetntlnugtaelvkr). If either column turns clearly positive over 20+ skips, propose turning medium back on.
with s as (
  select distinct on (ticker) ticker, coin, ts,
    lower(substring(verdict from 'would buy (Up|Down)')) side,
    substring(verdict from 'at ([0-9.]+)')::numeric ask
  from tick_log
  where verdict ilike 'NO BUY: medium confidence, skipped%' and ts > timestamptz '2026-11-30 05:25:00+00'
  order by ticker, ts
),
w as (select ticker, (array_agg(up_bid order by ts desc))[1] lu, (array_agg(down_bid order by ts desc))[1] ld, (array_agg(seconds_left order by ts desc))[1] ls from tick_log where ticker in (select ticker from s) group by 1),
x as (
  select s.*, case when (s.side='up' and w.lu>=50) or (s.side='down' and w.ld>=50) then 100 else 0 end::numeric px,
    (select min(t.ts) from tick_log t where t.ticker=s.ticker and t.ts>s.ts and (case when s.side='up' then t.up_bid else t.down_bid end) >= s.ask*1.25) t_tg,
    (select min(t.ts) from tick_log t where t.ticker=s.ticker and t.ts>s.ts and (case when s.side='up' then t.up_bid else t.down_bid end) <= s.ask*0.70) t_cut
  from s join w using (ticker) where w.ls <= 20
)
select count(*) n, sum((px=100)::int) would_win,
  round(avg(px/ask - 1 - 0.07*(1-ask/100))*100, 1) held_c_per_1,
  round(avg(case when t_tg is not null and (t_cut is null or t_tg < t_cut) then 0.25 when t_cut is not null then -0.32 else px/ask - 1 end - 0.07*(1-ask/100))*100, 1) exits_c_per_1,
  string_agg(to_char(ts at time zone 'America/Los_Angeles','HH12:MI AM')||' '||coin||' '||side||' '||round(ask)||'% '||case when px=100 then 'would win' else 'would lose' end, '; ' order by ts) skips
from x;
