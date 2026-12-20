-- Dec 20, 2026 8:30 AM PT (the owner: "Want me to put Hour fav on real money at $0.25 a bet with a $3 day stop, starting with
-- the 4 PM round today? Yes"): Hour fav's live picks follow its paper account (public.paper15_research 'hourfav'): any coin's
-- 15-minute round closing 00:00-00:45 or 10:00-10:45 UTC, the first tick with 2-10 min left where the higher side is 70-89%.
-- The bot (src/lib/loose15.ts HOURFAV) bets them at $0.25, $3 day stop. Applied by hand.
create or replace function monemetrics.refresh_paper_live_picks()
 returns integer language plpgsql security definer set search_path to '' as $function$
declare n int; m int;
begin
  -- Dec 19, 2026 4:25 PM PT: mom = 0 means no momentum check (Fav72 buys the side priced in its band at about 9 min left).
  insert into monemetrics.paper_live_picks (rule, ticker, side, price, ts)
  select r.id, t.ticker, b.side, b.price, b.ts
  from monemetrics.rule_params r
  join monemetrics.rule_promotions p on p.id = r.id and not p.paused
  cross join lateral (select distinct l.ticker from public.tick_log l where l.ts > now() - interval '16 minutes' and l.ticker like r.series || '-%') t
  join lateral (
    select l.ts,
      case when l.up_ask between r.lo and r.hi then 'yes' else 'no' end as side,
      case when l.up_ask between r.lo and r.hi then l.up_ask else l.down_ask end as price
    from public.tick_log l
    left join lateral (select e.spot from public.tick_log e where e.ticker = l.ticker and e.ts <= l.ts - make_interval(secs => r.mom) order by e.ts desc limit 1) e on r.mom > 0
    where l.ticker = t.ticker and l.ts > now() - interval '16 minutes' and l.seconds_left between r.smin and r.smax
      and (l.up_ask between r.lo and r.hi or l.down_ask between r.lo and r.hi)
      and (r.mom = 0 or (e.spot is not null and ((l.up_ask between r.lo and r.hi and l.spot > e.spot) or (not (l.up_ask between r.lo and r.hi) and l.spot < e.spot))))
    order by l.ts limit 1) b on true
  where not exists (select 1 from monemetrics.paper_live_picks x where x.rule = r.id and x.ticker = t.ticker)
  on conflict do nothing;
  get diagnostics n = row_count;
  -- Hour fav (same picks as its paper account).
  insert into monemetrics.paper_live_picks (rule, ticker, side, price, ts)
  select 'hourfav', t.ticker, b.side, b.price, b.ts
  from (select distinct l.ticker from public.tick_log l where l.ts > now() - interval '16 minutes' and l.ticker like 'KX%15M-%') t
  join lateral (
    select l.ts, case when l.up_ask >= l.down_ask then 'yes' else 'no' end as side, greatest(l.up_ask, l.down_ask) as price
    from public.tick_log l
    where l.ticker = t.ticker and l.ts > now() - interval '16 minutes' and l.seconds_left between 120 and 600
      and greatest(l.up_ask, l.down_ask) between 70 and 89
      and extract(hour from to_timestamp(round(extract(epoch from l.ts + make_interval(secs => l.seconds_left)) / 900) * 900) at time zone 'UTC') in (0, 10)
    order by l.ts limit 1) b on true
  where exists (select 1 from monemetrics.rule_promotions p where p.id = 'hourfav' and not p.paused)
    and not exists (select 1 from monemetrics.paper_live_picks x where x.rule = 'hourfav' and x.ticker = t.ticker)
  on conflict do nothing;
  get diagnostics m = row_count;
  delete from monemetrics.paper_live_picks where ts < now() - interval '2 days';
  return n + m;
end $function$;

-- Hour fav is live full-time (like ALWAYS_LIVE): never paused by the promote job; no longer refused an unpause.
create or replace function public.set_rule_paused(p_id text, p_paused boolean, p_lost_at timestamp with time zone)
 returns boolean language plpgsql security definer set search_path to '' as $function$
begin
  if p_paused and p_id = any (array['fav80','bnb_fav85','hourfav']) then return false; end if;
  if not p_paused and p_id = any (array['hype_early55','hype_mid50','hype_late50','xrp_late60','zec_mid50','eth_late55','fav72','bnb_late65','bnb_late50','lock95','run30','late60','doge_mid50']) then return false; end if;
  if p_paused and exists (select 1 from monemetrics.rule_promotions where id = p_id and forced_at is not null
       and (p_lost_at is null or p_lost_at <= forced_at))
     and not monemetrics.forced_lost(p_id) then return false; end if;
  if not p_paused and exists (select 1 from monemetrics.rule_promotions where id = p_id and benched_until > now()) then return false; end if;
  update monemetrics.rule_promotions set paused = p_paused, paused_at = case when p_paused then now() else null end,
    forced_at = case when p_paused then null else forced_at end
    where id = p_id and paused is distinct from p_paused;
  return found;
end $function$;

-- Dec 20, 8:35 AM PT (the owner: "So then we put these on paper only too"): Late60 and DOGE Mid50 to paper.
update monemetrics.rule_promotions set paused = true, paused_at = now() where id in ('late60', 'doge_mid50');
insert into monemetrics.rule_promotions (id, promoted_at, paper_wins, paper_losses, paper_balance_cents, paused)
values ('hourfav', '2026-12-20T16:30:00Z', 0, 0, 300, false) on conflict (id) do update set paused = false, paused_at = null;

-- Dec 20, 10:20 AM PT (the owner: "Yes"): HYPE Mid50 back on real money at a flat $1 (src/lib/loose15.ts PROMO_FLAT).
create or replace function public.set_rule_paused(p_id text, p_paused boolean, p_lost_at timestamp with time zone)
 returns boolean language plpgsql security definer set search_path to '' as $function$
begin
  if p_paused and p_id = any (array['fav80','bnb_fav85','hourfav','hype_mid50']) then return false; end if;
  if not p_paused and p_id = any (array['hype_early55','hype_late50','xrp_late60','zec_mid50','eth_late55','fav72','bnb_late65','bnb_late50','lock95','run30','late60','doge_mid50']) then return false; end if;
  if p_paused and exists (select 1 from monemetrics.rule_promotions where id = p_id and forced_at is not null
       and (p_lost_at is null or p_lost_at <= forced_at))
     and not monemetrics.forced_lost(p_id) then return false; end if;
  if not p_paused and exists (select 1 from monemetrics.rule_promotions where id = p_id and benched_until > now()) then return false; end if;
  update monemetrics.rule_promotions set paused = p_paused, paused_at = case when p_paused then now() else null end,
    forced_at = case when p_paused then null else forced_at end
    where id = p_id and paused is distinct from p_paused;
  return found;
end $function$;
update monemetrics.rule_promotions set paused = false, paused_at = null where id = 'hype_mid50';

-- Dec 20, 2026 10:40 AM PT (the owner: "Yes keep money on just those two"): real money is Hour fav and HYPE Mid50 only.
-- Fav80 and BNB Fav85 go to paper (guard flipped, then paused).
CREATE OR REPLACE FUNCTION public.set_rule_paused(p_id text, p_paused boolean, p_lost_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_paused and p_id = any (array['hourfav','hype_mid50']) then return false; end if;
  if not p_paused and p_id = any (array['hype_early55','hype_late50','xrp_late60','zec_mid50','eth_late55','fav72','bnb_late65','bnb_late50','lock95','run30','late60','doge_mid50','fav80','bnb_fav85']) then return false; end if;
  if p_paused and exists (select 1 from monemetrics.rule_promotions where id = p_id and forced_at is not null
       and (p_lost_at is null or p_lost_at <= forced_at))
     and not monemetrics.forced_lost(p_id) then return false; end if;
  if not p_paused and exists (select 1 from monemetrics.rule_promotions where id = p_id and benched_until > now()) then return false; end if;
  update monemetrics.rule_promotions set paused = p_paused, paused_at = case when p_paused then now() else null end,
    forced_at = case when p_paused then null else forced_at end
    where id = p_id and paused is distinct from p_paused;
  return found;
end $function$;

update monemetrics.rule_promotions set paused = true, paused_at = now(), forced_at = null
  where id in ('fav80','bnb_fav85') and paused is distinct from true;

-- Dec 20, 2026 12:20 PM PT (the owner: "Just BNB Late50 at $0.25 then"): BNB Late50 live at a flat $0.25, $3 day stop.
-- Guard: bnb_late50 moved from refuse-unpause to refuse-pause (same function body as above with that one change).
update monemetrics.rule_promotions set paused=false, paused_at=null, promoted_at=now() where id='bnb_late50';

-- Dec 20, 2026 12:40 PM PT (the owner: "Move bnb late50 back to paper"): guard back to refusing bnb_late50's unpause
-- (and no longer refusing its pause), then paused.
update monemetrics.rule_promotions set paused=true, paused_at=now(), forced_at=null where id='bnb_late50';

-- Dec 20, 2026 2:05 PM PT (the owner: "Yes and then go from $1 to $5 and then $10 and then $15"): HYPE Late50 live.
-- Guard: hype_late50 moved from refuse-unpause to refuse-pause (same function body as above with that change).
update monemetrics.rule_promotions set paused=false, paused_at=null, promoted_at=now() where id='hype_late50';
