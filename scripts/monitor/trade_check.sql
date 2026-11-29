-- One trade, second by second (Supabase owmjaetntlnugtaelvkr). Replace the ticker and side.
-- Shows the entry verdict (confidence tier), the path of the held side's bid, when it crossed -25%/-30%,
-- the sell order, and how the market ended. Used for every LOSS / LOSS-FLAG line from anomalies.py.
with t as (select 'KXSOL15M-26NOV290245-45'::text ticker, 'up'::text side)
select l.ts, l.seconds_left, l.spot,
       case when t.side = 'up' then l.up_bid else l.down_bid end as side_bid,
       l.pos_side, l.pos_contracts, l.pos_entry_cents,
       round(100.0 * (case when t.side = 'up' then l.up_bid else l.down_bid end) / nullif(l.pos_entry_cents, 0) - 100, 1) as pct_vs_entry,
       left(l.verdict, 140) as verdict, l."order"
from tick_log l join t using (ticker)
where l.verdict ilike 'BUY%' or l.pos_side is not null or l."order" is not null or l.seconds_left <= 30
order by l.ts;
