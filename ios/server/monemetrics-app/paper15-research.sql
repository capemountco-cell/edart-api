-- Dec 20, 2026 8 AM PT (the owner: "Yes move BNB Late50 to paper and add the three paper rules"): the three paper-only
-- rules from the 22-day study of Kalshi's official results (18,298 rounds, 9 coins; index.ts PAPER_RULES lock95, run30,
-- hourfav). Each round's first tick that qualifies, on every 15-minute coin:
--   lock95  the side at 95-98% with 20-40 s left
--   run30   the coin 0.30%+ past its price at the round's start, 5-10 min left: the side it moved toward, at 60-95%
--   hourfav the side at 70-89% with 2-10 min left, only in rounds closing 4:00-4:45 PM or 2:00-2:45 AM PT (00 and 10 UTC)
-- Paper only. Applied by hand.
create or replace function public.paper15_research(p_rule text, p_since timestamp with time zone)
 returns table(ticker text, ts timestamp with time zone, side text, price real)
 language sql stable security definer set search_path to 'public'
as $function$
  with t as (select distinct l.ticker from tick_log l where l.ts >= p_since and l.ticker like 'KX%15M-%')
  select t.ticker, b.ts, b.side, b.price from t
  left join lateral (select o.spot from tick_log o where o.ticker = t.ticker and o.seconds_left >= 780 and o.spot > 0 order by o.ts limit 1) o on true
  join lateral (
    select l.ts,
      case when l.up_ask >= l.down_ask then 'yes' else 'no' end as side,
      greatest(l.up_ask, l.down_ask) as price
    from tick_log l
    where l.ticker = t.ticker and l.ts >= p_since and (
      (p_rule = 'lock95' and l.seconds_left between 20 and 40 and greatest(l.up_ask, l.down_ask) between 95 and 98)
      or (p_rule = 'hourfav' and l.seconds_left between 120 and 600 and greatest(l.up_ask, l.down_ask) between 70 and 89
          and extract(hour from to_timestamp(round(extract(epoch from l.ts + make_interval(secs => l.seconds_left)) / 900) * 900) at time zone 'UTC') in (0, 10))
      or (p_rule = 'run30' and l.seconds_left between 300 and 600 and o.spot is not null and (
          (l.spot >= o.spot * 1.003 and l.up_ask between 60 and 95 and l.up_ask >= l.down_ask)
          or (l.spot <= o.spot * 0.997 and l.down_ask between 60 and 95 and l.down_ask > l.up_ask))))
    order by l.ts limit 1) b on true
$function$;
grant execute on function public.paper15_research(text, timestamp with time zone) to anon, authenticated, service_role;
