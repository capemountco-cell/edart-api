-- Dec 18 1:25 PM PT (the owner: "Any that has 3 wins should automatically go live at $0.25 bets until enough data is in to
-- lift it to $1"). The monemetrics-app promote job (every 5 min) records a paper rule here once its $3 paper account has
-- 3+ wins and is ahead; the bot's timer body (monemetrics.tick_body) passes the list to the bot as `promoted`
-- (rule id -> live since, ms), and the bot bets each one for real (src/lib/loose15.ts PROMOTABLE). Applied by hand.
create table if not exists monemetrics.rule_promotions (
  id text primary key,
  promoted_at timestamptz not null default now(),
  paper_wins int not null,
  paper_losses int not null,
  paper_balance_cents numeric not null
);
alter table monemetrics.rule_promotions enable row level security;

create or replace function public.promote_rule(p_id text, p_wins int, p_losses int, p_balance numeric)
returns boolean language plpgsql security definer set search_path to '' as $$
begin
  insert into monemetrics.rule_promotions (id, paper_wins, paper_losses, paper_balance_cents)
    values (p_id, p_wins, p_losses, p_balance) on conflict (id) do nothing;
  return found;
end $$;
revoke all on function public.promote_rule(text, int, int, numeric) from public, anon, authenticated;
grant execute on function public.promote_rule(text, int, int, numeric) to service_role;

create or replace function public.list_rule_promotions()
returns table (id text, promoted_at timestamptz) language sql security definer set search_path to '' as $$
  select id, promoted_at from monemetrics.rule_promotions order by promoted_at $$;
revoke all on function public.list_rule_promotions() from public, anon, authenticated;
grant execute on function public.list_rule_promotions() to service_role;

create or replace function monemetrics.tick_body()
 returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  day_start bigint;
  ov jsonb;
  hw jsonb;
  pr jsonb;
begin
  day_start := extract(epoch from (date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles'))::bigint;
  select jsonb_build_object('closeSec', extract(epoch from o.close_time)::bigint, 'cents', o.cents) into ov
    from monemetrics.bet_override o where o.close_time = date_trunc('hour', now()) + interval '1 hour' limit 1;
  if extract(minute from now()) between 44 and 47 then
    select jsonb_object_agg(event_ticker, width_pct) into hw from (
      select distinct on (event_ticker) event_ticker, width_pct from public.hourly_log
      where width_pct is not null and first_seen > now() - interval '9 days' order by event_ticker, first_seen) x;
  end if;
  select jsonb_object_agg(p.id, (extract(epoch from p.promoted_at) * 1000)::bigint) into pr from monemetrics.rule_promotions p;
  return jsonb_build_object('stakeCents', 1000, 'maxTradesPerDay', 1000, 'maxSpentCentsPerDay', 1000000, 'daySinceSec', day_start, 'mode', 'trade')
    || case when ov is null then '{}'::jsonb else jsonb_build_object('betOverride', ov) end
    || case when hw is null then '{}'::jsonb else jsonb_build_object('hourWidths', hw) end
    || case when pr is null then '{}'::jsonb else jsonb_build_object('promoted', pr) end;
end $function$;

-- Dec 18 2:30 PM PT (the owner, on Early50 at 3-2 and $2.99 on paper: "This is now one that should be paused until paper
-- trading says otherwise"): a promoted rule is paused (not sent to the bot) while its paper account is at or below $3,
-- and resumes when paper has 3+ wins and is ahead again (the promote job flips it every 5 minutes).
alter table monemetrics.rule_promotions add column if not exists paused boolean not null default false;
alter table monemetrics.rule_promotions add column if not exists paused_at timestamptz;
create or replace function public.set_rule_paused(p_id text, p_paused boolean)
returns boolean language plpgsql security definer set search_path to '' as $$
begin
  update monemetrics.rule_promotions set paused = p_paused, paused_at = case when p_paused then now() else null end
    where id = p_id and paused is distinct from p_paused;
  return found;
end $$;
revoke all on function public.set_rule_paused(text, boolean) from public, anon, authenticated;
grant execute on function public.set_rule_paused(text, boolean) to service_role;
drop function if exists public.list_rule_promotions();
create function public.list_rule_promotions()
returns table (id text, promoted_at timestamptz, paused boolean) language sql security definer set search_path to '' as $$
  select id, promoted_at, paused from monemetrics.rule_promotions order by promoted_at $$;
revoke all on function public.list_rule_promotions() from public, anon, authenticated;
grant execute on function public.list_rule_promotions() to service_role;
-- monemetrics.tick_body() now sends only rules that are not paused: ... from monemetrics.rule_promotions p where not p.paused;
