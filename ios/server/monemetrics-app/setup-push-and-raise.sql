-- Dec 9 PM PT: database setup for the calm raise and the :45 change push (run once, in this order, in the Supabase SQL
-- editor of the monemetrics project). Steps 1-2 are safe before PR #486 is merged; steps 3-4 only after the merge AND after
-- monemetrics-app is redeployed. Not a migration: this project's own setup, like monemetrics.bet_override.

-- 1. Push devices and the :30 forecast (service role only).
create table if not exists monemetrics.push_device (token text primary key, sandbox boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists monemetrics.hour_forecast (close_time timestamptz primary key, width_pct double precision,
  at timestamptz not null default now(), pushed_at timestamptz);
alter table monemetrics.push_device enable row level security;
alter table monemetrics.hour_forecast enable row level security;

create or replace function public.register_push_device(p_token text, p_sandbox boolean) returns void
language sql security definer set search_path to '' as $$
  insert into monemetrics.push_device (token, sandbox) values (p_token, coalesce(p_sandbox, false))
  on conflict (token) do update set sandbox = excluded.sandbox, updated_at = now();
$$;
create or replace function public.remove_push_device(p_token text) returns void
language sql security definer set search_path to '' as $$
  delete from monemetrics.push_device where token = p_token;
$$;
create or replace function public.list_push_devices() returns table(token text, sandbox boolean)
language sql stable security definer set search_path to '' as $$
  select token, sandbox from monemetrics.push_device;
$$;
create or replace function public.save_hour_forecast(p_close timestamptz, p_width double precision) returns void
language sql security definer set search_path to '' as $$
  insert into monemetrics.hour_forecast (close_time, width_pct) values (p_close, p_width)
  on conflict (close_time) do update set width_pct = excluded.width_pct, at = now();
  delete from monemetrics.hour_forecast where close_time < now() - interval '14 days';
$$;
create or replace function public.get_hour_forecast(p_close timestamptz) returns double precision
language sql stable security definer set search_path to '' as $$
  select width_pct from monemetrics.hour_forecast where close_time = p_close;
$$;
-- True only the first time it is called for an hour (one push per hour).
create or replace function public.mark_hour_pushed(p_close timestamptz) returns boolean
language plpgsql security definer set search_path to '' as $$
declare n int;
begin
  insert into monemetrics.hour_forecast (close_time, width_pct, pushed_at) values (p_close, null, now())
  on conflict (close_time) do update set pushed_at = now() where monemetrics.hour_forecast.pushed_at is null;
  get diagnostics n = row_count;
  return n > 0;
end $$;
do $$ declare f text; begin
  foreach f in array array['register_push_device(text,boolean)', 'remove_push_device(text)', 'list_push_devices()',
    'save_hour_forecast(timestamptz,double precision)', 'get_hour_forecast(timestamptz)', 'mark_hour_pushed(timestamptz)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- 2. The timer passes recent hour widths around :45 (minutes 44-47), so the calm raise counts live wins in its band.
--    The bot before PR #486 ignores the extra field.
create or replace function monemetrics.tick() returns void language plpgsql security definer set search_path to '' as $function$
declare
  key text;
  day_start bigint;
  ov jsonb;
  hw jsonb;
begin
  select decrypted_secret into key from vault.decrypted_secrets where name = 'monemetrics_runner_token' limit 1;
  if key is null or length(key) < 32 then
    return;
  end if;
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
  perform net.http_post(
    url := 'https://edart-api.lovable.app/api/kalshi/tick',
    body := jsonb_build_object(
      'stakeCents', 1000,
      'maxTradesPerDay', 1000,
      'maxSpentCentsPerDay', 1000000,
      'daySinceSec', day_start,
      'mode', 'trade'
    ) || case when ov is null then '{}'::jsonb else jsonb_build_object('betOverride', ov) end
      || case when hw is null then '{}'::jsonb else jsonb_build_object('hourWidths', hw) end,
    headers := jsonb_build_object('content-type', 'application/json', 'x-edart-token', key),
    timeout_milliseconds := 20000
  );
end;
$function$;

-- 3. Done Dec 9: the vault secret monemetrics_job_token (random) and public.check_job_token(p_token) (service role only),
--    which the function calls to check the cron jobs' x-job-token header. No function secret to set by hand.
create or replace function public.check_job_token(p_token text) returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'monemetrics_job_token' and decrypted_secret = p_token and length(p_token) >= 32);
$$;
revoke all on function public.check_job_token(text) from public, anon, authenticated;
grant execute on function public.check_job_token(text) to service_role;

-- 4. Done Dec 9 ~1 PM PT (function v16 deployed, anon key in the vault, both jobs active). The cron jobs: :30 saves the forecast; :46 and :48 push the result (the second is a retry; one push per hour).
--    The anon key is the public one the app already uses.
select cron.schedule('monemetrics-push-forecast', '30 * * * *', $$
  select net.http_post(url := 'https://owmjaetntlnugtaelvkr.supabase.co/functions/v1/monemetrics-app?job=forecast',
    body := '{}'::jsonb,
    headers := jsonb_build_object('content-type', 'application/json',
      'authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'monemetrics_anon_key'),
      'x-job-token', (select decrypted_secret from vault.decrypted_secrets where name = 'monemetrics_job_token')),
    timeout_milliseconds := 20000) $$);
select cron.schedule('monemetrics-push-result', '46,48 * * * *', $$
  select net.http_post(url := 'https://owmjaetntlnugtaelvkr.supabase.co/functions/v1/monemetrics-app?job=result',
    body := '{}'::jsonb,
    headers := jsonb_build_object('content-type', 'application/json',
      'authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'monemetrics_anon_key'),
      'x-job-token', (select decrypted_secret from vault.decrypted_secrets where name = 'monemetrics_job_token')),
    timeout_milliseconds := 30000) $$);
-- (monemetrics_anon_key: store the app's public anon key once with
--  select vault.create_secret('<anon key from ios/Monemetrics/FeedClient.swift>', 'monemetrics_anon_key');)
