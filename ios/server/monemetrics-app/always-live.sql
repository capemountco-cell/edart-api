-- Dec 20, 2026 7:25 AM PT (the owner: "Bitcoin, BNB, DOGE"): only Bitcoin Fav80 and Late60, BNB Late50 and Fav85 and DOGE
-- Mid50 bet real money, full-time: a loss never pauses them (the bot drops the bet to $5 instead, src/lib/loose15.ts
-- ALWAYS_LIVE). The paper-only rules (src/lib/loose15.ts PAPER_ONLY) are never unpaused or promoted. The database holds
-- both lists, so no version of the promote job can undo them. Applied by hand.
-- Dec 20, 8 AM PT (the owner: "Yes move BNB Late50 to paper and add the three paper rules"): BNB Late50 went to paper
-- (45% wins at 53% prices over 22 days of Kalshi results); the new research rules lock95, run30 and hourfav are paper only.
create or replace function public.set_rule_paused(p_id text, p_paused boolean, p_lost_at timestamp with time zone)
 returns boolean language plpgsql security definer set search_path to '' as $function$
begin
  if p_paused and p_id = any (array['fav80','late60','bnb_fav85','doge_mid50']) then return false; end if;
  if not p_paused and p_id = any (array['hype_early55','hype_mid50','hype_late50','xrp_late60','zec_mid50','eth_late55','fav72','bnb_late65','bnb_late50','lock95','run30','hourfav']) then return false; end if;
  -- A forced rule stays live until its next paper loss. The tick log can stop minutes before the close, so the promote
  -- job also passes the close time of the newest lost paper round (from Kalshi's settlement): a loss after forced_at counts.
  if p_paused and exists (select 1 from monemetrics.rule_promotions where id = p_id and forced_at is not null
       and (p_lost_at is null or p_lost_at <= forced_at))
     and not monemetrics.forced_lost(p_id) then return false; end if;
  if not p_paused and exists (select 1 from monemetrics.rule_promotions where id = p_id and benched_until > now()) then return false; end if;
  update monemetrics.rule_promotions set paused = p_paused, paused_at = case when p_paused then now() else null end,
    forced_at = case when p_paused then null else forced_at end
    where id = p_id and paused is distinct from p_paused;
  return found;
end $function$;
