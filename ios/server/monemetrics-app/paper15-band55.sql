-- Dec 18 2026 1:15 AM PT (the owner: "Put the 55-80% 15-min band on paper too"): the Band55 paper rule's pick for each
-- Bitcoin 15-minute round: the first price-log tick with 5-10 minutes left where Up or Down is priced 55-80% (Up first
-- if both). Same window as the Looser rule (paper15_picks), wider band. Read by the monemetrics-app edge function.
create or replace function public.paper15_band55(p_since timestamptz)
returns table(ticker text, ts timestamptz, up_ask real, down_ask real)
language sql stable security definer set search_path to 'public'
as $$
  with t as (
    select distinct l.ticker from tick_log l
    where l.ts >= p_since and l.ticker like 'KXBTC15M-%'
  )
  select t.ticker, b.ts, b.up_ask, b.down_ask
  from t
  join lateral (
    select l.ts, l.up_ask, l.down_ask from tick_log l
    where l.ticker = t.ticker and l.ts >= p_since and l.seconds_left between 300 and 600
      and (l.up_ask between 55 and 80 or l.down_ask between 55 and 80)
    order by l.ts limit 1) b on true
$$;
revoke all on function public.paper15_band55(timestamptz) from public, anon, authenticated;
grant execute on function public.paper15_band55(timestamptz) to service_role;
