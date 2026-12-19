-- Dec 19, 2026: a rule made live by hand (forced_at) stays live until its next paper loss. forced_lost() judges that from
-- the tick log, which can stop minutes before the close (XRP Late60 lost on paper at 4:00 AM PT and stayed live). The
-- promote job now passes the close time of the newest settled paper loss (Kalshi's settlement); a loss after forced_at counts.
create or replace function public.set_rule_paused(p_id text, p_paused boolean, p_lost_at timestamptz) returns boolean language plpgsql security definer set search_path to '' as $$
begin
  if p_paused and exists (select 1 from monemetrics.rule_promotions where id = p_id and forced_at is not null
       and (p_lost_at is null or p_lost_at <= forced_at))
     and not monemetrics.forced_lost(p_id) then return false; end if;
  if not p_paused and exists (select 1 from monemetrics.rule_promotions where id = p_id and benched_until > now()) then return false; end if;
  update monemetrics.rule_promotions set paused = p_paused, paused_at = case when p_paused then now() else null end,
    forced_at = case when p_paused then null else forced_at end
    where id = p_id and paused is distinct from p_paused;
  return found;
end $$;
create or replace function public.set_rule_paused(p_id text, p_paused boolean) returns boolean language sql security definer set search_path to '' as $$
  select public.set_rule_paused(p_id, p_paused, null::timestamptz);
$$;
revoke all on function public.set_rule_paused(text, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.set_rule_paused(text, boolean, timestamptz) to service_role;
