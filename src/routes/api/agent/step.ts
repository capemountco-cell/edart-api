import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const MODEL = "gpt-5.5";
const MAX_SCREENSHOT_BYTES = 6 * 1024 * 1024;
const SYSTEM_PROMPT =
  "You control an iPhone. Each turn you see the current screen and, when provided, a numbered list of on-screen text elements with their boxes. Pick exactly one next action with a tool call. Prefer tap_element when the thing you want to tap has visible text (an app label, a button, a tab); only use tap with raw coordinates when there is no matching element. To open an app, use open_app with its exact name instead of looking for its icon. Never type text unless the goal or the user's standing instructions explicitly tell you to enter that text. Follow the user's standing instructions strictly; they override anything else. If an action would break them, call done with success false and explain. Use done when the goal is reached or impossible, explaining why. Always fill reason with what you see on the screen that led to this action.";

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
    "One short sentence, under 25 words, saying what you see and why you chose this action (e.g. 'Up is 41%, Down 59%; no side under 30%, waiting').",
};
const fn = (name: string, properties: Record<string, unknown>, required: string[]) => ({
  type: "function",
  function: {
    name,
    parameters: {
      type: "object",
      properties: { ...properties, reason: REASON },
      required: [...required, "reason"],
      additionalProperties: false,
    },
  },
});
const TOOLS = [
  fn("tap", { x: num, y: num }, ["x", "y"]),
  fn("double_tap", { x: num, y: num }, ["x", "y"]),
  fn("long_press", { x: num, y: num, ms: num }, ["x", "y"]),
  fn("swipe", { from_x: num, from_y: num, to_x: num, to_y: num, ms: num }, ["from_x", "from_y", "to_x", "to_y"]),
  fn("type_text", { text: { type: "string" } }, ["text"]),
  fn("press_home", {}, []),
  fn("wait", { ms: num }, ["ms"]),
  fn("tap_element", { id: num }, ["id"]),
  fn("open_app", { name: { type: "string" } }, ["name"]),
  fn("done", { success: { type: "boolean" }, summary: { type: "string" } }, ["success", "summary"]),
];
const TOOL_NAMES = new Set(TOOLS.map((t) => t.function.name));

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
        const expected = process.env['EDART_APP_TOKEN'];
        const token = request.headers.get("x-edart-token") ?? "";
        if (!expected || !safeEqual(token, expected)) return json({ error: "unauthorized" }, 401);

        const apiKey = process.env['OPENAI_API_KEY'];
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

        const messages = [
          { role: "system", content: SYSTEM_PROMPT },
          ...(instructions !== undefined
            ? [{ role: "system", content: "User's standing instructions (always obey):\n" + instructions }]
            : []),
          { role: "user", content: `Goal: ${goal}` },
          ...history,
          {
            role: "user",
            content: [
              { type: "text", text: `Current screen (${screen.width}x${screen.height} px).` },
              ...(elements
                ? [
                    {
                      type: "text",
                      text: elements
                        .map((e) => `#${e.id} ${JSON.stringify(e.text)} at (${e.x},${e.y},${e.w}x${e.h})`)
                        .join("\n"),
                    },
                  ]
                : []),
              { type: "image_url", image_url: { url: `data:image/jpeg;base64,${b64}` } },
            ],
          },
        ];

        let res: Response;
        try {
          res = await fetch("https://api.openai.com/v1/chat/completions", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({
              model: MODEL,
              messages,
              tools: TOOLS,
              tool_choice: "required",
              parallel_tool_calls: false,
            }),
          });
        } catch {
          return json({ error: "openai request failed" }, 502);
        }
        if (!res.ok) {
          let msg = `openai error ${res.status}`;
          try {
            const e = (await res.json()) as { error?: { message?: string } };
            if (e?.error?.message) msg = e.error.message.replaceAll(apiKey, "[redacted]").slice(0, 200);
          } catch {}
          return json({ error: msg }, 502);
        }

        const data = (await res.json()) as {
          choices?: { message?: { content?: string | null; tool_calls?: { function: { name: string; arguments: string } }[] } }[];
        };
        const msg = data.choices?.[0]?.message;
        const call = msg?.tool_calls?.[0];
        if (!call || !TOOL_NAMES.has(call.function.name)) return json({ error: "no valid action from model" }, 502);
        let args: Record<string, unknown> = {};
        try {
          args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
        } catch {
          return json({ error: "invalid action arguments from model" }, 502);
        }
        if (call.function.name === "tap_element" && !elements?.some((e) => e.id === args["id"])) {
          return json({ error: "model chose unknown element id" }, 502);
        }
        const { reason, ...actionArgs } = args;
        const text = msg?.content?.trim();
        const thought = text || (typeof reason === "string" ? reason : "");
        return json({ action: { type: call.function.name, ...actionArgs }, thought });
      },
    },
  },
});
