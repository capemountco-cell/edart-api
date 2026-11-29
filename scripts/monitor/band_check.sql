-- Missed-chance check from the bot's own 2-second price log (public.tick_log), replacing band_check.py's
-- Kalshi lookups, which Kalshi rate-limits (Nov 29: 31 of 41 calls refused). No Kalshi calls at all.
-- Per 15-minute market in the last 75 min: the in-band (58-80c) ask range with 10-13 min left per side,
-- the result (from the last logged Up bid, or 100 minus the Down ask; "unclear" when the log stops before the settle), and whether the bot ordered.
with w as (
  select coin, ticker,
    min(up_ask)   filter (where seconds_left between 600 and 780 and up_ask   between 58 and 80) up_min,
    max(up_ask)   filter (where seconds_left between 600 and 780 and up_ask   between 58 and 80) up_max,
    min(down_ask) filter (where seconds_left between 600 and 780 and down_ask between 58 and 80) dn_min,
    max(down_ask) filter (where seconds_left between 600 and 780 and down_ask between 58 and 80) dn_max,
    -- When Down wins, the log often has no Up bid near the close: read the winner from whichever side is quoted.
    (array_agg(coalesce(up_bid, 100 - down_ask) order by ts desc) filter (where coalesce(up_bid, 100 - down_ask) is not null))[1] last_up_bid,
    min(seconds_left) min_left,
    bool_or("order" is not null) ordered
  from tick_log where ts > now() - interval '75 minutes' group by coin, ticker)
select coin, ticker, up_min || '-' || up_max up_band, dn_min || '-' || dn_max dn_band,
  case when min_left > 30 then 'open' when last_up_bid >= 90 then 'Up won' when last_up_bid <= 10 then 'Down won' else 'unclear' end result,
  ordered
from w where up_min is not null or dn_min is not null order by ticker, coin;
