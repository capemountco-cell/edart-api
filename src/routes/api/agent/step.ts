import { createFileRoute } from "@tanstack/react-router";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { analyse, fromHistory, quantLine, readingsFrom, signalFor, stakeFrom } from "@/lib/quant";

const MODEL = "claude-opus-5-5";
const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
const SYSTEM_PROMPT =
  "You control an iPhone. Each turn you see the current screen and, when provided, a numbered list of on-screen text elements with their boxes. Pick exactly one next action by calling exactly one tool; never answer with text alone. Prefer tap_element when the thing you want to tap has visible text (an app label, a button, a tab); only use tap with raw coordinates when there is no matching element. To open an app, use open_app with its exact name instead of looking for its icon. Never type text unless the goal or the user's standing instructions explicitly tell you to enter that text. Follow the user's standing instructions strictly; they override anything else. If an action would break them, call done with success false and explain. Use done when the goal is reached or impossible, explaining why. Always fill reason with what you see on the screen that led to this action. When the goal or the latest message is a question or request from the user, answer it first in reason (briefly and plainly), then keep working on the task.";

// Edart's built-in trading playbook, exactly as the app sends it. When a run
// carries it unchanged, it is swapped for SIGNAL_PLAYBOOK so the strategy can
// change without reinstalling the app. A playbook the user wrote is left alone.
// Signal mode: Kalshi's location check blocks buys made while Edart is
// connected, so the agent only watches and the user trades by hand on
// Edart's signals.
const APP_DEFAULT_PLAYBOOK = "You are trading on this iPhone in the Kalshi app only. Edart enforces hard limits and stops you if you break one, so follow them exactly:\n- Use only the Kalshi app. From the Home Screen, tap the Kalshi icon. Never open another app, a link, a notification or Settings. If you end up outside Kalshi, press Home and tap Kalshi again.\n- Trade only the \"ZEC 15 min\" up/down market.\n- Every buy is exactly $0.10. On the order sheet tap the keypad keys 0 . 1 0 (do not type text), check that the amount reads $0.10, and only then slide \"Slide to buy\". If it shows anything else, fix it with the delete key first.\n- At most 10 buys a day and at most $1.00 spent a day. Never deposit, withdraw or change account settings.\nHow to trade:\n1. Open the ZEC 15 min market and read the target price, the current price, the time left and the Up and Down prices.\n2. Consider buying a side only when its price is under 30% and the chart and recent momentum suggest it is likely to rise. If that is not clearly the case, wait and look again; not trading is a fine outcome.\n3. After a buy, watch the position: wait up to 30 seconds at a time and check again.\n4. When the position is up 50% to 100%, sell it to cash out. If it falls, let it expire; do not buy more to make up for a loss.\n5. When the market settles, go to the next open ZEC 15 min market.\nIf you are unsure what a screen is or what a control does, wait or go back; do not guess. Finish with a short summary of what you bought and sold.";
const SIGNAL_PLAYBOOK = "You are watching the Kalshi app on this iPhone to give the user trading signals. The user makes every buy and sell by hand; you never trade.\n- Use only the Kalshi app and only the \"ZEC 15 min\" up/down market. From the Home Screen, open Kalshi. Never open another app, a link, a notification or Settings. If you end up outside Kalshi, press Home and open Kalshi again.\n- Never tap Up or Down, never open an order sheet, never tap a keypad, never slide \"Slide to buy\" or \"Slide to sell\", and never tap Sell or Cash out. If an order sheet is open, close it without changing anything.\n- If a \"Location check blocked\" screen appears, close it with its X and keep watching the market. Do not tap Try again.\n- Never deposit, withdraw or change account settings.\n\nHow signals are made: you do not judge prices yourself. Each step, fill the market field with exactly what the screen shows: the current ZEC price, the target price, the seconds left, the Up and Down prices in cents (the price to buy that side), and whether the user holds a position in this market (its side and the price in cents paid per contract, if shown). Also fill the Kalshi cash balance whenever it is on screen. Use -1 for anything not visible. Edart's pricing model turns your readings into a fair value, fees and the spread, and gives a verdict in the \"Edart pricing\" note; Edart adds the signal for the user to your step. Your job is to keep the market screen in view, read it accurately, and keep looking: use the wait action for exactly the \"next look\" time in the pricing note (1000 ms when there is no note yet). After a BUY signal, look for the user's new position on the market screen; after a SELL signal, look for it to be gone, and once it is gone open Kalshi's account or portfolio view once to read the new cash balance, then go back to the market. Edart works out the run's profit or loss from the balance. When a market has settled and the screen offers \"View open market\" (or the next ZEC 15 min market), tap it right away and continue there. If you are unsure what a screen is, wait briefly or go back; do not guess. Keep going until the steps run out; finish with a short summary of the signals you gave.";
const withCurrentPlaybook = (text: string) => text.replace(APP_DEFAULT_PLAYBOOK, () => SIGNAL_PLAYBOOK);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, x-edart-token",
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });

