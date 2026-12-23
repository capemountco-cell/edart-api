import Charts
import SwiftUI

/// Home (Dec 9 PM PT redesign, the owner's "Monemetrics app redesign" canvas): true black, one money green, big numbers,
/// sections split by thin bands instead of boxes. Balance and today on top, then this hour (or the bet in play with how
/// its type moved), the five hour types, when each type happens, and today's bets with the reason for each size.
struct NowView: View {
    @Environment(AppModel.self) private var model
    @Binding var tab: AppTab
    @State private var showWorking = false
    @State private var showStatus = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if model.feed == nil {
                    Group {
                        if let err = model.lastError {
                            Text(friendly(err)).font(.subheadline).foregroundStyle(Theme.muted)
                        } else {
                            ProgressView().tint(Theme.upText)
                        }
                    }
                    .frame(maxWidth: .infinity, minHeight: 260)
                } else {
                    if let w = model.botWarning {
                        BotQuietBar(text: w).padding(.horizontal, 16).padding(.top, 12)
                    }
                    // Dec 16 (the owner: "Remove this message please"): no "phone hasn't reached the server" bar; Claude says so
                    // in chat if the feed is truly down for hours.
                    hero
                    SectionBand()
                    if let p = snap.placed {
                        InPlaySection(snap: snap, placed: p, steps: journey(p))
                    } else {
                        ThisHourSection(snap: snap, kind: model.hourKindNow) { await model.refresh() }
                    }
                    SectionBand()
                    // Dec 16 6:09 PM PT (the owner: "Show this after 'this hour'"): the next bet's risk right under the hour.
                    NextRiskSection()
                    SectionBand()
                    // Dec 15 (the owner: "Below this hour add today's bets"): the day's bets right under the hour card.
                    TodayBetsSection(rows: betRows, summary: daySummary, tab: $tab)
                    SectionBand()
                    // Dec 18 (the owner: "We have some real potential money makers now"): the three live rules, today.
                    MoneyMakersSection(tab: $tab)
                    SectionBand()
                    // Dec 18 (the owner: "modify hour types now that we have new names"): the warning signs size the bet now,
                    // so bets are graded Clean / Caution / Skip; the hour types stay on the Hours tab.
                    BetGradesSection(tab: $tab)
                    SectionBand()
                    WhenStrip()
                }
            }
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .background(Theme.ground)
        // Dec 14 (the owner): "Updating" (red) and "Live" (yellow) only show for a few seconds around each refresh.
        .task(id: statusKey) {
            showStatus = true
            guard !model.isLoading, model.lastError == nil else { return }
            try? await Task.sleep(for: .seconds(3))
            if !Task.isCancelled { withAnimation(.easeOut(duration: 0.4)) { showStatus = false } }
        }
        .refreshable { await model.refresh() }
        .sheet(isPresented: $showWorking) { WorkingSheet() }
    }

    private var snap: BetSnapshot { BetSnapshot.make(feed: model.feed, now: model.now) }

    // MARK: Header

    private var statusKey: String {
        "\(model.isLoading)|\(model.lastError ?? "")|\(model.feed?.generatedAt.timeIntervalSince1970 ?? 0)"
    }

    /// Centered above the balance (Dec 14, the owner: no "Monemetrics" label, so the balance starts at the top).
    @ViewBuilder private var status: some View {
        if model.lastError != nil && !model.isLoading {
            Button { Task { await model.refresh() } } label: {
                Label("Updated \(model.feed.map { Format.time($0.generatedAt) } ?? "—") · retry", systemImage: "arrow.clockwise")
                    .font(.footnote.weight(.semibold))
                    .frame(minHeight: 44)
                    .foregroundStyle(Theme.nowRing)
            }
            .buttonStyle(.plain)
            .accessibilityHint(friendly(model.lastError ?? ""))
        } else {
            let tint = model.isLoading ? Theme.loss : Theme.nowRing
            HStack(spacing: 6) {
                Circle().fill(tint).frame(width: 8, height: 8)
                Text(model.isLoading ? "Updating" : "Live · \(model.feed.map { Format.time($0.generatedAt) } ?? "")")
            }
            .font(.footnote.weight(.semibold)).foregroundStyle(tint)
            .opacity(showStatus ? 1 : 0)
            .accessibilityElement(children: .combine)
            .accessibilityHidden(!showStatus)
            .allowsHitTesting(false)
        }
    }

    private func friendly(_ err: String) -> String {
        err.localizedCaseInsensitiveContains("format") ? "Couldn't read the latest update. Pull down to try again." : err
    }

    // MARK: Balance, today and the line

    private var hero: some View {
        let t = model.today
        let balance = model.feed?.balanceCents ?? 0
        // Dec 18 (the owner: "None of this is accurate it's not accounting for all of the coins"): today's change, won, lost
        // and the streak count every live bet (money-maker, Hourly70 and every 15-minute rule on every coin).
        let todayCents = t.totalCents
        let start = balance - todayCents
        let pct = start > 0 ? todayCents / start * 100 : 0
        let bets = t.allBets
        let lost = bets - t.allWins
        let streak = model.streakAll
        let best = model.bestStreakToday
        return VStack(alignment: .leading, spacing: 0) {
            // Dec 14 (the owner: "Center this at the top"): the status sits centered in its own short row above the
            // balance, outside the button so "retry" keeps its own tap.
            status.frame(maxWidth: .infinity).frame(height: 28)
            Button { showWorking = true } label: {
                // Dec 15 (the owner, /design: "center this but improve it visually too"; Dec 15 later: "Remove the text balance"): the
                // balance, today's change as one coloured pill, then three centered stats split by thin lines.
                VStack(alignment: .center, spacing: 12) {
                    Text(Format.money(balance, signed: false))
                        .font(.system(size: 52, weight: .bold)).monospacedDigit().tracking(-1.5)
                        .foregroundStyle(Theme.text)
                        .lineLimit(1).minimumScaleFactor(0.6)
                        .contentTransition(.numericText())
                    HStack(spacing: 6) {
                        Image(systemName: todayCents >= 0 ? "arrowtriangle.up.fill" : "arrowtriangle.down.fill")
                            .font(.system(size: 10, weight: .bold))
                        Text("\(Format.money(todayCents)) · \(pct >= 0 ? "+" : "−")\(String(format: "%.2f", abs(pct)))% today")
                            .monospacedDigit()
                    }
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(todayCents >= 0 ? Theme.upText : Theme.downText)
                    .padding(.horizontal, 14).padding(.vertical, 7)
                    .background(todayCents >= 0 ? Theme.upFill : Theme.downText.opacity(0.15), in: Capsule())
                    HStack(spacing: 0) {
                        stat(bets == 0 ? "—" : "\(t.allWins) / \(bets)", "won today", Theme.text)
                        Rectangle().fill(Theme.hairline).frame(width: 1, height: 36)
                        stat("\(lost)", "lost today", lost > 0 ? Theme.downText : Theme.text)
                        Rectangle().fill(Theme.hairline).frame(width: 1, height: 36)
                        stat("\(streak)", best > streak ? "wins in a row · best \(best)" : "wins in a row", streak > 0 ? Theme.upText : Theme.text)
                    }
                    .padding(.top, 14)
                    .overlay(alignment: .top) { Rectangle().fill(Theme.hairline).frame(height: 1) }
                    .padding(.top, 6)
                }
                .padding(.horizontal, 20)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity, alignment: .center)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint("Opens Is it working?")
            // Dec 16 (the owner, /design: "more balanced ... the graph"): the chart sits inside the same 20-point margins as
            // every other element instead of running edge to edge, and shorter, so This hour and its button fit above the fold.
            // Dec 23 (the owner, /design): the 7-day balance line is replaced by the last 24 hours as bars, one per hour.
            HourlyBars(hours: model.hourBars).padding(.horizontal, 20).padding(.top, 18).padding(.bottom, 4)
        }
        // Dec 15 (the owner: "remove the 1d 1 week icons & the default graph should display 1 week performance").
    }

    private func stat(_ value: String, _ label: String, _ color: Color) -> some View {
        VStack(spacing: 4) {
            Text(value).font(.title3.weight(.bold)).monospacedDigit().foregroundStyle(color)
            Text(label).font(.caption).foregroundStyle(Theme.muted)
        }
        .frame(maxWidth: .infinity)
    }

    /// The balance over the last 7 days, from the bot's own results: one point per day, then now.
    private var balanceChart: some View {
        let balance = model.feed?.balanceCents ?? 0
        let week = model.runningWeek
        let pts: [Analytics.Point] = week.isEmpty ? [] : week + [Analytics.Point(date: model.now, cents: week.last!.cents)]
        let end = pts.last?.cents ?? 0
        let values = pts.map { Analytics.Point(date: $0.date, cents: balance - end + $0.cents) }
        let first = values.first?.cents ?? balance
        let color = balance >= first ? Theme.upText : Theme.downText
        let lo = (values.map(\.cents).min() ?? balance) / 100
        let hi = (values.map(\.cents).max() ?? balance) / 100
        let pad = max((hi - lo) * 0.15, 1)
        return Chart {
            RuleMark(y: .value("Start", first / 100))
                .foregroundStyle(Theme.hairline)
                .lineStyle(StrokeStyle(lineWidth: 1, dash: [2, 4]))
            ForEach(values) { p in
                LineMark(x: .value("Time", p.date), y: .value("Balance", p.cents / 100))
                    .foregroundStyle(color)
                    .lineStyle(StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
                    .interpolationMethod(.monotone)
            }
            if let last = values.last {
                PointMark(x: .value("Time", last.date), y: .value("Balance", last.cents / 100))
                    .foregroundStyle(color).symbolSize(60)
            }
        }
        .chartYScale(domain: (lo - pad)...(hi + pad))
        .chartXAxis(.hidden)
        .chartYAxis(.hidden)
        .frame(height: 84)
        .accessibilityLabel("Balance this week")
        .accessibilityValue("From \(Format.money(first, signed: false)) to \(Format.money(balance, signed: false))")
    }

    // MARK: How this hour's type moved (:30 forecast, :45 bet, live)

    private func journey(_ p: InPlay) -> [JourneyStep] {
        guard let f = model.feed else { return [] }
        let c = f.hourChanges?.first { abs($0.closeTime.timeIntervalSince(p.closeTime)) < 60 }
        let buy = p.closeTime.addingTimeInterval(-15 * 60)
        var out: [JourneyStep] = []
        if let w = c?.forecastWidthPct {
            out.append(JourneyStep(when: "\(Format.time(p.closeTime.addingTimeInterval(-30 * 60))) · forecast", kind: Analytics.hourKind(widthPct: w, rules: f.rules),
                                   note: "\(Format.width(w)) wide", tag: "Forecast", style: .plain))
        }
        let bw = c?.betWidthPct
        var bk = Analytics.hourKind(widthPct: bw, rules: f.rules)
        if c?.near == true, bk == .band { bk = .nearCalm }
        let price = p.priceCents.map { " at \(Int($0))%" } ?? ""
        // Dec 13 (the owner: "It says wild", for a Sweet spot bet): the bot's :45 reading reaches the app up to a minute after
        // the buy; until then there is no width, which used to read as Wild. Name no type until the reading is in.
        out.append(JourneyStep(when: "\(Format.time(buy)) · bet placed", kind: bk,
                               note: (bw.map { "\(Format.pct2($0)) wide · " } ?? "") + Format.stake(p.costCents.rounded()) + price,
                               tag: "Decides the bet", style: .decides, title: bw == nil ? "Reading the hour type…" : nil))
        // Dec 9 5 PM PT (the owner): after the buy, show the chance this bet wins (the market's price for our side now),
        // up or down from what we paid, instead of an hour type (every hour narrows near the end, so the type means nothing).
        if let now = p.winNowPct {
            let paid = p.priceCents
            let diff = paid.map { now - $0 } ?? 0
            let arrow = diff > 0 ? "arrow.up" : diff < 0 ? "arrow.down" : "arrow.right"
            let move = paid.map { diff == 0 ? "same as the \(Int($0))% we paid" : "\(diff > 0 ? "up" : "down") \(Int(abs(diff))) from the \(Int($0))% we paid" } ?? "the market's price for our side"
            out.append(JourneyStep(when: "\(Format.time(model.now)) · live", kind: bk, note: "Chance to win, \(move).", tag: "After the buy", style: .after,
                                   title: "\(Int(now))% to win", icon: arrow,
                                   tint: diff > 0 ? Theme.upText : diff < 0 ? Theme.downText : Theme.muted))
        }
        return out
    }

    // MARK: Today's bets

    /// Dec 9 8 PM PT (the owner: "this is confusing, I don't get what it's even telling me"): one row per hour whose :45
    /// buy has passed: the type at the buy, the bet, the result and the reason for the size. The :30 type shows only as a
    /// small note when it differed. A trade is matched by its buy time (within 20 minutes before the close), so a bet of
    /// the same size in another hour never shows twice, and a past hour with no trade reads "No bet", never "Waiting".
    private var betRows: [TodayBetRow] {
        guard let f = model.feed else { return [] }
        let start = Analytics.startOfDay(model.now)
        let trades = f.trades.filter { $0.ticker.hasPrefix(f.rules.series + "-") }
        // Dec 10 (audit): a trade whose hour the server didn't log (no :45 verdict, no :30 forecast) still gets a row, so no
        // bet is ever missing from the list.
        // Dec 16 (the owner: "No bets yet their was a bet..."): the 11:45 PM bet closes at 12:00 AM, the day's start, and the
        // count above includes it, so the list does too (>= start).
        var changes = (f.hourChanges ?? []).filter { $0.closeTime >= start && $0.closeTime.addingTimeInterval(-15 * 60) <= model.now }
        for t in trades where t.closedAt > start {
            let close = Self.closeOf(t.openedAt)
            if close >= start, !changes.contains(where: { abs($0.closeTime.timeIntervalSince(close)) < 60 }) {
                changes.append(HourChange(closeTime: close, forecastWidthPct: nil, betWidthPct: t.widthPct, near: nil, decided: true, why: nil))
            }
        }
        changes.sort { $0.closeTime > $1.closeTime }
        return changes.map { c -> TodayBetRow in
            let buy = c.closeTime.addingTimeInterval(-15 * 60)
            let at30 = c.forecastWidthPct.map { Analytics.hourKind(widthPct: $0, rules: f.rules) }
            var kind: Analytics.HourKind? = c.betWidthPct.map { Analytics.hourKind(widthPct: $0, rules: f.rules) }
            if c.near == true, kind == .band { kind = .nearCalm }
            // Every fill of the hour, summed: a retry can fill in parts, and each part is its own trade.
            let hour = trades.filter { $0.openedAt >= c.closeTime.addingTimeInterval(-20 * 60) && $0.openedAt < c.closeTime }
            let t = hour.first.map { first -> Trade in
                var all = first
                all.costCents = hour.reduce(0) { $0 + $1.costCents }
                all.profitCents = hour.reduce(0) { $0 + $1.profitCents }
                return all
            }
            if kind == nil, let t { kind = Analytics.hourKind(widthPct: t.widthPct, rules: f.rules) }
            let was = at30.flatMap { a in kind.flatMap { $0 == a ? nil : "was \(a.name) at :30" } }
            let usual = { (cents: Double) -> String in
                if let w = c.why, !w.hasPrefix("Fixed") { return w }
                return kind.map { "\($0.name) hours bet \(Format.stake(((cents / 100).rounded()) * 100))" } ?? ""
            }
            var row = TodayBetRow(time: Format.time(buy), kind: kind, was: was, amount: nil, result: "", resultColor: Theme.muted, why: "")
            if let t {
                row.amount = Format.stake(t.costCents.rounded())
                row.result = Format.money(t.profitCents)
                row.resultColor = Theme.moneyText(t.profitCents)
                row.why = usual(t.costCents)
            } else if let p = f.inPlay, abs(p.closeTime.timeIntervalSince(c.closeTime)) < 60 {
                row.amount = Format.stake(p.costCents.rounded())
                row.result = "In play"
                row.why = usual(p.costCents)
            } else if c.decided == true, model.now < c.closeTime.addingTimeInterval(30 * 60) {
                // Dec 10 2:45 PM PT: a settling Wild bet read "No bet". A bet was placed: show its size, else "Placed".
                row.amount = c.betCents.map { Format.stake($0.rounded()) } ?? "Placed"
                // Dec 10 7 AM PT: the 6:45 bet ($50, won) read "no trade went through" just after 7:00. Kalshi lists a bet
                // as a finished trade only once it settles, a few minutes after the close; until then it is neither in play
                // nor a trade. Say so instead of calling it missed.
                row.result = model.now < c.closeTime ? "In play" : "Settling"
                row.why = model.now < c.closeTime ? "Bet placed. Result at \(Format.time(c.closeTime))" : "Bet placed. Kalshi is settling it; the result shows in a few minutes"
            } else {
                // Dec 11 PM PT (the owner: "Why did we miss two bets?"): the bot's own reason when the server has it.
                row.why = c.skip ?? (c.decided == true ? "The bot picked a bet, but no trade went through" : "The bot didn't log a bet this hour")
            }
            return row
        }
    }

    /// The top of the hour a :45 buy bets on (a buy at 6:45:46 closes at 7:00).
    static func closeOf(_ opened: Date) -> Date {
        let c = Analytics.calendar.dateComponents([.year, .month, .day, .hour], from: opened)
        return (Analytics.calendar.date(from: c) ?? opened).addingTimeInterval(3600)
    }

    private var daySummary: String? {
        guard let f = model.feed else { return nil }
        let start = Analytics.calendar.startOfDay(for: model.now)
        let today = f.trades.filter { $0.ticker.hasPrefix(f.rules.series + "-") && $0.closedAt >= start }
        guard !today.isEmpty else { return nil }
        let won = today.filter(\.won).count
        let profit = today.reduce(0) { $0 + $1.profitCents }
        return "\(today.count) bet\(today.count == 1 ? "" : "s") · \(won) won · \(Format.money(profit)) after fees"
    }
}

