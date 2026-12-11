-- Dec 11 (the owner: "Add an alert if the bot goes quiet for more than 10 minutes, and find out why the 12-2 AM bets were
-- missed"). On Dec 10 from 07:58Z to 10:01Z (11:58 PM to 2:01 AM PT) the 2-second timer kept running but no bot answer
-- was logged, so the 12:45 and 1:45 AM bets never happened. The cause can't be proven (net._http_response is wiped every
-- 30 minutes), but the timer's calls to the bot were timing out on DNS (20 s) and getting 502s, while the same database's
-- calls to Supabase's own functions went through.
--
-- This adds, once a minute (cron job bot_watch):
--   * monemetrics.bot_health: when the bot last answered the timer (last_ok_at), the last failure, and the backup's runs.
--   * monemetrics.bot_tick_failures: per-minute counts of good and failed timer calls, kept 14 days (the 30-minute cleanup
--     no longer erases the evidence).
--   * A backup path: when the bot hasn't answered for 2 minutes, the database asks the monemetrics-app function
--     (?job=kick), which calls the bot's tick from Supabase's function network every 2 seconds for about 55 seconds.
--   * The app's feed reports bot.quietMinutes; the app warns the owner at 10 minutes or more.
-- Applied with execute_sql (as setup-push-and-raise.sql and skip-log.sql were). Idempotent.

create table if not exists monemetrics.bot_health (
  k int primary key default 1 check (k = 1),
  last_ok_at timestamptz,
  last_fail_at timestamptz,
  last_fail text,
  last_kick_at timestamptz,
  last_kick_ok_at timestamptz,
  last_kick_note text,
  quiet_since timestamptz
);
insert into monemetrics.bot_health (k, last_ok_at) values (1, now()) on conflict (k) do nothing;

create table if not exists monemetrics.bot_tick_failures (
  minute timestamptz primary key,
  oks int not null default 0,
  fails int not null default 0,
  sample text,
  kicked boolean not null default false
);
alter table monemetrics.bot_health enable row level security;
alter table monemetrics.bot_tick_failures enable row level security;

-- The body the timer sends to the bot (shared by the timer and the backup, so both send the same thing).
create or replace function monemetrics.tick_body()
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  day_start bigint;
  ov jsonb;
  hw jsonb;
