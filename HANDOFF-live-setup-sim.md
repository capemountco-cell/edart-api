# Handoff: make "Live setup at $X" match real money exactly

Paste everything below into a new Claude Code session on capemountco-cell/edart-api.

---

You are continuing work on the owner's Kalshi bot (repo capemountco-cell/edart-api, Lovable-connected: never force-push; follow AGENTS.md).
Read src/lib/rules-log.md (last 20 lines) and the memory notes first.

## Shipping

How to ship (the owner's rules):
- New branch claude/<topic>-<timestamp> from origin/main.
- Run `npx vitest run` (tsc has 3 known errors in src/integrations/supabase).
- Open a draft PR with `gh api`, mark it ready, then squash-merge it yourself.
- Web/bot code:
  - Wait until Lovable `get_project` latest_commit_sha equals the merge sha.
  - Run Lovable `deploy_project` (project 0e1ece17-4ffd-4c41-ab8c-87b2b4b2e022).
  - About 90 s later, check https://edart-api.lovable.app/api/health returns ok:true.
  - NEVER deploy in minutes 44-47 of the hour.
- Edge function monemetrics-app (Supabase project owmjaetntlnugtaelvkr):
  - Its index.ts imports raw.githubusercontent .../<merged sha>/ios/server/monemetrics-app/index.ts.
  - Redeploy it pinned to the new merge sha, with verify_jwt true.
- iOS:
  - A PR touching ios/ runs the "build" check (~10 min) and produces artifact Monemetrics-1.<run>.ipa.
  - Download: `gh api repos/.../actions/runs/<id>/artifacts`, then `.../artifacts/<id>/zip`.
  - Put it in ipa-build/<version>/ (gitignored; never commit it) and send it to the owner.
- A visual change also needs the Design artifact "Paper trading, simplified" updated (https://claude.ai/artifact/EX9triJvwFtgK6rkJ93YjF, board project/LiveSetup.dc.html).

## The owner's rules

- Prices as % chance.
- Times in Las Vegas 12-hour time.
- Never put the balance in pushes.
- Push only for: real losses (with why), safety stops or blocked buys, an app build being ready.
- Never ask for the PIN.
- Discuss pros and cons before trading-rule changes ("Don't just do something talk to me").

## Task (owner said "Yes!" on Dec 19, 2026 4:20 PM PT)

The Paper tab's "Live setup at $X" card (ios/Monemetrics/LiveSim.swift, PaperView.swift) must show exactly what real money would do. Today it differs from the real bot in five ways:

1. **Sizing.** It sizes at 10% of the cash. Real money is a flat $5 a round:
   - src/lib/loose15.ts: PROMO_START 500, PROMO_SHARE 0.
   - HYPE Mid50 and HYPE Late50 are $1 (PROMO_ONE_DOLLAR).
   - Hourly70 is at most $5.
2. **Price range.** It takes any price. Real money buys only at 50-60% (PROMOTED_LIVE_PRICE / promotedSkipsPrice).
3. **Near-line checks.** It skips neither of the checks real money uses. Real money skips:
   - a pick within PROMOTED_MIN_LINE_PCT of the line (tooNearLine);
   - a side that is losing at that moment (behindLine).

   Example: HYPE Late50 Up at 4:10 PM, HYPE 0.017% under the line, lost on paper.
4. **Opposite sides.** It counts opposite sides in one round. Real money can't hold Up and Down on one ticker; it keeps the first buy.
5. **Day limit.** It doesn't count open bets in the 20% day room (dayRoomCents, ROUND_CAP 0.2 per round).

## Plan

- **Server** (ios/server/monemetrics-app/index.ts, paperRules / PaperRuleBet):
  - For each paper bet of a promotable rule, add `live: { take: boolean, why: string | null }` using the same functions as the bot.
  - Port promotedSkipsPrice, tooNearLine and behindLine with spot and target at the pick time. Use tick_log (ticker, seconds_left, spot, up_ask, down_ask) nearest to placedAt.
  - Also check whether the rule was live (not paused) at that time.
- **App** (LiveSim.run):
  - Use only bets with live.take.
  - Bet $5 ($1 for hype_mid50 and hype_late50).
  - Apply the round cap, the open-bet day room, first side per ticker, and the Kalshi fee ceil(7*C*P*(1-P)).
  - List skipped bets with their reason ("skipped: HYPE below the line").
  - Update the footnote.
  - Update testLiveSimAtFifty and add tests.
- Log the change in src/lib/rules-log.md. Update the Design artifact. Send the .ipa.

## Live rule state (Dec 19, 4:35 PM PT)

Every rule, Fav72 included, follows the same live gate. The owner said nothing should stay on by hand.
- Live only while its paper account is more than $1 ahead of its $3 start, with 2+ wins.
- Paused after a paper or live loss; back after the next paper win.

Bet sizes:
- Promoted rules: $5.
- HYPE Mid50 and HYPE Late50: $1.
- Fav72: $0.25, exempt from the 50-60% range.

## Other open items

- **Missed real bets.** Find out why real money did not buy BNB Late50 Up 53% (3:45 PM round) and BNB Fav85 Up 88% (4:00 PM round, before the 50-60% rule) on Dec 19, although both rules were live. Kalshi 429s were frequent from 3:30 PM. The tick drops a coin whose market lookup fails (`open` in src/routes/api/kalshi/tick.ts), so look there first.
- **Review on Dec 20, 4:11 PM PT.** Price-range review of 50-60%; a reminder is scheduled. Discuss it with the owner.
- **Near-line study.** Study whether to widen the near-line minimum, using the HYPE 3:30 PM and DOGE noon losses on Dec 19.

## Update: Dec 19, 5:15 PM PT (read this first)

**Live now (real money):**
- bnb_late50, bnb_fav85, fav72 ($0.25), hype_early55 ($0.25), hype_mid50 ($0.25; put back by hand at 5:10 PM, `forced_at` set).
- HYPE Late50 is $1 (paused).
- Everything else is $5, at 50–60% prices only.
- Sizes are in `promoBet` in src/lib/loose15.ts (`PROMO_QUARTER`, `PROMO_ONE_DOLLAR`).
- Merged in PR 728 and deployed 5:10 PM.

**URGENT open bug: no real 15-minute bet since 3:19 PM.**
- Live rules keep picking rounds on paper at 50–60% (see `monemetrics.paper_live_picks`), and real money never copies them.
- Every bot reply in `net._http_response` (it only keeps about 20 minutes) shows `"promoted":null`, so `looseTest` returned nothing: no skip line and no buy line. That means its `picks` were empty or the round was filtered out silently.
- Suspects:
  1. `loosePick` needs the ask still in the band at the very tick it runs.
  2. `body.paperPicks` timing: `tick_body` only includes picks from the last 16 minutes for rules that aren't paused.
  3. 429 errors dropping coins from `open` in tick.ts.
- Next step: watch a live pick in real time (HYPE Early55 buys at 10–14.5 min left; BNB Late50 at 2–5 min left) and log why `looseTest` returns null.
- Fix it as a bug: the owner wants real bets placed.

**Approved and done this session:**
- Out-of-sample tests published as a Data artifact, "Rule tests: what held up on unseen days": https://claude.ai/artifact/4wQwCbYDY353ELbBVUFazn
- Results:
  - Near-line skip at 0.02%: kept.
  - Plain sliding scale: failed on unseen days, not used.
  - Designs B (today's gate + last 20 paper bets ahead) and E (size by evidence; a loss steps down one size instead of pausing), plus the behind-line skip: tracked on paper from 5 PM via scripts/analysis/gate_shadow.py and kalshi_markets.py.
- The :07 rundown task and the Dec 20 4:11 PM review task carry the steps. **Never grant `public.scratch_hist_picks` to anon:** it holds rule settings.
- The owner wants analyses sent as **Data (dashboard) artifacts** with an easy-to-read UI, plus a short chat summary.
- App PR 727 (not merged yet; the iOS build check is running):
  - Paper list and Live setup bet real money's flat sizes and only at 50–60%.
  - New "Bet" button: any flat amount; 0 = same as real.
  - When the build passes: merge, download the .ipa into ipa-build/<version>/, send it, and push "app build ready".
- Merged earlier: PR 724 ("wins in a row" label), PR 725 and PR 726 (analysis scripts).

**Owner's points this hour:**
- "$1100 and $1200 from $259 is incredible."
  - Be honest: that card bet a third of the balance each time, so streaks compound. The same sizing shows ZEC −$442 and DOGE −$357 today.
  - The real measure is won % against break-even %: HYPE Mid50 73% vs 57.4%, HYPE Early55 70% vs 58.5%.
- The owner wants those HYPE wins to have been real bets. That's the URGENT bug above.
- Discuss rule changes before making them (pros and cons), except for bug fixes.

**5:22 PM findings on the URGENT bug:**
- Fav72 (live, not paused) got a paper pick at 5:20:40 PM: NO at 75%, KXBTC15M round closing 5:30, inside its 520–560 s window.
- Not one bot reply after that mentions "fav72", not even a skip line.
- The timer (`cron job 1`, `monemetrics.tick()`) posts `tick_body()`, which does contain `promoted` and `paperPicks`.
- So the live-rule block in tick.ts (around line 494: `promos` → `looseTest`) is producing nothing.
- Check:
  1. Is `fromRunner` true? `promos` is empty when it isn't.
  2. Does `PROMOTABLE.find` match each id?
  3. Does `looseTest` hit `nowMs >= T.until`, or have empty `picks` because `T.paperSides` misses the ticker?
- Add a temporary diagnostic line to the tick response (for example, `promos.length` and each rule's picks count), deploy outside minutes 44–47, and read `net._http_response`.
