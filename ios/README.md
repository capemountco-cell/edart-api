# Monemetrics iOS app

SwiftUI app (iOS 17+) showing the Kalshi bot's numbers: today's Money-maker / Research / Total, how today compares with yesterday and the week, running-profit and win-rate line charts (every card folds away with a tap),
the money-maker streak and next bet size, this hour's width, accuracy vs price paid, every trade, and a one-tap Cash out.

- `project.yml`: XcodeGen spec (`xcodegen generate` makes `Monemetrics.xcodeproj`).
- `Monemetrics/`: app sources. `Analytics.swift` holds all the calculations (unit tested in `MonemetricsTests/`).
- `server/monemetrics-app/index.ts`: the Supabase Edge Function the app reads (deployed to project `owmjaetntlnugtaelvkr`).
  It needs the Supabase function secret `EDART_DIAG_TOKEN` (same value as the bot's) to read the bot's activity.
  No private key is in the app; it only carries Supabase's public anon key.
- CI: `.github/workflows/ios.yml` builds on a macOS runner, runs the tests and uploads an unsigned `Monemetrics.ipa`.
