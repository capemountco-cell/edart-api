-- Dec 18 5:35 PM PT (the owner: "Do both", after BNB Late50's live copy bought Down at 5:10:28 PM while its paper copy had
-- bought Up at 5:10:10 PM in the same round). A promoted rule's live copy follows its paper copy: every 10 seconds
-- refresh_paper_live_picks() records the side each unpaused promoted rule's paper account takes in each open round (the same
-- first-qualifying-tick logic as paper15_rule / paper15_rule_s), and tick_body passes them to the bot as paperPicks
-- (rule id -> ticker -> side). The bot buys only those rounds and sides (src/lib/loose15.ts looseTest). Applied by hand.
create table if not exists monemetrics.rule_params (
  id text primary key, series text not null, lo real not null, hi real not null, smin int not null, smax int not null, mom int not null);
alter table monemetrics.rule_params enable row level security;
insert into monemetrics.rule_params (id, series, lo, hi, smin, smax, mom) values
  ('early50','KXBTC15M',50,60,600,869,120), ('eth_early50','KXETH15M',50,60,600,869,120), ('eth_mid65','KXETH15M',65,70,300,449,60),
  ('eth_fav55','KXETH15M',55,60,450,599,120), ('eth_late55','KXETH15M',55,75,180,299,60), ('hype_mid50','KXHYPE15M',50,60,300,449,60),
  ('hype_late50','KXHYPE15M',50,55,120,299,60), ('hype_early55','KXHYPE15M',55,60,600,869,120), ('bnb_late65','KXBNB15M',65,70,120,299,120),
  ('bnb_late50','KXBNB15M',50,55,120,299,60), ('bnb_fav85','KXBNB15M',85,90,180,299,120), ('doge_late60','KXDOGE15M',55,70,60,179,60),
  ('doge_mid50','KXDOGE15M',50,65,300,449,120), ('xrp_late60','KXXRP15M',55,70,60,179,60), ('sol_early50','KXSOL15M',50,55,600,869,120),
  ('sol_late60','KXSOL15M',60,65,180,299,120), ('zec_mid50','KXZEC15M',50,65,300,449,60)
on conflict (id) do update set series = excluded.series, lo = excluded.lo, hi = excluded.hi, smin = excluded.smin, smax = excluded.smax, mom = excluded.mom;

create table if not exists monemetrics.paper_live_picks (
  rule text not null, ticker text not null, side text not null, price real, ts timestamptz not null, primary key (rule, ticker));
alter table monemetrics.paper_live_picks enable row level security;

create or replace function monemetrics.refresh_paper_live_picks()
returns int language plpgsql security definer set search_path to '' as $$
declare n int;
begin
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
    join lateral (select e.spot from public.tick_log e where e.ticker = l.ticker and e.ts <= l.ts - make_interval(secs => r.mom) order by e.ts desc limit 1) e on true
    where l.ticker = t.ticker and l.ts > now() - interval '16 minutes' and l.seconds_left between r.smin and r.smax
      and (l.up_ask between r.lo and r.hi or l.down_ask between r.lo and r.hi)
      and ((l.up_ask between r.lo and r.hi and l.spot > e.spot) or (not (l.up_ask between r.lo and r.hi) and l.spot < e.spot))
    order by l.ts limit 1) b on true
  where not exists (select 1 from monemetrics.paper_live_picks x where x.rule = r.id and x.ticker = t.ticker)
  on conflict do nothing;
  get diagnostics n = row_count;
  delete from monemetrics.paper_live_picks where ts < now() - interval '2 days';
  return n;
end $$;
revoke all on function monemetrics.refresh_paper_live_picks() from public, anon, authenticated;

-- tick_log is filled from the bot's own tick replies; ingest every 10 s (was every minute) so paper's pick reaches the bot sooner.
select cron.alter_job((select jobid from cron.job where jobname = 'tick_log_ingest'), schedule := '10 seconds');
select cron.schedule('paper_live_picks', '10 seconds', 'select monemetrics.refresh_paper_live_picks()');

-- tick_body: also pass paperPicks (rule id -> ticker -> side) for unpaused promoted rules, rounds from the last 16 minutes.
create or replace function monemetrics.tick_body()
 returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  day_start bigint;
  ov jsonb;
  hw jsonb;
  pr jsonb;
  pp jsonb;
begin
  day_start := extract(epoch from (date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles'))::bigint;
  select jsonb_build_object('closeSec', extract(epoch from o.close_time)::bigint, 'cents', o.cents) into ov
    from monemetrics.bet_override o where o.close_time = date_trunc('hour', now()) + interval '1 hour' limit 1;
  if extract(minute from now()) between 44 and 47 then
    select jsonb_object_agg(event_ticker, width_pct) into hw from (
      select distinct on (event_ticker) event_ticker, width_pct from public.hourly_log
      where width_pct is not null and first_seen > now() - interval '9 days' order by event_ticker, first_seen) x;
  end if;
  select jsonb_object_agg(p.id, (extract(epoch from p.promoted_at) * 1000)::bigint) into pr from monemetrics.rule_promotions p where not p.paused;
  select jsonb_object_agg(q.rule, q.picks) into pp from (
    select x.rule, jsonb_object_agg(x.ticker, x.side) picks from monemetrics.paper_live_picks x
    join monemetrics.rule_promotions p on p.id = x.rule and not p.paused
    where x.ts > now() - interval '16 minutes' group by x.rule) q;
  return jsonb_build_object('stakeCents', 1000, 'maxTradesPerDay', 1000, 'maxSpentCentsPerDay', 1000000, 'daySinceSec', day_start, 'mode', 'trade')
    || case when ov is null then '{}'::jsonb else jsonb_build_object('betOverride', ov) end
    || case when hw is null then '{}'::jsonb else jsonb_build_object('hourWidths', hw) end
    || case when pr is null then '{}'::jsonb else jsonb_build_object('promoted', pr, 'paperPicks', coalesce(pp, '{}'::jsonb)) end;
end $function$;
