# Monemetrics iOS app

SwiftUI app (iOS 17+) showing the Kalshi bot's numbers: today's Money-maker / Research / Total, how today compares with yesterday and the week, running-profit and win-rate line charts (every card folds away with a tap),
the money-maker streak and next bet size, this hour's width, accuracy vs price paid, every trade, and a one-tap Cash out.

- `project.yml`: XcodeGen spec (`xcodegen generate` makes `Monemetrics.xcodeproj`).
- `Monemetrics/`: app sources. `Analytics.swift` holds all the calculations (unit tested in `MonemetricsTests/`).
- `server/monemetrics-app/index.ts`: the Supabase Edge Function the app reads (deployed to project `owmjaetntlnugtaelvkr`).
  It needs the Supabase function secret `EDART_DIAG_TOKEN` (same value as the bot's) to read the bot's activity.
  No private key is in the app; it only carries Supabase's public anon key.
- CI: `.github/workflows/ios.yml` builds on a macOS runner, runs the tests and uploads an unsigned `Monemetrics.ipa`.

## The :45 push (Dec 9)

At :46 the server pushes what went in at :45 and whether the hour's type changed since the :30 alert: "Good change: Other
jumpy → Band" when the new type wins more often (31-day replay), "Bad change: Calm → Near-calm" when less, "Calm held at :45"
when it didn't change. Once it works, the phone drops its own :44 "locked" alert.

One-time setup:
1. Apple Developer › Certificates, IDs & Profiles › Keys › + : name it "Monemetrics push", tick Apple Push Notifications
   service (APNs), Continue, Register, Download the .p8 file (only downloadable once). Note the Key ID and your Team ID
   (top right of the developer site).
2. Supabase › Edge Functions › Secrets: add APNS_KEY_P8 (paste the whole .p8 file text), APNS_KEY_ID, APNS_TEAM_ID.
   (The timed jobs and the database side are already set up.)
3. In Xcode, the Monemetrics target › Signing & Capabilities shows Push Notifications (from Monemetrics.entitlements). Run
   the app once on the phone with the one-tap PIN saved: it registers for push.

## Talk to Emma (Dec 20, 2026)

The Now screen's "Talk to Emma" button (it replaced "Lower to $…") opens a voice call with Emma, an ElevenLabs
Conversational AI agent ("Emma (Monemetrics)", `EmmaConfig.agentID`) that runs on Claude through ElevenLabs. The app
streams the microphone over ElevenLabs' WebSocket (`EmmaCall.swift`, no SDK) and sends Emma the numbers it shows
(`EmmaContext.swift`): today's live rules, the last real bets and the paper accounts. The real balance is never sent.
Emma can't change bets or rules.

- "Emma Morpheus" (or the Morpheus button): she says "Powering down, Mr Sheriff.", then her voice is muted; she keeps
  listening and her replies show as text, and you can type to her.
- "Emma, resume" (or Resume voice): her voice comes back.

The agent is public (no key in the app), so anyone with its id could start a call on the ElevenLabs account; calls
stop after 10 minutes.
