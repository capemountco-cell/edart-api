-- Dec 18, 2026: paper15_rule for any 15-minute series (the coin paper rules in index.ts PAPER_RULES).
-- Applied to Supabase project owmjaetntlnugtaelvkr with apply_migration ("paper15_rule_series").
CREATE OR REPLACE FUNCTION public.paper15_rule_s(p_series text, p_since timestamp with time zone, p_lo real, p_hi real, p_smin integer, p_smax integer, p_mom_s integer)
 RETURNS TABLE(ticker text, ts timestamp with time zone, side text, price real)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with t as (select distinct l.ticker from tick_log l where l.ts >= p_since and l.ticker like p_series || '-%')
  select t.ticker, b.ts, b.side, b.price from t
  join lateral (
    select l.ts,
      case when l.up_ask between p_lo and p_hi then 'yes' else 'no' end as side,
      case when l.up_ask between p_lo and p_hi then l.up_ask else l.down_ask end as price
    from tick_log l
    join lateral (select e.spot from tick_log e where e.ticker = l.ticker and e.ts <= l.ts - make_interval(secs => p_mom_s) order by e.ts desc limit 1) e on true
    where l.ticker = t.ticker and l.ts >= p_since and l.seconds_left between p_smin and p_smax
      and (l.up_ask between p_lo and p_hi or l.down_ask between p_lo and p_hi)
      and ((l.up_ask between p_lo and p_hi and l.spot > e.spot) or (not (l.up_ask between p_lo and p_hi) and l.spot < e.spot))
    order by l.ts limit 1) b on true
$function$;
GRANT EXECUTE ON FUNCTION public.paper15_rule_s(text, timestamp with time zone, real, real, integer, integer, integer) TO anon, authenticated, service_role;
