-- Dec 20, 2026 7:35 AM PT: Bitcoin Fav80 and Late60 are fixed live rules in the iOS app (Analytics.LiveRule.fixed). Listing them
-- as promoted rules too gave the app the same id twice and it crashed on open. The feed's list leaves them out; the bot still
-- gets them (tick_body reads monemetrics.rule_promotions directly). Applied by hand.
CREATE OR REPLACE FUNCTION public.list_rule_promotions()
 RETURNS TABLE(id text, promoted_at timestamp with time zone, paused boolean)
 LANGUAGE sql SECURITY DEFINER SET search_path TO ''
AS $function$
  select id, promoted_at, paused from monemetrics.rule_promotions where id not in ('fav80','late60') order by promoted_at $function$;
