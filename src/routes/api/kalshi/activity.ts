import { createFileRoute } from "@tanstack/react-router";
import { recent } from "@/lib/activity";
import { dayLedger, historyLedger } from "@/lib/ledger";
import { restingOrders } from "@/lib/resting";
import { balanceCents, credentialsFromEnv, kalshi, KalshiError } from "@/lib/kalshi";

// Read-only diagnostics: the account's balance, open positions, recent
// orders and fills from Kalshi (the truth of what traded), and this server
// instance's recent trading steps (whether Edart is calling, and what was
// decided). Needs the EDART_DIAG_TOKEN secret in the x-edart-diag-token
// header; places nothing.

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function safeEqual(a: string, b: string) {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i % (x.length || 1)] ?? 0) ^ (y[i % (y.length || 1)] ?? 0);
  return diff === 0 && x.length > 0;
}

const why = (e: unknown) => (e instanceof KalshiError || e instanceof Error ? e.message : "unknown error");

/** Only these fields of Kalshi's records are passed on. */
function pick(row: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(keys.filter((k) => row[k] !== undefined && row[k] !== null).map((k) => [k, row[k]]));
}

const FILL_KEYS = ["created_time", "ticker", "order_id", "fill_id", "outcome_side", "book_side", "side", "action", "count_fp", "yes_price_dollars", "no_price_dollars", "fee_cost", "is_taker"];
const SETTLEMENT_KEYS = ["ticker", "market_result", "yes_count_fp", "no_count_fp", "revenue", "fee_cost", "settled_time"];
const ORDER_KEYS = [
  "created_time", "ticker", "status", "outcome_side", "book_side", "side", "action", "type", "time_in_force",
  "initial_count_fp", "fill_count_fp", "remaining_count_fp", "yes_price_dollars", "no_price_dollars", "client_order_id",
];
const POSITION_KEYS = ["ticker", "position_fp", "market_exposure_dollars", "realized_pnl_dollars", "fees_paid_dollars"];

export const Route = createFileRoute("/api/kalshi/activity")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const expected = process.env["EDART_DIAG_TOKEN"];
        const token = request.headers.get("x-edart-diag-token") ?? "";
        if (!expected || !safeEqual(token, expected)) return json({ error: "unauthorized" }, 401);
        const creds = credentialsFromEnv();
        if (!creds) return json({ error: "The Kalshi API key isn't set up on the backend." }, 500);
        const read = async <T>(work: () => Promise<T>): Promise<T | { error: string }> => {
          try {
            return await work();
          } catch (e) {
            return { error: why(e) };
          }
        };
        type Rows = Record<string, unknown>[];
        // Today's trades as the app gets them: since `?since=` (Unix seconds), default the last 24 hours.
        const sinceParam = Number(new URL(request.url).searchParams.get("since"));
        const since = Number.isFinite(sinceParam) && sinceParam > 0 ? sinceParam : Math.floor(Date.now() / 1000) - 86_400;
        const [balance, positions, orders, fills, settlements, today, resting] = await Promise.all([
          read(() => balanceCents(creds)),
          read(async () =>
            ((await kalshi<{ market_positions?: Rows }>(creds, "GET", "/portfolio/positions?count_filter=position&limit=100")).market_positions ?? []).map(
              (r) => pick(r, POSITION_KEYS),
            ),
          ),
          read(async () => ((await kalshi<{ orders?: Rows }>(creds, "GET", "/portfolio/orders?limit=50")).orders ?? []).map((r) => pick(r, ORDER_KEYS))),
          read(async () => ((await kalshi<{ fills?: Rows }>(creds, "GET", "/portfolio/fills?limit=200")).fills ?? []).map((r) => pick(r, FILL_KEYS))),
          read(async () =>
            ((await kalshi<{ settlements?: Rows }>(creds, "GET", `/portfolio/settlements?limit=100&min_ts=${since}`)).settlements ?? []).map((r) =>
              pick(r, SETTLEMENT_KEYS),
            ),
          ),
          read(() => dayLedger(creds, since)),
          read(() => restingOrders(creds)),
        ]);
        // Kalshi's raw balance (with its per-shard breakdown) and per-subaccount
        // shard balances, when `?shards=1`: for diagnosing "insufficient balance".
        const wantShards = new URL(request.url).searchParams.get("shards") === "1";
        const shards = wantShards
          ? {
              balance: await read(() => kalshi<Record<string, unknown>>(creds, "GET", "/portfolio/balance")),
              subaccounts: await read(() => kalshi<Record<string, unknown>>(creds, "GET", "/portfolio/subaccounts/balances")),
              transfers: await read(() => kalshi<Record<string, unknown>>(creds, "GET", "/portfolio/intra_exchange_instance_transfers")),
            }
          : undefined;
        // The app's history, as /api/kalshi/history computes it, when `?historyDays=` is given.
        const historyDays = Number(new URL(request.url).searchParams.get("historyDays"));
        const history =
          Number.isFinite(historyDays) && historyDays >= 1
            ? await read(() => historyLedger(creds, Math.min(365, Math.floor(historyDays)), new URL(request.url).searchParams.get("tz") ?? "America/Los_Angeles"))
            : undefined;
        return json({ now: new Date().toISOString(), since, balanceCents: balance, positions, orders, fills, settlements, today, resting, history, shards, steps: recent(100) });
      },
    },
  },
});