begin
  -- Start of the user's day (Pacific): today's buys and losses count from here.
  day_start := extract(epoch from (date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles'))::bigint;
  -- The owner's Raise tap for the money-maker buy of the hour closing next (set from the app before :44).
  select jsonb_build_object('closeSec', extract(epoch from o.close_time)::bigint, 'cents', o.cents) into ov
    from monemetrics.bet_override o where o.close_time = date_trunc('hour', now()) + interval '1 hour' limit 1;
  -- Recent hours' ladder widths (the calm raise's live record), only around the :45 buy.
  if extract(minute from now()) between 44 and 47 then
    select jsonb_object_agg(event_ticker, width_pct) into hw from (
      select distinct on (event_ticker) event_ticker, width_pct from public.hourly_log
      where width_pct is not null and first_seen > now() - interval '9 days' order by event_ticker, first_seen) x;
  end if;
  return jsonb_build_object('stakeCents', 1000, 'maxTradesPerDay', 1000, 'maxSpentCentsPerDay', 1000000, 'daySinceSec', day_start, 'mode', 'trade')
    || case when ov is null then '{}'::jsonb else jsonb_build_object('betOverride', ov) end
    || case when hw is null then '{}'::jsonb else jsonb_build_object('hourWidths', hw) end;
end $$;

create or replace function monemetrics.tick()
returns void language plpgsql security definer set search_path to '' as $$
declare key text;
begin
  select decrypted_secret into key from vault.decrypted_secrets where name = 'monemetrics_runner_token' limit 1;
  if key is null or length(key) < 32 then return; end if;
  perform net.http_post(
    url := 'https://edart-api.lovable.app/api/kalshi/tick',
    body := monemetrics.tick_body(),
    headers := jsonb_build_object('content-type', 'application/json', 'x-edart-token', key),
    timeout_milliseconds := 20000);
end $$;

-- For the backup (the monemetrics-app function, service role only): the token and the body to send the bot.
create or replace function public.bot_kick_args()
returns jsonb language sql security definer set search_path to '' as $$
  select jsonb_build_object('token', (select decrypted_secret from vault.decrypted_secrets where name = 'monemetrics_runner_token' limit 1),
                            'body', monemetrics.tick_body());
$$;
revoke all on function public.bot_kick_args() from public, anon, authenticated;
grant execute on function public.bot_kick_args() to service_role;

-- The backup reports how its run went.
create or replace function public.bot_kick_done(p_ok int, p_fail int, p_note text)
returns void language sql security definer set search_path to '' as $$
  update monemetrics.bot_health set last_kick_note = left(p_note, 300),
    last_kick_ok_at = case when p_ok > 0 then now() else last_kick_ok_at end where k = 1;
$$;
revoke all on function public.bot_kick_done(int, int, text) from public, anon, authenticated;
grant execute on function public.bot_kick_done(int, int, text) to service_role;

-- What the app's feed shows.
create or replace function public.bot_status()
returns jsonb language sql security definer set search_path to '' as $$
  select jsonb_build_object(
    'lastOkAt', h.last_ok_at,
    'lastKickOkAt', h.last_kick_ok_at,
    -- Minutes since the bot last answered anyone (the timer or the backup).
    'quietMinutes', floor(extract(epoch from now() - greatest(h.last_ok_at, h.last_kick_ok_at)) / 60)::int,
    'backupRunning', h.last_kick_at > now() - interval '2 minutes',
    'lastFail', h.last_fail, 'lastFailAt', h.last_fail_at,
    'failsLastHour', (select coalesce(sum(fails), 0) from monemetrics.bot_tick_failures where minute > now() - interval '1 hour'),
    'oksLastHour', (select coalesce(sum(oks), 0) from monemetrics.bot_tick_failures where minute > now() - interval '1 hour'))
  from monemetrics.bot_health h where h.k = 1;
$$;
revoke all on function public.bot_status() from public, anon, authenticated;
grant execute on function public.bot_status() to service_role;

create or replace function monemetrics.bot_watch()
returns void language plpgsql security definer set search_path to '' as $$
declare
  ok_at timestamptz;
  h monemetrics.bot_health;
  since timestamptz := date_trunc('minute', now()) - interval '2 minutes';
begin
  -- Count each minute's good answers (the bot's tick reply carries "state") and failures. Other calls (the :30 and :46
  -- jobs, the backup request) are a few an hour and are not counted as failures unless they fail too.
  insert into monemetrics.bot_tick_failures (minute, oks, fails, sample)
  select date_trunc('minute', r.created),
         count(*) filter (where r.status_code = 200 and r.content like '%"state"%'),
         count(*) filter (where r.timed_out or r.error_msg is not null or r.status_code >= 500 or r.status_code is null),
         left(max(case when r.timed_out or r.error_msg is not null or r.status_code >= 500 or r.status_code is null
                       then coalesce(r.status_code::text || ' ', '') || coalesce(r.error_msg, left(r.content, 120), 'no answer') end), 200)
  from net._http_response r where r.created >= since
  group by 1
  on conflict (minute) do update set oks = greatest(monemetrics.bot_tick_failures.oks, excluded.oks),
    fails = greatest(monemetrics.bot_tick_failures.fails, excluded.fails),
    sample = coalesce(excluded.sample, monemetrics.bot_tick_failures.sample);
  delete from monemetrics.bot_tick_failures where minute < now() - interval '14 days';

  select max(r.created) into ok_at from net._http_response r
    where r.created >= since and r.status_code = 200 and r.content like '%"state"%';
  update monemetrics.bot_health set last_ok_at = greatest(last_ok_at, ok_at) where k = 1;
  update monemetrics.bot_health b set last_fail_at = f.minute, last_fail = f.sample
    from (select minute, sample from monemetrics.bot_tick_failures where fails > 0 order by minute desc limit 1) f
    where b.k = 1 and f.minute is distinct from b.last_fail_at;

  select * into h from monemetrics.bot_health where k = 1;
  if h.last_ok_at < now() - interval '2 minutes' then
    update monemetrics.bot_health set quiet_since = coalesce(quiet_since, h.last_ok_at), last_kick_at = now() where k = 1;
    update monemetrics.bot_tick_failures set kicked = true where minute = date_trunc('minute', now());
    perform net.http_post(url := 'https://owmjaetntlnugtaelvkr.supabase.co/functions/v1/monemetrics-app?job=kick',
      body := '{}'::jsonb,
      headers := jsonb_build_object('content-type', 'application/json',
        'authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'monemetrics_anon_key'),
        'x-job-token', (select decrypted_secret from vault.decrypted_secrets where name = 'monemetrics_job_token')),
      timeout_milliseconds := 90000);
  else
    update monemetrics.bot_health set quiet_since = null where k = 1;
  end if;
end $$;

select cron.unschedule(jobid) from cron.job where jobname = 'bot_watch';
select cron.schedule('bot_watch', '* * * * *', 'select monemetrics.bot_watch()');