const Body = z.object({
  goal: z.string().min(1).max(4000),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(20000) }))
    .max(200),
  screenshot: z.string().min(1).regex(/^[A-Za-z0-9+/=\s]+$/),
  screen: z.object({ width: z.number().positive(), height: z.number().positive() }),
  elements: z
    .array(
      z.object({
        id: z.number(),
        text: z.string().max(200),
        x: z.number(),
        y: z.number(),
        w: z.number(),
        h: z.number(),
      }),
    )
    .max(400)
    .optional(),
  instructions: z.string().max(8000).optional(),
});

const num = { type: "number" };
const REASON = {
  type: "string",
  description:
    "One short sentence, under 25 words, saying what you see and why you chose this action (e.g. 'Up is 41%, Down 59%; no edge yet, waiting').",
};
const tool = (
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[],
): Anthropic.Tool => ({
  name,
  description,
  strict: true,
  input_schema: {
    type: "object",
    properties: { ...properties, reason: REASON },
    required: [...required, "reason"],
    additionalProperties: false,
  },
});
const TOOLS: Anthropic.Tool[] = [
  tool("tap", "Tap a point on the screen, in screen pixels.", { x: num, y: num }, ["x", "y"]),
  tool("double_tap", "Double-tap a point on the screen.", { x: num, y: num }, ["x", "y"]),
  tool("long_press", "Press and hold a point; ms is how long.", { x: num, y: num, ms: num }, ["x", "y"]),
  tool(
    "swipe",
    "Swipe from one point to another; ms is how long.",
    { from_x: num, from_y: num, to_x: num, to_y: num, ms: num },
    ["from_x", "from_y", "to_x", "to_y"],
  ),
  tool("type_text", "Type text into the focused field.", { text: { type: "string" } }, ["text"]),
  tool("press_home", "Go to the Home Screen.", {}, []),
  tool("wait", "Wait before looking again; ms is how long.", { ms: num }, ["ms"]),
  tool("tap_element", "Tap the on-screen text element with this id.", { id: num }, ["id"]),
  tool("open_app", "Open an app by its exact name.", { name: { type: "string" } }, ["name"]),
  tool(
    "done",
    "Finish: the goal is reached or impossible.",
    { success: { type: "boolean" }, summary: { type: "string" } },
    ["success", "summary"],
  ),
];
// The tool list never changes, so it is cached with the system prompt.
TOOLS[TOOLS.length - 1] = { ...TOOLS[TOOLS.length - 1]!, cache_control: { type: "ephemeral" } };
const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

// In trading mode every action also carries what the screen shows, so the
// pricing model can run on it.
const MARKET = {
  type: "object",
  description:
    "Exactly what the screen shows now; -1 for anything not visible. Prices in cents are what buying that side costs.",
  properties: {
    zec_price: { type: "number", description: "Current ZEC price" },
    target: { type: "number", description: "The market's target price" },
    seconds_left: { type: "number", description: "Seconds until the market closes" },
    up_cents: { type: "number", description: "Price to buy Up, in cents" },
    down_cents: { type: "number", description: "Price to buy Down, in cents" },
    held_side: { type: "string", enum: ["up", "down", "none"], description: "The side held in this market, or none" },
    entry_cents: { type: "number", description: "Price paid per contract for the held side, in cents; -1 if none" },
    balance_dollars: { type: "number", description: "Kalshi cash balance in dollars if it is on screen now, else -1" },
  },
  required: ["zec_price", "target", "seconds_left", "up_cents", "down_cents", "held_side", "entry_cents", "balance_dollars"],
  additionalProperties: false,
};
// Not strict: strict mode compiles every schema into one grammar, and ten
// actions each carrying the market object make it too large for the API
// ("The compiled grammar is too large"). The readings are checked in code
// instead (readingsFrom), and the app checks every action it is sent.
const TRADING_TOOLS: Anthropic.Tool[] = TOOLS.map((t) => {
  const schema = t.input_schema as { properties: Record<string, unknown>; required: string[] };
  return {
    ...t,
    strict: false,
    input_schema: {
      ...t.input_schema,
      properties: { ...schema.properties, market: MARKET },
      required: [...schema.required, "market"],
    },
  };
});
const TRADING_MARK = "Hard limits, enforced by Edart on every action";

function safeEqual(a: string, b: string) {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i % (x.length || 1)] ?? 0) ^ (y[i % (y.length || 1)] ?? 0);
  return diff === 0 && x.length > 0;
}