// MARK: - Pieces

extension Analytics.HourKind {
    /// The name shown everywhere in the redesign (no-bet hours read as Other jumpy).
    var name: String {
        switch self {
        case .calm: return "Still"
        case .calmBest: return "Sweet spot"
        case .nearCalm: return "Mild"
        case .band: return "Choppy"
        case .other, .none: return "Wild"
        }
    }

    /// The width range in words.
    func range(_ r: Rules?) -> String {
        let calmMax = r?.calmMaxWidthPct ?? 0.55
        switch self {
        case .calm:
            if let c = r?.calmRaise { return "under \(Format.pct2(c.minWidthPct))" }
            return "under \(Format.pct2(calmMax))"
        case .calmBest:
            guard let c = r?.calmRaise else { return "" }
            return "\(Format.pct2(c.minWidthPct))–\(Format.pct2(c.maxWidthPct))"
        case .nearCalm:
            guard let n = r?.nearCalm else { return "" }
            return "\(Format.pct2(n.minWidthPct))–\(Format.pct2(n.maxWidthPct))"
        case .band:
            guard let b = r?.jumpyBand else { return "" }
            return "\(Format.pct2(b.minWidthPct))–\(Format.pct2(b.maxWidthPct))"
        case .other: return "\(Format.pct2(r?.jumpyBand?.maxWidthPct ?? 1.2)) and up"
        case .none: return ""
        }
    }
}

