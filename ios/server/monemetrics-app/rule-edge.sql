-- Dec 18, 2026 6:20 PM PT (the owner: "low losses, consistent wins", "focus on making money"): a promotable rule may
-- trade live only while its last-3-day replay, counting only rounds after 2 paper wins in a row (the live gate), made
-- at least +5c per $1 over at least 15 such rounds. Refreshed every 15 min; a rule that fails is paused and cannot be
-- unpaused or promoted live until it passes again.
create table if not exists monemetrics.rule_edge (
  id text primary key, n2 int not null, c2 numeric not null, ok boolean not null, updated_at timestamptz not null default now());

create or replace function monemetrics.refresh_rule_edge() returns void language plpgsql security definer set search_path to '' as $$
begin
  with r as (select id, replace(replace(series, 'KX', ''), '15M', '') coin, lo, hi, smin, smax, mom from monemetrics.rule_params),
  x as (select coin, ticker, ts, seconds_left, up_ask, down_ask, spot,
     last_value(spot) over w60 e60, last_value(spot) over w120 e120,
     last_value(up_bid) over wa fu, last_value(down_bid) over wa fd
   from public.tick_log where ticker like '%15M-%' and ts >= now() - interval '3 days'
     and coin in (select coin from r)
   window w60 as (partition by ticker order by ts range between unbounded preceding and interval '60 seconds' preceding),
     w120 as (partition by ticker order by ts range between unbounded preceding and interval '120 seconds' preceding),
     wa as (partition by ticker order by ts rows between unbounded preceding and unbounded following)),
  c as (select distinct on (r.id, x.ticker) r.id, x.ts, x.up_ask between r.lo and r.hi as yes,
     (case when x.up_ask between r.lo and r.hi then x.up_ask else x.down_ask end)::numeric / 100 p, fu, fd
   from r join x on x.coin = r.coin and x.seconds_left between r.smin and r.smax
   where (case when r.mom = 60 then e60 else e120 end) is not null
     and ((x.up_ask between r.lo and r.hi and x.spot > (case when r.mom = 60 then e60 else e120 end))
       or (not (x.up_ask between r.lo and r.hi) and x.down_ask between r.lo and r.hi and x.spot < (case when r.mom = 60 then e60 else e120 end)))
   order by r.id, x.ticker, x.ts),
  o as (select id, ts, p, (yes and coalesce(fu, 0) >= 90) or (not yes and coalesce(fd, 0) >= 90) w from c
   where coalesce(fu, 0) >= 90 or coalesce(fd, 0) >= 90),
  q as (select *, case when w then (1 - p) / p - 0.07 * (1 - p) else -1 end pnl, lag(w, 1) over pp w1, lag(w, 2) over pp w2
   from o window pp as (partition by id order by ts)),
  s as (select r.id, count(q.*) filter (where w1 and w2) n2, coalesce(avg(pnl) filter (where w1 and w2) * 100, 0) c2
   from monemetrics.rule_params r left join q on q.id = r.id group by r.id)
  insert into monemetrics.rule_edge (id, n2, c2, ok, updated_at)
    select id, n2, round(c2, 1), n2 >= 15 and c2 >= 5, now() from s
  on conflict (id) do update set n2 = excluded.n2, c2 = excluded.c2, ok = excluded.ok, updated_at = now();
  update monemetrics.rule_promotions p set paused = true, paused_at = now()
    from monemetrics.rule_edge e where e.id = p.id and not e.ok and not p.paused;
end $$;

create or replace function public.set_rule_paused(p_id text, p_paused boolean) returns boolean language plpgsql security definer set search_path to '' as $$
begin
  if not p_paused and exists (select 1 from monemetrics.rule_edge e where e.id = p_id and not e.ok) then return false; end if;
  update monemetrics.rule_promotions set paused = p_paused, paused_at = case when p_paused then now() else null end
    where id = p_id and paused is distinct from p_paused;
  return found;
end $$;

create or replace function public.promote_rule(p_id text, p_wins integer, p_losses integer, p_balance numeric) returns boolean language plpgsql security definer set search_path to '' as $$
declare bad boolean := exists (select 1 from monemetrics.rule_edge e where e.id = p_id and not e.ok);
begin
  insert into monemetrics.rule_promotions (id, paper_wins, paper_losses, paper_balance_cents, paused, paused_at)
    values (p_id, p_wins, p_losses, p_balance, bad, case when bad then now() end) on conflict (id) do nothing;
  return found;
end $$;

select cron.schedule('rule_edge', '7,22,37,52 * * * *', 'select monemetrics.refresh_rule_edge()');