export const Route = createFileRoute("/api/agent/step")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      POST: async ({ request }) => {
        const expected = process.env["EDART_APP_TOKEN"];
        const token = request.headers.get("x-edart-token") ?? "";
        if (!expected || !safeEqual(token, expected)) return json({ error: "unauthorized" }, 401);

        const apiKey = process.env["ANTHROPIC_API_KEY"];
        if (!apiKey) return json({ error: "server not configured" }, 500);

        let raw: unknown;
        try {
          raw = await request.json();
        } catch {
          return json({ error: "invalid json" }, 400);
        }
        const parsed = Body.safeParse(raw);
        if (!parsed.success) return json({ error: "invalid input", issues: parsed.error.issues }, 400);
        const { goal, history, screenshot, screen, elements, instructions } = parsed.data;
        const b64 = screenshot.replace(/\s/g, "");
        const bytes = Math.floor((b64.length * 3) / 4) - (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0);
        if (bytes > MAX_SCREENSHOT_BYTES) return json({ error: "screenshot too large" }, 400);

        const system: Anthropic.TextBlockParam[] = [
          { type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
          ...(instructions !== undefined
            ? [
                {
                  type: "text" as const,
                  text: "User's standing instructions (always obey):\n" + withCurrentPlaybook(instructions),
                  cache_control: { type: "ephemeral" as const },
                },
              ]
            : []),
        ];
        const trading = instructions?.includes(TRADING_MARK) ?? false;
        const stake = stakeFrom(instructions);
        const past = fromHistory(history);
        const pricingNote = trading
          ? past.lastLine
            ? `Edart pricing (from your last readings, stake $${stake.toFixed(2)}): ${past.lastLine.replace(/^📊 /, "")}`
            : "Edart pricing: no readings yet. Read the market and look again in 1 second; do not buy yet."
          : null;
        const messages: Anthropic.MessageParam[] = [
          { role: "user", content: `Goal: ${goal}` },
          ...history,
          {
            role: "user",
            content: [
              { type: "text", text: `Current screen (${screen.width}x${screen.height} px).` },
              ...(pricingNote ? [{ type: "text" as const, text: pricingNote }] : []),
              ...(elements
                ? [
                    {
                      type: "text" as const,
                      text: elements
                        .map((e) => `#${e.id} ${JSON.stringify(e.text)} at (${e.x},${e.y},${e.w}x${e.h})`)
                        .join("\n"),
                    },
                  ]
                : []),
              { type: "image", source: { type: "base64", media_type: "image/jpeg", data: b64 } },
            ],
          },
        ];

        const client = new Anthropic({ apiKey });
        let response: Anthropic.Beta.BetaMessage;
        try {
          response = await client.beta.messages.create({
            model: MODEL,
            max_tokens: 16000,
            // Low effort keeps each step quick, which matters while holding a position.
            output_config: { effort: "low" },
            // If a safety check declines the request, the server retries it on a fallback model.
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            system,
            messages,
            tools: trading ? TRADING_TOOLS : TOOLS,
            // Forced tool choice is not available on this model: auto, one call at most.
            tool_choice: { type: "auto", disable_parallel_tool_use: true },
          });
        } catch (error) {
          let msg = "claude request failed";
          if (error instanceof Anthropic.APIError) {
            msg = `claude error ${error.status ?? ""}: ${error.message}`.replaceAll(apiKey, "[redacted]").slice(0, 200);
          }
          return json({ error: msg }, 502);
        }

        if (response.stop_reason === "refusal") {
          return json({ error: "Claude declined this step" }, 502);
        }
        const call = response.content.find((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
        const text = response.content
          .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
          .map((b) => b.text)
          .join(" ")
          .trim();
        if (!call && text) {
          // An answer to the user rather than an action: show it and carry on.
          return json({ action: { type: "wait", ms: 1000 }, thought: `💬 ${text}` });
        }
        if (!call || !TOOL_NAMES.has(call.name)) {
          return json({ error: "no valid action from model" }, 502);
        }
        const args = (call.input ?? {}) as Record<string, unknown>;
        if (call.name === "tap_element" && !elements?.some((e) => e.id === args["id"])) {
          return json({ error: "model chose unknown element id" }, 502);
        }
        const { reason, market, ...actionArgs } = args;
        let thought = typeof reason === "string" && reason ? reason : text;
        const now = trading ? readingsFrom(market) : null;
        if (now) {
          if (now.held_side !== "none" && !(now.entry_cents > 0) && past.lastHeld?.side === now.held_side) {
            now.entry_cents = past.lastHeld.entry;
          }
          // The balance is on screen only now and then: carry the last one read.
          if (!((now.balance_dollars ?? -1) >= 0) && past.lastBalance !== null) {
            now.balance_dollars = past.lastBalance;
          }
          const q = analyse(now, past.samples, stake);
          const signal = signalFor(now, q, stake);
          const line = quantLine(now, q, past.startBalance);
          thought = signal ? `${signal}\n${thought}\n${line}` : `${thought}\n${line}`;
        }
        return json({ action: { type: call.name, ...actionArgs }, thought });
      },
    },
  },
});
