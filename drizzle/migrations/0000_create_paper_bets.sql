CREATE TABLE public.paper_bets (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rule text NOT NULL,
  ticker text NOT NULL,
  side text NOT NULL CHECK (side IN ('yes', 'no')),
  price_cents real NOT NULL,
  placed_at timestamptz NOT NULL DEFAULT now(),
  close_time timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rule, ticker)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.paper_bets TO service_role;
REVOKE ALL ON public.paper_bets FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.paper_bets_id_seq TO service_role;
REVOKE ALL ON SEQUENCE public.paper_bets_id_seq FROM PUBLIC, anon, authenticated;
ALTER TABLE public.paper_bets ENABLE ROW LEVEL SECURITY;
CREATE INDEX paper_bets_rule_close_time_idx ON public.paper_bets (rule, close_time);