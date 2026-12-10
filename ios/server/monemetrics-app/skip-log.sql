-- Dec 10 3 AM PT (the owner: "record the reason for every skip for the next few days first"): every money-maker hour's
-- buy-window verdicts, so a skipped hour shows why (no line at 90-95%, unfilled at 95%, sticky line moved out of range,
-- comeback, safety stop ...). public.hourly_log keeps only BUY verdicts; this keeps all of them, one row per hour.
-- Run once in the Supabase SQL editor (project owmjaetntlnugtaelvkr); safe to run again.

create table if not exists public.hourly_skip_log (
  close_time timestamptz primary key,      -- the hour the :45 buy is for (closes at this top of the hour)
  first_seen timestamptz not null,
  last_seen timestamptz not null,
  first_verdict text,
  last_verdict text,
  verdicts text[] not null default '{}',   -- distinct verdicts this hour (numbers kept), at most 10
  tries int not null default 0,            -- responses with a verdict in the window
  bought boolean not null default false    -- any BUY verdict whose order filled at least one contract
);
alter table public.hourly_skip_log enable row level security;  -- server-side only (service role / SQL)

create or replace function public.hourly_skip_ingest()
returns integer
language plpgsql
security definer
set search_path to 'public', 'net'
as $function$
declare n integer := 0;
begin
  with v as (
    select r.created ts,
           date_trunc('hour', r.created) + interval '1 hour' close_time,
           left(h->>'verdict', 300) vd,
           coalesce((h->>'filled')::numeric, 0) > 0 and h->>'verdict' like 'hourly favourite: BUY%' filled
    from net._http_response r
    cross join lateral (select case when r.content like '{%' then tick_log_try_jsonb(r.content) end j) x
    cross join lateral (select x.j->'hourlyFav' h) y
    where r.created > now() - interval '3 minutes'
      and y.h->>'verdict' like 'hourly favourite%'
  ), g as (
    select close_time, min(ts) f, max(ts) l,
           (array_agg(vd order by ts))[1] fv, (array_agg(vd order by ts desc))[1] lv,
           (array_agg(distinct vd))[1:10] vs, count(*)::int c, bool_or(filled) b
    from v group by close_time
  )
  insert into hourly_skip_log as s (close_time, first_seen, last_seen, first_verdict, last_verdict, verdicts, tries, bought)
  select close_time, f, l, fv, lv, vs, c, b from g
  on conflict (close_time) do update set
    last_seen = greatest(s.last_seen, excluded.last_seen),
    last_verdict = case when excluded.last_seen > s.last_seen then excluded.last_verdict else s.last_verdict end,
    verdicts = (select (array_agg(distinct x))[1:10] from unnest(s.verdicts || excluded.verdicts) x),
    -- Overlapping 3-minute reads see the same responses again; tries is the most seen in one read, not a sum.
    tries = greatest(s.tries, excluded.tries),
    bought = s.bought or excluded.bought;
  get diagnostics n = row_count;
  return n;
exception when others then
  insert into tick_log_errors (msg) values ('hourly_skip_ingest: ' || sqlerrm);
  return -1;
end $function$;

-- Every minute (the bot's tick responses are kept about 30 minutes; the buy window is :45-:46).
select cron.unschedule('hourly_skip_ingest') where exists (select 1 from cron.job where jobname = 'hourly_skip_ingest');
select cron.schedule('hourly_skip_ingest', '* * * * *', 'select public.hourly_skip_ingest()');