/// The thick dark band between sections.
struct SectionBand: View {
    // Dec 15 (the owner: "center with divider so remove the weird divider currently being used"): no line between
    // sections any more; each section's centered title carries its own lines.
    var body: some View { Color.clear.frame(height: 8).accessibilityHidden(true) }
}

/// Dec 15 (the owner, /design: the header should look like "── RESULTS ──"): a centered small-caps title with a thin
/// line on each side.
struct SectionTitle: View {
    var text: String
    var body: some View {
        HStack(spacing: 14) {
            line
            Text(text.uppercased())
                .font(.footnote.weight(.semibold)).tracking(2)
                .foregroundStyle(Theme.muted).lineLimit(1).minimumScaleFactor(0.8)
                .fixedSize(horizontal: true, vertical: false)
                .accessibilityAddTraits(.isHeader)
            line
        }
        .frame(maxWidth: .infinity)
    }
    private var line: some View { Rectangle().fill(Theme.hairline).frame(height: 1).accessibilityHidden(true) }
}

struct KindDot: View {
    var kind: Analytics.HourKind
    var size: CGFloat = 12
    var body: some View {
        Circle().fill(Theme.kindColor(kind)).frame(width: size, height: size).accessibilityHidden(true)
    }
}

/// This hour before the :45 buy: countdown to the tap deadline, forecast bet, the type right now and Raise.
struct ThisHourSection: View {
    var snap: BetSnapshot
    var kind: Analytics.HourKind?
    var refresh: () async -> Void
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            // Dec 14 (the owner: "each title should be centered"): the title is centered, the bet time sits under it.
            VStack(spacing: 4) {
                SectionTitle(text: "This hour · \(Format.hourLabel(snap.betTime))")
                Text("Bet at \(Format.time(snap.betTime))").font(.subheadline).foregroundStyle(Theme.muted)
            }
            .frame(maxWidth: .infinity)
            .padding(.bottom, 4)
            // Dec 16 (the owner, /design: "perfectly aligned"): the two figures share one label row and one baseline, at
            // the same size, so neither column floats above the other.
            Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 2) {
                GridRow {
                    Text("Taps close in")
                    Text("Forecast bet").gridColumnAlignment(.trailing)
                }
                .font(.footnote).foregroundStyle(Theme.muted)
                GridRow(alignment: .lastTextBaseline) {
                    Text(timerInterval: model.now...max(snap.deadline, model.now), countsDown: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    // Dec 14 (the owner: "Yes show a dash"): with no type yet the amount was only a placeholder, so show a dash.
                    Text(kind == nil ? "—" : snap.betText)
                        .accessibilityLabel(kind == nil ? "not set yet" : snap.betText)
                }
                .font(.system(size: 40, weight: .bold)).monospacedDigit().tracking(-1)
                .foregroundStyle(Theme.text).lineLimit(1).minimumScaleFactor(0.6)
            }
            .accessibilityElement(children: .combine)
            if let k = kind {
                VStack(spacing: 0) {
                HStack(spacing: 10) {
                    KindDot(kind: k)
                    Text("\(k.name) right now").font(.body.weight(.semibold)).foregroundStyle(Theme.text)
                    Spacer()
                    if let w = snap.widthPct { Text("\(Format.width(w)) wide").font(.subheadline).foregroundStyle(Theme.muted) }
                }
                .padding(.horizontal, 14).frame(minHeight: 48)
                .accessibilityElement(children: .combine)
                // Dec 16 (the owner, /design): the hour's type and its warning signs are one card, split by a hairline.
                if let t = snap.signsText, let n = snap.signs?.count {
                    Rectangle().fill(Theme.hairline).frame(height: 1).padding(.leading, 14)
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Image(systemName: n == 0 ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                            .foregroundStyle(n == 0 ? Theme.upText : n == 1 ? Color.orange : Color.red).accessibilityHidden(true)
                        Text(t).font(.subheadline).foregroundStyle(Theme.text).fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 12)
                    .accessibilityElement(children: .combine)
                }
                }
                .background(Theme.raised, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            } else {
                // Dec 14 (the owner: "First time I don't see anything selected"): right after a buy window Kalshi has not
                // listed the next hour's prices yet, so there is no type. Say so instead of showing nothing.
                HStack(spacing: 10) {
                    Circle().stroke(Theme.muted, lineWidth: 2).frame(width: 12, height: 12).accessibilityHidden(true)
                    Text(snap.noMarket == true ? "No market yet" : "Type not set yet").font(.body.weight(.semibold)).foregroundStyle(Theme.text)
                    Spacer()
                    // Dec 17: Kalshi lists no Bitcoin hour on Thursday nights (about midnight to 2 AM PT); say so.
                    Text(snap.noMarket == true ? "Kalshi hasn't listed this hour" : "Waiting for prices").font(.subheadline).foregroundStyle(Theme.muted)
                }
                .padding(.horizontal, 14).frame(minHeight: 48)
                .background(Theme.raised, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .accessibilityElement(children: .combine)
            }
            // Dec 16 (the owner: "$1? Bet?"): the $1 after a loss is gone (the strong/weak split replaced it), so its line is too.
            OneTapRow(snap: snap, refresh: refresh)
        }
        .padding(.horizontal, 20).padding(.vertical, 22)
    }
}

/// The bet bought at :45, waiting for the top-of-hour result, and how this hour's type moved.
struct InPlaySection: View {
    var snap: BetSnapshot
    var placed: InPlay
    var steps: [JourneyStep]
    @Environment(AppModel.self) private var model

    var body: some View {
        let buy = placed.closeTime.addingTimeInterval(-15 * 60)
        let winCents = placed.contracts * 100 - placed.costCents
        let total = placed.closeTime.timeIntervalSince(buy)
        let done = min(max(model.now.timeIntervalSince(buy) / max(total, 1), 0), 1)
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 18) {
                HStack(spacing: 8) {
                    Circle().fill(Theme.upText).frame(width: 10, height: 10)
                    Text("IN PLAY · \(Format.hourLabel(buy)) HOUR").font(.subheadline.weight(.bold)).tracking(0.4).foregroundStyle(Theme.upText)
                    if snap.isOneTap {
                        Tag(text: "RAISED BY TAP", fg: Theme.tapBlue, bg: Theme.infoFill)
                    } else if placed.raiseBy == "auto" {
                        Tag(text: "AUTO RAISE", fg: Theme.upText, bg: Theme.greenFill)
                    }
                }
                .accessibilityAddTraits(.isHeader)
                VStack(alignment: .leading, spacing: 4) {
                    Text(Format.money(placed.costCents, signed: false))
                        .font(.system(size: 56, weight: .bold)).monospacedDigit().tracking(-1.5).foregroundStyle(Theme.text)
                        .minimumScaleFactor(0.6).lineLimit(1)
                    Text("BTC \(placed.side == "above" || placed.side == "yes" ? "above" : "below") \(placed.strike.map { "$" + Int($0).formatted() } ?? "—") at \(Format.time(placed.closeTime))")
                        .font(.body).foregroundStyle(Theme.light)
                }
                .accessibilityElement(children: .combine)
                HStack(spacing: 1) {
                    tile("Result in") {
                        Text(timerInterval: model.now...max(placed.closeTime, model.now), countsDown: true).foregroundStyle(Theme.upText)
                    }
                    tile("Paid") { Text(placed.priceCents.map { "\(Int($0))%" } ?? "—").foregroundStyle(Theme.text) }
                    tile("If it wins") { Text(Format.money(winCents)).foregroundStyle(Theme.upText) }
                }
                .background(Theme.hairline)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                VStack(spacing: 6) {
                    HStack {
                        Text("Bought \(Format.time(buy))")
                        Spacer()
                        Text("Settles \(Format.time(placed.closeTime))")
                    }
                    .font(.footnote).foregroundStyle(Theme.muted)
                    ProgressView(value: done).tint(Theme.upText)
                        .accessibilityLabel("Time until the result")
                }
            }
            .padding(.horizontal, 20).padding(.vertical, 22)
            if !steps.isEmpty {
                SectionBand()
                JourneySection(steps: steps)
            }
        }
    }

    private func tile<V: View>(_ label: String, @ViewBuilder value: () -> V) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.caption).foregroundStyle(Theme.muted)
            value().font(.title3.weight(.bold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.band)
        .accessibilityElement(children: .combine)
    }
}

