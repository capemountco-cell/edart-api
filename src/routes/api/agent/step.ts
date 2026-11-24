import { createFileRoute } from "@tanstack/react-router";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

const MODEL = "claude-opus-5-5";
const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
const SYSTEM_PROMPT =
  "You control an iPhone. Each turn you see the current screen and, when provided, a numbered list of on-screen text elements with their boxes. Pick exactly one next action by calling exactly one tool; never answer with text alone. Prefer tap_element when the thing you want to tap has visible text (an app label, a button, a tab); only use tap with raw coordinates when there is no matching element. To open an app, use open_app with its exact name instead of looking for its icon. Never type text unless the goal or the user's standing instructions explicitly tell you to enter that text. Follow the user's standing instructions strictly; they override anything else. If an action would break them, call done with success false and explain. Use done when the goal is reached or impossible, explaining why. Always fill reason with what you see on the screen that led to this action.";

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
                  text: "User's standing instructions (always obey):\n" + instructions,
                  cache_control: { type: "ephemeral" as const },
                },
              ]
            : []),
        ];
        const messages: Anthropic.MessageParam[] = [
          { role: "user", content: `Goal: ${goal}` },
          ...history,
          {
            role: "user",
            content: [
              { type: "text", text: `Current screen (${screen.width}x${screen.height} px).` },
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
            output_config: { effort: "medium" },
            // If a safety check declines the request, the server retries it on a fallback model.
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            system,
            messages,
            tools: TOOLS,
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
        if (!call || !TOOL_NAMES.has(call.name)) {
          return json({ error: text ? `no action from model: ${text.slice(0, 160)}` : "no valid action from model" }, 502);
        }
        const args = (call.input ?? {}) as Record<string, unknown>;
        if (call.name === "tap_element" && !elements?.some((e) => e.id === args["id"])) {
          return json({ error: "model chose unknown element id" }, 502);
        }
        const { reason, ...actionArgs } = args;
        const thought = typeof reason === "string" && reason ? reason : text;
        return json({ action: { type: call.name, ...actionArgs }, thought });
      },
    },
  },
});
