# edart-api

Name this project "edart-api". It is a tiny backend-only API for a macOS app called Edart (an AI agent that controls an iPhone by looking at screenshots and sending taps). No marketing site, no UI beyond a one-line status page at "/" that says "Edart API is running".

Build ONE server route (TanStack Start server route, runs on Lovable hosting):

POST /api/agent/step
- Auth: require header `x-edart-token` to exactly match the secret `EDART_APP_TOKEN` (constant-time compare). Missing/wrong -> 401 JSON {"error":"unauthorized"}. Please ask me to add the `EDART_APP_TOKEN` secret. The OpenAI key will be read from the secret `OPENAI_API_KEY` (ask me to add it if missing).
- Request JSON: { "goal": string, "history": [{ "role": "user"|"assistant", "content": string }], "screenshot": string (base64 JPEG, no data: prefix), "screen": { "width": number, "height": number } }. Validate with zod; 400 on bad input; reject screenshots over 6 MB.
- Call the OpenAI Chat Completions API (https://api.openai.com/v1/chat/completions) server-side with model "gpt-4.1" (make the model a single constant), sending the goal, history and the screenshot as an image_url part (data:image/jpeg;base64,...). System prompt: "You control an iPhone. Each turn you see the current screen. Coordinates are in screenshot pixels, origin top-left. Pick exactly one next action with a tool call. Use done when the goal is reached or impossible, explaining why."
- Use tool calling with these tools (exactly one call required, tool_choice "required"):
  - tap { x: number, y: number }
  - double_tap { x: number, y: number }
  - long_press { x: number, y: number, ms?: number }
  - swipe { from_x, from_y, to_x, to_y: number, ms?: number }
  - type_text { text: string }
  - press_home {}
  - wait { ms: number }
  - done { success: boolean, summary: string }
- Response JSON: { "action": { "type": "<tool name>", ...args }, "thought": string (assistant text content if any, else "") }. On OpenAI errors return 502 JSON {"error": "...short message..."} and never echo the key.
- CORS: allow POST and OPTIONS from any origin, allow headers content-type and x-edart-token.
- No database, no auth UI, no analytics. Keep OPENAI_API_KEY server-only; never expose it to browser code.

Also add GET /api/health returning {"ok":true}.

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://edart-api.lovable.app

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/0e1ece17-4ffd-4c41-ab8c-87b2b4b2e022).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