struct JourneyStep: Identifiable {
    enum Style { case plain, decides, after }
    var when: String
    var kind: Analytics.HourKind
    var note: String
    var tag: String
    var style: Style
    /// A title in place of the hour type's name (the live win chance), with an arrow and its colour.
    var title: String? = nil
    var icon: String? = nil
    var tint: Color? = nil
    var id: String { when }
}

/// "How this hour's type moved": :30 forecast, the :45 reading that decides the bet (locked), and the live reading.
struct JourneySection: View {
    var steps: [JourneyStep]

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(spacing: 4) {
                SectionTitle(text: "How this hour's type moved")
                Text("The bet follows the :45 reading. It's locked.").font(.subheadline).foregroundStyle(Theme.muted)
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(steps.enumerated()), id: \.element.id) { i, s in
                    HStack(alignment: .top, spacing: 14) {
                        VStack(spacing: 4) {
                            Circle().fill(s.tint ?? Theme.kindColor(s.kind)).frame(width: 14, height: 14)
                                .overlay(Circle().stroke(s.style == .decides ? Theme.kindColor(s.kind) : .clear, lineWidth: 2).padding(-5))
                                .padding(.top, 2)
                            Rectangle().fill(i < steps.count - 1 ? Theme.hairline : .clear).frame(width: 2)
                        }
                        .frame(width: 16)
                        .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 3) {
                            HStack {
                                Text(s.when).font(.footnote.weight(.bold)).foregroundStyle(Theme.muted)
                                Spacer()
                                Tag(text: s.tag, fg: s.style == .decides ? Theme.upText : (s.style == .after ? Theme.muted : Theme.light),
                                    bg: s.style == .decides ? Theme.greenFill : Theme.hairline)
                            }
                            HStack(spacing: 6) {
                                if let i = s.icon { Image(systemName: i).font(.headline.weight(.bold)).foregroundStyle(s.tint ?? Theme.text) }
                                Text(s.title ?? s.kind.name).font(.headline).foregroundStyle(s.tint ?? Theme.text)
                            }
                            Text(s.note).font(.footnote).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(.bottom, 18)
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
        .padding(.horizontal, 20).padding(.vertical, 22)
    }
}

/// The five hour types, today only (Dec 11 PM PT, the owner: "Shouldn't say since Dec 9 it's always 24 hour day, today's
/// data & don't say today it's just understood it's today. Also simplify this ... Needs %"). Each row: name, bet size,
/// today's win % with wins of bets, and today's profit. The next bet's type is first and the only one outlined.
struct HourTypesSection: View {
    @Binding var tab: AppTab
    @Environment(AppModel.self) private var model

    var body: some View {
        let rules = model.feed?.rules
        let today = model.kindsToday
        let next = model.hourKindNow.map { $0 == .none ? Analytics.HourKind.other : $0 }
        let kinds = Self.order(Analytics.listedKinds(rules), today: today, next: next)
        VStack(alignment: .leading, spacing: 6) {
            SectionTitle(text: "Hour types").padding(.bottom, 8)
            ForEach(kinds, id: \.self) { k in
                row(k, day: today.first { $0.kind == k }, rules: rules, next: k == next)
            }
        }
        .padding(.horizontal, 20).padding(.top, 22).padding(.bottom, 16)
    }

    /// The next bet's type first, then the best win % today (more bets first on a tie), types with no bets today last.
    static func order(_ kinds: [Analytics.HourKind], today: [Analytics.KindDay], next: Analytics.HourKind?) -> [Analytics.HourKind] {
        func day(_ k: Analytics.HourKind) -> Analytics.KindDay? { today.first { $0.kind == k && $0.bets > 0 } }
        return kinds.enumerated().sorted { x, y in
            if (x.element == next) != (y.element == next) { return x.element == next }
            let a = day(x.element), b = day(y.element)
            if (a != nil) != (b != nil) { return a != nil }
            if let a, let b {
                let pa = Double(a.wins) / Double(a.bets), pb = Double(b.wins) / Double(b.bets)
                if pa != pb { return pa > pb }
                if a.bets != b.bets { return a.bets > b.bets }
            }
            return x.offset < y.offset
        }.map(\.element)
    }

    private func row(_ k: Analytics.HourKind, day d: Analytics.KindDay?, rules: Rules?, next: Bool) -> some View {
        let bets = d?.bets ?? 0
        let wins = d?.wins ?? 0
        let pct = bets > 0 ? Int((Double(wins) / Double(bets) * 100).rounded()) : 0
        let profit = d?.profitCents ?? 0
        return Button { tab = .bets } label: {
            HStack(alignment: .center, spacing: 12) {
                KindDot(kind: k)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 8) {
                        Text(k.name).font(.headline).foregroundStyle(Theme.text)
                        if next {
                            Text("NEXT BET").font(.caption2.weight(.heavy)).tracking(0.6).foregroundStyle(.black)
                                .padding(.horizontal, 7).padding(.vertical, 3)
                                .background(Theme.nowRing, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        }
                    }
                    if bets == 0 {
                        Text("No bets yet").font(.footnote).foregroundStyle(Theme.muted)
                    } else {
                        (Text("\(pct)%").fontWeight(.bold).foregroundColor(Theme.text)
                         + Text(" won · \(wins) of \(bets)").foregroundColor(Theme.muted))
                            .font(.footnote).monospacedDigit()
                    }
                }
                Spacer(minLength: 8)
                VStack(alignment: .trailing, spacing: 3) {
                    Text(rules.flatMap { Analytics.betCents(for: k, rules: $0, balanceCents: model.feed?.balanceCents) }.map(Format.stake) ?? "—")
                        .font(.headline).monospacedDigit().foregroundStyle(Theme.text)
                    Text(bets == 0 ? "–" : Format.money(profit)).font(.footnote.weight(.semibold)).monospacedDigit()
                        .foregroundStyle(bets == 0 ? Theme.muted : Theme.moneyText(profit))
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 14)
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(next ? Theme.nowRing : .clear, lineWidth: 1.5))
            .padding(.horizontal, -12)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityValue(next ? "Next bet's type" : "")
        .accessibilityHint(model.raiseAdvice(k)?.reason ?? "")
    }
}

/// Dec 18: the money-maker's three bet grades, today only: what each grade bets, today's win % and profit, and which grade
/// the next bet is (from the bot's warning signs for the line it would buy now).
struct MoneyMakersSection: View {
    @Binding var tab: AppTab
    @Environment(AppModel.self) private var model

    static func color(_ r: Analytics.LiveRule) -> Color {
        if r.promoted { return Color(red: 1.0, green: 0.62, blue: 0.35) }
        switch r.id {
        case Analytics.LiveRule.moneyMaker.id: return Theme.upText
        case Analytics.LiveRule.hourly70.id: return Theme.waitText
        case Analytics.LiveRule.late60.id: return Color(red: 0.75, green: 0.55, blue: 1.0)
        case Analytics.LiveRule.fav80.id: return Color(red: 0.35, green: 0.85, blue: 0.85)
        default: return Color(red: 0.424, green: 0.706, blue: 1.0)
        }
    }

    var body: some View {
        let days = model.liveRulesToday
        let all = model.liveRulesAllToday
        let total = all.reduce(0) { $0 + $1.profitCents }
        VStack(alignment: .leading, spacing: 0) {
            SectionTitle(text: "Money makers · live").padding(.bottom, 8)
            if all.contains(where: { $0.bets > 0 }) {
                Text("Today, all live rules: \(Format.money(total))").font(.subheadline.weight(.semibold)).monospacedDigit()
                    .foregroundStyle(Theme.moneyText(total)).padding(.bottom, 6)
            }
            ForEach(days) { d in row(d) }
            Text("Real money. Hour fav steps up on its own real results (and back down after a losing window); every other raise is yours.")
                .font(.caption).foregroundStyle(Theme.muted).padding(.top, 8)
        }
        .padding(.horizontal, 20).padding(.top, 22).padding(.bottom, 16)
    }

    private func row(_ d: Analytics.LiveRuleDay) -> some View {
        Button { tab = .bets } label: {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .center, spacing: 12) {
                    Circle().fill(Self.color(d.rule)).frame(width: 12, height: 12).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 8) {
                            Text(d.rule.name).font(.headline).foregroundStyle(Theme.text)
                            Text(d.rule.promoted ? "PROMOTED" : d.rule.isTest ? "LIVE TEST" : "MAIN").font(.caption2.weight(.heavy)).tracking(0.6)
                                .foregroundStyle(d.rule.isTest ? Theme.waitText : .black)
                                .padding(.horizontal, 7).padding(.vertical, 3)
                                .background(d.rule.isTest ? Theme.waitText.opacity(0.18) : Theme.upText, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        }
                        Text(d.rule.whenText).font(.footnote).foregroundStyle(Theme.muted)
                    }
                    Spacer(minLength: 8)
                    VStack(alignment: .trailing, spacing: 3) {
                        if d.bets == 0 {
                            Text("–").font(.headline).foregroundStyle(Theme.muted)
                            Text("No bets today").font(.footnote).foregroundStyle(Theme.muted)
                        } else {
                            Text(Format.money(d.profitCents)).font(.headline).monospacedDigit().foregroundStyle(Theme.moneyText(d.profitCents))
                            Text("\(d.wins) of \(d.bets) won").font(.footnote).monospacedDigit().foregroundStyle(Theme.muted)
                        }
                    }
                }
                // Dec 18 4:45 PM PT (the owner: "Too much text ... remove this text body", on a promoted card): a promoted rule
                // shows only its name, window, result and progress bar. Dec 18 5:10 PM PT (the owner, on Late60/Fav80's
                // "$0.25 a round · $1 day stop · since live ..." line: "This text shouldn't be there"): no 15-minute rule shows it.
                if d.rule == .moneyMaker || d.rule == .hourly70 {
                    Text(sizeLine(d)).font(.footnote).foregroundStyle(Theme.light).padding(.leading, 24)
                        .fixedSize(horizontal: false, vertical: true)
                }
                // Dec 20, 2026 10:40 AM PT: Hour fav and HYPE Mid50 show their own sizing (src/lib/loose15.ts HOURFAV_STEPS, PROMO_FLAT).
                if let t = Self.sizing[d.rule.id] {
                    Text(t).font(.caption).foregroundStyle(Theme.muted).padding(.leading, 24).fixedSize(horizontal: false, vertical: true)
                } else if d.rule == .band55 || (d.rule.promoted && !Analytics.promoDollar.contains(d.rule.id)) {
                    let n = d.rule.promoted ? Analytics.promoLiftRounds : Analytics.band55CheckRounds
                    VStack(alignment: .leading, spacing: 5) {
                        ProgressView(value: Double(min(d.allRounds, n)), total: Double(n)).tint(Self.color(d.rule))
                        Text(progressText(d, n)).font(.caption).foregroundStyle(Theme.muted)
                    }
                    .padding(.leading, 24)
                }
            }
            .padding(.vertical, 14)
            .overlay(alignment: .top) { Rectangle().fill(Theme.surface2).frame(height: 1) }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
    }

    private func sizeLine(_ d: Analytics.LiveRuleDay) -> String {
        guard d.rule.isTest, d.rule != .hourly70 else { return d.rule.sizeText }
        var line = d.rule.sizeText
        if d.rule == .band55 { line += d.allProfitCents >= 0 ? " · betting $1 now" : " · betting $0.25 now" }
        if d.rule.promoted, let s = d.since { line += " · live since \(Format.time(s))" }
        guard d.allRounds > 0 else { return line + " · no live rounds yet" }
        let won = Int((Double(d.allWins) / Double(d.allRounds) * 100).rounded())
        let be = d.breakEvenPct.map { " vs \(Int($0.rounded()))% break-even" } ?? ""
        return line + " · since live: \(d.allWins) of \(d.allRounds) won (\(won)%)\(be), \(Format.money(d.allProfitCents))"
    }

    static let sizing: [String: String] = [
        "hourfav": "$15 a bet ($50 day stop) in the 4 PM and 2 AM windows · after each window its last 10 real bets step it up ($25 once the account is over $270) or down ($10)",
        "bnb_late50": "Flat $0.25 a bet · $3 day stop · a live read at the smallest size",
        "hype_late50": "$0.25 test bets ($3 day stop) on its paper picks · bets only while its last 15 paper bets are ahead, else it waits on paper · moving to $1 needs about 20 real bets that track paper and your yes",
        "hype_mid50": "Flat $1 a bet · $10 day stop · $5 only on your yes, after about 100 real bets",
    ]

    private func progressText(_ d: Analytics.LiveRuleDay, _ n: Int) -> String {
        if d.rule.promoted {
            // Dec 19 7:40 AM PT: $2 a round from the start; $5 after 80 live rounds and up $6.
            if d.allRounds < 80 { return "\(d.allRounds) of 80 live rounds to $5 · betting $2 · it also has to be up $6" }
            return d.allProfitCents >= 600 ? "\(d.allRounds) live rounds and up $6+: betting $5" : "\(d.allRounds) live rounds, not up $6 yet: betting $2"
        }
        return d.allRounds >= n ? "\(d.allRounds) rounds · raise check runs tonight at 7:13 PM"
            : "\(d.allRounds) of \(n) rounds to the raise check · need 5 points over break-even"
    }
}

struct BetGradesSection: View {
    @Binding var tab: AppTab
    @Environment(AppModel.self) private var model

    static func color(_ g: Analytics.Grade) -> Color {
        switch g {
        case .clean: return Theme.upText
        case .caution: return Theme.waitText
        case .skip: return Theme.downText
        }
    }

    var body: some View {
        let today = model.gradesToday
        let next = model.gradeNow
        VStack(alignment: .leading, spacing: 6) {
            SectionTitle(text: "Bet grades").padding(.bottom, 8)
            ForEach(Analytics.Grade.allCases) { g in
                row(g, day: today.first { $0.grade == g }, next: g == next)
            }
            Text("Graded by the bot's warning signs at the buy: weak hour, Bitcoin jumping toward the line, line close for the hour's swings.")
                .font(.caption).foregroundStyle(Theme.muted).padding(.top, 4)
        }
        .padding(.horizontal, 20).padding(.top, 22).padding(.bottom, 16)
    }

    private func row(_ g: Analytics.Grade, day d: Analytics.GradeDay?, next: Bool) -> some View {
        let bets = d?.bets ?? 0, wins = d?.wins ?? 0
        let pct = bets > 0 ? Int((Double(wins) / Double(bets) * 100).rounded()) : 0
        let profit = d?.profitCents ?? 0
        return Button { tab = .bets } label: {
            HStack(alignment: .center, spacing: 12) {
                Circle().fill(Self.color(g)).frame(width: 12, height: 12).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 8) {
                        Text(g.name).font(.headline).foregroundStyle(Theme.text)
                        if next {
                            Text("NEXT BET").font(.caption2.weight(.heavy)).tracking(0.6).foregroundStyle(.black)
                                .padding(.horizontal, 7).padding(.vertical, 3)
                                .background(Theme.nowRing, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        }
                    }
                    Text("\(g.signsText) · \(g.sizeText)").font(.footnote).foregroundStyle(Theme.muted)
                }
                Spacer(minLength: 8)
                VStack(alignment: .trailing, spacing: 3) {
                    if g == .skip {
                        Text("No bet").font(.headline).foregroundStyle(Theme.muted)
                        Text("hour skipped").font(.footnote).foregroundStyle(Theme.muted)
                    } else if bets == 0 {
                        Text("–").font(.headline).foregroundStyle(Theme.muted)
                        Text("No bets yet").font(.footnote).foregroundStyle(Theme.muted)
                    } else {
                        Text("\(pct)% won").font(.headline).monospacedDigit().foregroundStyle(Theme.text)
                        Text("\(wins) of \(bets) · \(Format.money(profit))").font(.footnote.weight(.semibold)).monospacedDigit()
                            .foregroundStyle(Theme.moneyText(profit))
                    }
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 14)
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(next ? Theme.nowRing : .clear, lineWidth: 1.5))
            .padding(.horizontal, -12)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityValue(next ? "Next bet's grade" : "")
    }
}

/// Dec 16 (the owner: "tied to our new confidence scoring, warning signs and so on as that's much more valuable info"): the
/// next bet's risk from the bot's warning signs (src/lib/hourly.ts warningSigns): the level, which signs are on, what that
/// does to the bet, and how bets with 0, 1 and 2+ signs have done.
struct RiskCard: View {
    var snap: BetSnapshot
    var betTime: Date?

    /// Live money-maker bets Nov 29 - Dec 16 (336 settled), sorted by the signs each had at the buy: bets, losses, and the
    /// share of hours. 0 signs: 132 bets, 2 lost; 1 sign: 176, 13 lost; 2+: 28, 7 lost.
    static let record: [(label: String, bets: Int, lost: Int)] = [("0 signs", 132, 2), ("1 sign", 176, 13), ("2+ signs", 28, 7)]
    static let recordNote = "How often bets won, by the warning signs at the buy. Live bets Nov 29 – Dec 16."

    /// The three signs as checks: the name when clear, and the bot's wording when it is on.
    static let checks: [(on: String, clear: String)] = [
        ("weak hour", "Strong hour for its type"),
        ("Bitcoin jumped toward the line", "Bitcoin not racing toward the line"),
        ("line close for the width", "Line has room for the hour's swings"),
    ]

    var body: some View {
        let n = snap.signs?.count
        VStack(alignment: .leading, spacing: 12) {
            Text("NEXT BET · \(betTime.map(Format.time) ?? Format.time(snap.betTime))").font(.caption.weight(.bold)).foregroundStyle(Theme.nowText)
            HStack(spacing: 8) {
                Circle().fill(Self.color(n)).frame(width: 10, height: 10)
                Text(Self.level(n)).font(.headline.weight(.bold)).foregroundStyle(Theme.text)
                Spacer()
                Text(snap.betText).font(.headline.weight(.bold).monospacedDigit()).foregroundStyle(Theme.text)
            }
            .accessibilityElement(children: .combine)
            if let signs = snap.signs {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(Self.checks.enumerated()), id: \.offset) { _, c in
                        let on = signs.contains(c.on)
                        HStack(spacing: 10) {
                            Image(systemName: on ? "exclamationmark.triangle.fill" : "checkmark.circle.fill")
                                .foregroundStyle(on ? Self.color(max(n ?? 1, 1)) : Theme.upText).accessibilityHidden(true)
                            Text(on ? Self.onText(c.on) : c.clear).font(.subheadline).foregroundStyle(on ? Theme.text : Theme.light)
                            Spacer(minLength: 0)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
                Text(Self.sizeLine(n ?? 0, lowered: snap.lowerTapped)).font(.footnote).foregroundStyle(Theme.light).fixedSize(horizontal: false, vertical: true)
            } else {
                Text("The signs show once a line is priced 90–95%.").font(.footnote).foregroundStyle(Theme.light)
            }
            Rectangle().fill(Theme.hairline).frame(height: 1)
            HStack(spacing: 8) {
                ForEach(Array(Self.record.enumerated()), id: \.offset) { i, r in
                    let here = n.map { min($0, 2) == i } ?? false
                    VStack(alignment: .leading, spacing: 2) {
                        Text(r.label).font(.caption.weight(.semibold)).foregroundStyle(here ? Theme.text : Theme.muted)
                        // Dec 16 (the owner: "it won 92.6% or 52%"): one percentage only, the win rate, labelled as such; the
                        // sample is counted in bets, not as a second percentage.
                        Text(String(format: "%.1f%% won", Double(r.bets - r.lost) / Double(r.bets) * 100)).font(.subheadline.weight(.bold).monospacedDigit())
                            .foregroundStyle(here ? Self.color(i) : Theme.light).lineLimit(1).minimumScaleFactor(0.8)
                        Text("\(r.lost) lost of \(r.bets)").font(.caption2.monospacedDigit()).foregroundStyle(Theme.muted)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(8)
                    .background(here ? Theme.raised : Color.clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(here ? Self.color(i) : Theme.hairline, lineWidth: 1))
                    .accessibilityElement(children: .combine)
                }
            }
            Text(Self.recordNote).font(.caption).foregroundStyle(Theme.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16).padding(.vertical, 14)
        .background(Theme.band, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
    }

    static func level(_ n: Int?) -> String {
        switch n {
        case nil: return "Risk not known yet"
        case 0: return "Low risk · no warning signs"
        case 1: return "Medium risk · 1 warning sign"
        default: return "High risk · \(n!) warning signs"
        }
    }
    static func color(_ n: Int?) -> Color {
        switch n { case nil: return Theme.muted; case 0: return Theme.upText; case 1: return .orange; default: return .red }
    }
    static func onText(_ sign: String) -> String {
        switch sign {
        case "weak hour": return "Weak hour for its type"
        case "Bitcoin jumped toward the line": return "Bitcoin jumped 0.25%+ toward the line"
        case "line close for the width": return "Line close for the hour's swings"
        default: return sign
        }
    }
    static func sizeLine(_ n: Int, lowered: Bool) -> String {
        let base: String
        switch n {
        case 0: base = "Full size, up to 20% of the cash. The bot rechecks at the buy."
        case 1: base = "The bot skips this hour unless the sign clears by the buy."
        default: base = "The bot skips this hour unless the signs clear by the buy."
        }
        return lowered ? base + " You lowered it to a quarter." : base
    }
}

/// Dec 16 (the owner: "a progress bar tied to where we are, filling up to likely see a loss"): bets since each group's last
/// loss against its average gap between losses (Analytics.lossClocks). The 2+ sign group isn't shown: the bot skips it.
struct LossClockCard: View {
    var clocks: [Analytics.LossClock]
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("BETS SINCE THE LAST LOSS").font(.caption.weight(.bold)).foregroundStyle(Theme.nowText)
            ForEach(Array(clocks.enumerated()), id: \.offset) { i, c in
                let color: Color = i == 0 ? Theme.upText : .orange
                VStack(alignment: .leading, spacing: 6) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(c.label).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                        Spacer()
                        Text("\(c.sinceLoss) of ~\(Int(c.gap.rounded()))").font(.subheadline.weight(.bold).monospacedDigit()).foregroundStyle(Theme.text)
                    }
                    GeometryReader { g in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Theme.raised)
                            Capsule().fill(c.fill >= 1 ? Color.red : color).frame(width: max(8, g.size.width * c.fill))
                        }
                    }
                    .frame(height: 10)
                    Text(Self.note(c)).font(.footnote).foregroundStyle(Theme.light).fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(c.label): \(c.sinceLoss) bets since the last loss. \(Self.note(c))")
            }
            Text("A full bar doesn't make a loss due: every bet has the same chance. It shows how this run compares with the usual gap. Counts from \(clocks.first.map { "\($0.bets)" } ?? "") and \(clocks.dropFirst().first.map { "\($0.bets)" } ?? "") bets; they sharpen with each new one.")
                .font(.caption).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16).padding(.vertical, 14)
        .background(Theme.band, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
    }

    static func note(_ c: Analytics.LossClock) -> String {
        let gap = Int(c.gap.rounded())
        let days = c.days < 1.5 ? "about a day" : "about \(Int(c.days.rounded())) days"
        let base = "1 loss in about \(gap) bets (\(c.losses) in \(c.bets)), \(days) at ~\(Int(c.perDay.rounded())) of these a day."
        return Double(c.sinceLoss) >= c.gap ? base + " This run is past the usual gap." : base
    }
}

/// When each type happens: a heatmap with one row per hour type and one square per clock hour.
/// The brighter the square, the more of the last days that hour was that type. The next bet's hour is outlined.
/// The next bet's warning signs and the bets-since-the-last-loss bars (moved up from the bottom of Now, Dec 16).
struct NextRiskSection: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SectionTitle(text: "Next bet's risk")
            RiskCard(snap: BetSnapshot.make(feed: model.feed, now: model.now), betTime: model.nextBetTime)
            LossClockCard(clocks: Analytics.lossClocks(model.feed?.trades ?? [], series: model.feed?.rules.series ?? "KXBTCD"))
        }
        .padding(.horizontal, 20).padding(.vertical, 22)
    }
}

struct WhenStrip: View {
    @Environment(AppModel.self) private var model
    /// The square the owner tapped (type and hour); nil shows the next bet's square.
    @State private var picked: Pick?
    /// The next bet card starts as one row; a tap opens the details.
    @State private var nextOpen = false
    /// Dec 16 (the owner: "This can be collapsed and in its place be tied to our new confidence scoring, warning signs"):
    /// the type heatmap starts folded under the risk card.
    @State private var typesOpen = false
    struct Pick: Equatable { var key: String; var hour: Int }

    var body: some View {
        let live = model.liveHourMix
        let useLive = (live?.bets ?? 0) > 0
        let byHour = useLive ? live!.byHour : Analytics.hourMixByHour
        let days = max(useLive ? live!.days : Analytics.hourMixDays, 1)
        let nowHour = Analytics.calendar.component(.hour, from: model.nextBetTime ?? model.now)
        let rows = Self.rows(byHour: byHour, days: days)
        let next = Self.nextLine(rows: rows, hour: nowHour, days: days)
        VStack(alignment: .leading, spacing: 16) {
            Button { withAnimation(.easeInOut(duration: 0.2)) { typesOpen.toggle() } } label: {
                HStack {
                    Text("When each type happens").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.light)
                    Spacer()
                    Image(systemName: typesOpen ? "chevron.up" : "chevron.down").font(.footnote.weight(.bold)).foregroundStyle(Theme.muted)
                }
                .frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(typesOpen ? "Hides the hour-by-hour types" : "Shows which hour types come at which times")
            if typesOpen {
            // Next bet card, option A (Dec 10): the countdown, the likely type, a 7-day split bar and what each type bets.
            if let n = next {
                let mix = Self.mix(rows: rows, hour: nowHour)
                // Dec 14 (the owner: "Display a collapsed view & make it something that blends with black"): one row by default,
                // a tap opens the 7-day split and the bet line. Near-black card with a hairline, no yellow-brown fill.
                VStack(alignment: .leading, spacing: 12) {
                    Button { withAnimation(.easeInOut(duration: 0.2)) { nextOpen.toggle() } } label: {
                        HStack(alignment: .center, spacing: 12) {
                            VStack(alignment: .leading, spacing: 4) {
                                // Dec 11 1:55 PM PT (the owner: "one says choppy the other says it's likely wild"): "NEXT BET · 2 PM" read as the bet
                                // that settles at 2 PM (the 1:45 Choppy bet), not the 2:45 PM buy. Name the buy time.
                                Text("NEXT BET · \(model.nextBetTime.map(Format.time) ?? Self.hourName(nowHour))").font(.caption.weight(.bold)).foregroundStyle(Theme.nowText)
                                HStack(spacing: 8) {
                                    Circle().fill(rows.first(where: { $0.key == n.key })?.color ?? Theme.kindColor(n.kind)).frame(width: 10, height: 10)
                                    Text("Likely " + Self.likelyName(n.label, kind: n.kind)).font(.headline.weight(.bold)).foregroundStyle(Theme.text)
                                }
                            }
                            Spacer()
                            if let t = model.nextBetTime {
                                Text(Self.countdown(to: t, now: model.now)).font(.footnote.weight(.semibold)).foregroundStyle(Theme.light).monospacedDigit()
                            }
                            Image(systemName: nextOpen ? "chevron.up" : "chevron.down").font(.footnote.weight(.bold)).foregroundStyle(Theme.muted)
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Next bet at \(Self.hourName(nowHour)). \(n.main). \(n.detail)")
                    .accessibilityHint(nextOpen ? "Hides the details" : "Shows the details")
                    if nextOpen {
                        HStack(spacing: 3) {
                            ForEach(Array(mix.flatMap { m in Array(repeating: m.color, count: m.count) }.enumerated()), id: \.offset) { _, c in
                                RoundedRectangle(cornerRadius: 4, style: .continuous)
                                    .fill(c)
                                    .frame(height: 12).frame(maxWidth: .infinity)
                            }
                        }
                        .accessibilityHidden(true)
                        Self.mixText(mix, days: days)
                            .font(.subheadline)
                            .fixedSize(horizontal: false, vertical: true)
                        if let rules = model.feed?.rules {
                            let line = Self.betLine(mix: mix, rules: rules, balanceCents: model.feed?.balanceCents)
                            if !line.isEmpty {
                                Rectangle().fill(Theme.hairline).frame(height: 1)
                                Text(line).font(.subheadline).foregroundStyle(Theme.light).fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16).padding(.vertical, 12)
                .background(Theme.band, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
            }
            ForEach(rows, id: \.key) { r in
                VStack(alignment: .leading, spacing: 6) {
                    HStack(alignment: .center, spacing: 8) {
                        Text(r.label).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                        if r.key == next?.key {
                            Text("NEXT BET").font(.caption2.weight(.bold)).foregroundStyle(Theme.ink)
                                .padding(.horizontal, 7).padding(.vertical, 3)
                                .background(Theme.nowRing, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        }
                        Spacer()
                        Text(r.peak(days: days)).font(.footnote).foregroundStyle(Theme.muted).monospacedDigit()
                    }
                    HStack(spacing: 2) {
                        ForEach(0..<24, id: \.self) { h in
                            let isNext = h == nowHour && r.key == next?.key
                            let isPicked = picked == Pick(key: r.key, hour: h)
                            Button { picked = Pick(key: r.key, hour: h) } label: {
                                RoundedRectangle(cornerRadius: 3, style: .continuous)
                                    .fill(cellColor(r.color, r.counts[h], days))
                                    .frame(height: 26)
                                    .frame(maxWidth: .infinity)
                                    .overlay(RoundedRectangle(cornerRadius: 4).stroke(isNext ? Theme.nowRing : isPicked ? Theme.text : .clear, lineWidth: 2).padding(-2))
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(Self.readout(kind: r.kind, label: r.label, hour: h, n: r.counts[h], days: days).line)
                        }
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel("\(r.label): \(r.peak(days: days))" + (r.key == next?.key ? ". Next bet's usual type" : ""))
            }
            // A small yellow arrow over the next bet's hour, so the time line shows where it is without marking every row.
            HStack(spacing: 2) {
                ForEach(0..<24, id: \.self) { h in
                    Image(systemName: "arrowtriangle.up.fill").font(.system(size: 8))
                        .foregroundStyle(h == nowHour ? Theme.nowRing : .clear)
                        .frame(maxWidth: .infinity)
                }
            }
            .padding(.bottom, -10)
            .accessibilityHidden(true)
            HStack {
                Text("12 AM"); Spacer(); Text("6 AM"); Spacer(); Text("12 PM"); Spacer(); Text("6 PM"); Spacer(); Text("11 PM")
            }
            .font(.caption).foregroundStyle(Theme.muted)
            .accessibilityHidden(true)
            // Tap-a-square readout (Dec 10, the owner picked option C over a "0 days to 7 days" bar).
            let pick = picked ?? next.map { Pick(key: $0.key, hour: nowHour) }
            if let pick, let row = rows.first(where: { $0.key == pick.key }) {
                let r = Self.readout(kind: row.kind, label: row.label, hour: pick.hour, n: row.counts[pick.hour], days: days)
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 8) {
                        RoundedRectangle(cornerRadius: 4).fill(row.color).frame(width: 14, height: 14)
                        Text(r.title).font(.subheadline.weight(.bold)).foregroundStyle(Theme.text)
                    }
                    Text(r.line).font(.subheadline).foregroundStyle(Theme.light).fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .accessibilityElement(children: .combine)
            }
            Text("Yellow box: the next bet's hour. Las Vegas time.")
                .font(.caption).foregroundStyle(Theme.muted)
            }
        }
        .padding(.horizontal, 20).padding(.vertical, 22)
    }

    struct Row {
        var kind: Analytics.HourKind
        var counts: [Int]
        /// Dec 11 (the owner: "we only see 'no bet' not 'low confidence' hour to hour"): Choppy's $1 part (width under
        /// jumpyBand.low.maxWidthPct) gets its own row, kind .band.
        var low = false
        static let lowLabel = "Low confidence"
        static let lowColor = Color(red: 0.639, green: 0.494, blue: 0.392)
        /// The type's name; no-bet hours read as Wild elsewhere, but here they get their own row.
        var label: String { low ? Self.lowLabel : kind == .none ? "No bet" : kind.name }
        var key: String { label }
        var color: Color { low ? Self.lowColor : kind == .none ? WhenStrip.noBetLight : Theme.kindColor(kind) }
        /// "Most at 5 PM · 6 of 7 days", naming up to two tied hours.
        func peak(days: Int) -> String {
            let top = counts.max() ?? 0
            guard top > 0 else { return "None lately" }
            let hours = counts.indices.filter { counts[$0] == top }
            let names = hours.prefix(2).map(WhenStrip.hourName).joined(separator: ", ")
            let more = hours.count > 2 ? " +\(hours.count - 2)" : ""
            return "Most at \(names)\(more) · \(top) of \(days)"
        }
    }

    /// Rows in a fixed order, keeping only types seen at least once. byHour holds calm, band, other, nearCalm, calmBest per hour,
    /// and optionally a sixth column: the band hours that were low confidence (also counted in band). Choppy shows the band
    /// without them, Low confidence shows them. No bet is whatever days are left over.
    static func rows(byHour: [[Int]], days: Int) -> [Row] {
        let index: [Analytics.HourKind: Int] = [.calm: 0, .band: 1, .other: 2, .nearCalm: 3, .calmBest: 4]
        let order: [(Analytics.HourKind, Bool)] = [(.band, false), (.band, true), (.other, false), (.nearCalm, false), (.calm, false), (.calmBest, false), (.none, false)]
        return order.compactMap { k, low in
            let counts = (0..<24).map { h -> Int in
                let c = h < byHour.count ? byHour[h] : []
                let lowN = c.count > 5 ? c[5] : 0
                if k == .none { return max(0, days - c.prefix(5).reduce(0, +)) }
                if low { return lowN }
                let i = index[k]!
                let n = i < c.count ? c[i] : 0
                return k == .band ? max(0, n - lowN) : n
            }
            return counts.contains { $0 > 0 } ? Row(kind: k, counts: counts, low: low) : nil
        }
    }

    /// The next bet hour's usual type: "Expect Wild", then "At 6 AM it was Wild on 7 of the last 7 days, every day." or the
    /// other types seen that hour.
    static func nextLine(rows: [Row], hour: Int, days: Int) -> (kind: Analytics.HourKind, key: String, label: String, main: String, detail: String)? {
        let seen = rows.filter { $0.counts[hour] > 0 }.sorted { $0.counts[hour] > $1.counts[hour] }
        guard let top = seen.first else { return nil }
        let others = seen.dropFirst().map { "\($0.label) \($0.counts[hour])" }
        let base = "At \(hourName(hour)) it was \(top.label) on \(top.counts[hour]) of the last \(days) days"
        let detail = others.isEmpty ? base + ", every day." : base + ". Other days: " + others.joined(separator: ", ") + "."
        return (top.kind, top.key, top.label, "Expect \(top.label)", detail)
    }

    /// The readout for one square: "Wild at 6 AM" / "That hour was Wild on 5 of the last 7 days."
    static func readout(kind: Analytics.HourKind, label: String, hour: Int, n: Int, days: Int) -> (title: String, line: String) {
        let what = kind == .none ? "a no-bet hour" : label == Row.lowLabel ? "a low-confidence hour" : label
        let title = "\(label) at \(hourName(hour))"
        if n == 0 { return (title, "That hour was never \(what) in the last \(days) days.") }
        return (title, "That hour was \(what) on \(n) of the last \(days) days.")
    }

    /// "Wild", "no bet", "low confidence" for the card's "Likely ..." title.
    static func likelyName(_ label: String, kind: Analytics.HourKind) -> String {
        kind == .none || label == Row.lowLabel ? label.lowercased() : label
    }

    /// The types seen at one hour, most days first: [(Wild, 4), (Choppy, 3)].
    static func mix(rows: [Row], hour: Int) -> [(kind: Analytics.HourKind, label: String, count: Int, color: Color)] {
        // Most days first; a tie keeps the rows' own order (Swift's sort isn't stable).
        typealias Item = (kind: Analytics.HourKind, label: String, count: Int, color: Color)
        var picked: [(order: Int, item: Item)] = []
        for (i, r) in rows.enumerated() {
            let c = hour < r.counts.count ? r.counts[hour] : 0
            if c > 0 { picked.append((i, (r.kind, r.label, c, r.color))) }
        }
        picked.sort { a, b in
            if a.item.count != b.item.count { return a.item.count > b.item.count }
            return a.order < b.order
        }
        return picked.map { $0.item }
    }

    /// "Wild 4 of 7 days   Choppy 3 of 7 days", each name in its type's color.
    static func mixText(_ mix: [(kind: Analytics.HourKind, label: String, count: Int, color: Color)], days: Int) -> Text {
        var t = Text("")
        for (i, m) in mix.enumerated() {
            if i > 0 { t = t + Text("   ") }
            t = t + Text(m.label).bold().foregroundColor(m.color)
                + Text(" \(m.count) of \(days) days").foregroundColor(Theme.light)
        }
        return t
    }

    /// "in 34 min", "in 1 h 5 min", or "now".
    static func countdown(to t: Date, now: Date) -> String {
        let m = Int((t.timeIntervalSince(now) / 60).rounded(.up))
        if m <= 0 { return "now" }
        return m < 60 ? "in \(m) min" : "in \(m / 60) h\(m % 60 > 0 ? " \(m % 60) min" : "")"
    }

    /// What each type bets: "$150", or Choppy's range "$1 to $300, set by how wide the hour is".
    static func betPhrase(_ k: Analytics.HourKind, rules: Rules, balanceCents: Double?, withLow: Bool = true) -> String? {
        // Dec 16 (the owner: "I thought it didn't bet $1 anymore and $18?"): the old Choppy range ($1 to $18.51) came from
        // rules the strong/weak sizes replaced. Every type but Still bets its strong or weak size; Still always the strong one.
        if k != .none, let b = balanceCents {
            let s = Analytics.liveTestSizes(balanceCents: b)
            return k == .calm ? Format.stake(s.full) : "\(Format.stake(s.part)) or \(Format.stake(s.full)), set by how wide the hour is and its price"
        }
        if k == .band, let jb = rules.jumpyBand {
            let v = [jb.cents, withLow ? jb.low?.cents : nil, jb.wide?.cents].compactMap { $0 }
                .map { Analytics.shareCapped($0, kind: .band, rules: rules, balanceCents: balanceCents) }
            if let lo = v.min(), let hi = v.max(), lo != hi { return "\(Format.stake(lo)) to \(Format.stake(hi)), set by how wide the hour is" }
        }
        return Analytics.betCents(for: k, rules: rules, balanceCents: balanceCents).map(Format.stake)
    }

    /// The card's line from the split bar's rows: Low confidence gets its own "$1", and Choppy's range then leaves it out.
    static func betLine(mix: [(kind: Analytics.HourKind, label: String, count: Int, color: Color)], rules: Rules, balanceCents: Double?) -> String {
        let hasLow = mix.contains { $0.label == Row.lowLabel }
        var parts: [String] = []
        for m in mix {
            if m.kind == .none { parts.append("If it skips, no bet."); continue }
            let p: String?
            if m.label == Row.lowLabel {
                p = balanceCents.map { Format.stake(Analytics.liveTestSizes(balanceCents: $0).part) } ?? rules.jumpyBand?.low.map { Format.stake($0.cents) }
            } else {
                p = betPhrase(m.kind, rules: rules, balanceCents: balanceCents, withLow: !hasLow)
            }
            guard let p else { continue }
            let name = m.label == Row.lowLabel ? "low confidence" : m.label
            parts.append(parts.isEmpty ? "If \(name), the bot bets \(p)." : "If \(name), \(p).")
        }
        return parts.joined(separator: " ")
    }

    /// "If Wild, the bot bets $150. If Choppy, $1 to $300, set by how wide the hour is."
    static func betLine(kinds: [Analytics.HourKind], rules: Rules, balanceCents: Double?) -> String {
        var parts: [String] = []
        for k in kinds {
            if k == .none { parts.append("If it skips, no bet."); continue }
            guard let p = betPhrase(k, rules: rules, balanceCents: balanceCents) else { continue }
            parts.append(parts.isEmpty ? "If \(k.name), the bot bets \(p)." : "If \(k.name), \(p).")
        }
        return parts.joined(separator: " ")
    }

    static let noBetLight = Color(red: 0.788, green: 0.804, blue: 0.824)

    static func hourName(_ h: Int) -> String { "\(h % 12 == 0 ? 12 : h % 12) \(h < 12 ? "AM" : "PM")" }

    /// Brighter with more days. No bet uses a light grey here, since its usual dark grey vanishes on black.
    private func cellColor(_ base: Color, _ n: Int, _ days: Int) -> Color {
        guard n > 0 else { return Theme.surface }
        return base.opacity(0.25 + 0.75 * Double(n) / Double(days))
    }
}

struct TodayBetRow: Identifiable {
    var time: String
    var kind: Analytics.HourKind?
    var was: String?
    var amount: String?
    var result: String
    var resultColor: Color
    var why: String
    var id: String { time }
}

/// Today's bets, newest first: when, the hour's type at the buy, the bet, the result and why it was that size.
/// Kept by the server every hour, so it fills in even when the app was closed.
struct TodayBetsSection: View {
    var rows: [TodayBetRow]
    var summary: String?
    @Binding var tab: AppTab
    /// Dec 16 (the owner: "collapsed by default only showing the last bet"): one row until opened.
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            SectionTitle(text: "Today's bets").frame(minHeight: 32)
            HStack(spacing: 8) {
                if let summary { Text(summary).font(.subheadline).foregroundStyle(Theme.muted) }
                Button("See all") { tab = .bets }
                    .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.upText)
                    .frame(minHeight: 44)
            }
            .frame(maxWidth: .infinity)
            if rows.isEmpty {
                Text("No bets yet today").font(.subheadline).foregroundStyle(Theme.muted).padding(.vertical, 12)
            }
            ForEach(open ? rows : Array((rows.first(where: { $0.amount != nil }) ?? rows.first).map { [$0] } ?? [])) { r in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 10) {
                        Text(r.time).font(.subheadline.weight(.bold)).foregroundStyle(Theme.text).monospacedDigit()
                            .frame(width: 76, alignment: .leading)
                        if let k = r.kind {
                            KindDot(kind: k, size: 9)
                            Text(k.name).font(.subheadline).foregroundStyle(Theme.text)
                        }
                        Spacer(minLength: 8)
                        Text(r.amount ?? "No bet").font(.subheadline.weight(.semibold)).monospacedDigit()
                            .foregroundStyle(r.amount == nil ? Theme.muted : Theme.text)
                        if !r.result.isEmpty {
                            Text(r.result).font(.subheadline.weight(.bold)).monospacedDigit().foregroundStyle(r.resultColor)
                                .lineLimit(1).fixedSize().frame(minWidth: 64, alignment: .trailing)
                        }
                    }
                    Text([r.why, r.was].compactMap { $0?.isEmpty == false ? $0 : nil }.joined(separator: " · "))
                        .font(.footnote).foregroundStyle(Theme.muted)
                        .padding(.leading, 86)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.vertical, 12)
                .overlay(alignment: .top) { Rectangle().fill(Theme.hairline).frame(height: 1) }
                .accessibilityElement(children: .combine)
            }
            if rows.count > 1 {
                Button { withAnimation(.easeInOut(duration: 0.2)) { open.toggle() } } label: {
                    HStack {
                        Text(open ? "Show less" : "Show all \(rows.count) of today's hours").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.light)
                        Spacer()
                        Image(systemName: open ? "chevron.up" : "chevron.down").font(.footnote.weight(.bold)).foregroundStyle(Theme.muted)
                    }
                    .frame(minHeight: 44).contentShape(Rectangle())
                    .overlay(alignment: .top) { Rectangle().fill(Theme.hairline).frame(height: 1) }
                }
                .buttonStyle(.plain)
            }
            if open { Text("Type is how jumpy the hour was at :45, when the bet goes in. Results are after fees.")
                .font(.caption).foregroundStyle(Theme.muted).padding(.top, 6) }
        }
        .padding(.horizontal, 20).padding(.vertical, 22)
    }
}

/// Dec 11: shown at the top of Now when the bot hasn't answered for 10 minutes or more.
struct BotQuietBar: View {
    var text: String
    var body: some View {
        Label(text, systemImage: "exclamationmark.triangle.fill")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Theme.downText)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12).padding(.vertical, 10)
            .background(Theme.downFill, in: RoundedRectangle(cornerRadius: 10))
            .accessibilityElement(children: .combine)
    }
}
