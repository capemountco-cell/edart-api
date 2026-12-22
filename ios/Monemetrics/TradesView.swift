import SwiftUI

/// History (Dec 9 PM PT redesign): every live bet, newest first, grouped by day. Dec 18 4:35 PM PT (the owner, on History
/// showing nothing after 10:45 AM while Hourly70 and the 15-minute rules kept betting: "I don't see these in the History tab"):
/// All lists every live rule's bets (money-maker, Hourly70, Band55, Late60, Fav80, Early50 and the promoted coin rules), each
/// row named by its rule; the Money-maker and Hourly70 chips narrow it, and the hour-type chips filter money-maker bets.
struct BetsView: View {
    @Environment(AppModel.self) private var model
    @State private var filter: Analytics.HourKind? = nil
    /// "moneyMaker" or "hourly70": one hourly rule's bets only.
    @State private var ruleFilter: String? = nil
    /// Dec 13 (the owner: "a filter also showing skipped bets ... to the right of All"): the hours with no bet, and why.
    @State private var showSkipped = false
    /// Dec 14 (the owner): the momentum test's results, in place of the Paper tab.
    @State private var showMomentum = false
    @State private var showSold = false
    @State private var showFifteen = false

    /// Money-maker bets only (the skipped, momentum and sold-early views and the hour-type filters are about these).
    private var all: [Trade] {
        model.trades
            .filter { Analytics.isMoneyMaker($0, series: model.series) }
            .sorted { $0.closedAt > $1.closedAt }
    }

    /// Which live rule a trade belongs to: "moneyMaker", "hourly70" or a 15-minute rule's id; nil for older research bets.
    private func ruleId(_ t: Trade) -> String? {
        if Analytics.isMoneyMaker(t, series: model.series) { return "moneyMaker" }
        if Analytics.isHourly70(t, series: model.series) { return "hourly70" }
        return Analytics.fifteenRule(t)
    }

    /// Every live bet, newest first.
    private var allLive: [Trade] {
        model.trades.filter { ruleId($0) != nil }.sorted { $0.closedAt > $1.closedAt }
    }

    /// Every real trade counts toward today's line (it read -$13.51 while the account was down $21.12 today, because
    /// trades no rule matched were left out).
    private var todayLive: (cents: Double, won: Int, bets: Int) {
        let mine = model.trades.filter { Analytics.calendar.isDate($0.closedAt, inSameDayAs: model.now) }
        return (mine.reduce(0) { $0 + $1.profitCents }, mine.filter(\.won).count, mine.count)
    }

    static func ruleColor(_ id: String?) -> Color {
        switch id {
        case "moneyMaker": return Theme.upText
        case "hourly70": return Theme.waitText
        case "late60": return Color(red: 0.75, green: 0.55, blue: 1.0)
        case "fav80": return Color(red: 0.35, green: 0.85, blue: 0.85)
        case "hourfav", "btc7380": return Theme.upText
        case "band55": return Color(red: 0.424, green: 0.706, blue: 1.0)
        case nil: return Theme.muted
        default: return Color(red: 1.0, green: 0.62, blue: 0.35)
        }
    }

    private func kind(_ t: Trade) -> Analytics.HourKind? {
        model.feed.map { Analytics.hourKind(widthPct: t.widthPct, rules: $0.rules) }.map { $0 == .none ? .other : $0 }
    }

    private var shown: [Trade] {
        if let f = filter { return all.filter { kind($0) == f } }
        if let r = ruleFilter { return allLive.filter { ruleId($0) == r } }
        return allLive
    }

    private var days: [(Date, [Trade])] {
        let cal = Analytics.calendar
        let groups = Dictionary(grouping: shown) { cal.startOfDay(for: $0.closedAt) }
        return groups.keys.sorted(by: >).map { ($0, groups[$0]!) }
    }

    /// Hours with no trade, newest first: the server's 8-day list, or the last 24 hours from an older server. An hour that
    /// has a trade, or whose bet is still in play or settling, is never listed.
    private var skipped: [SkippedHour] {
        guard let f = model.feed else { return [] }
        let list = f.skipped ?? (f.hourChanges ?? []).filter { $0.skip != nil }.map { SkippedHour(closeTime: $0.closeTime, why: $0.skip) }
        return list.filter { s in
            // Dec 14 (the owner: "There was a skip today but it's not reflected in the app"): this used to wait until 30 minutes
            // after the hour closed, so the 5:45 AM skip was missing at 6:20. The buy window ends at :47, so show it from :48.
            if s.closeTime.addingTimeInterval(-12 * 60) > model.now { return false }
            if let p = f.inPlay, abs(p.closeTime.timeIntervalSince(s.closeTime)) < 60 { return false }
            return !all.contains { $0.openedAt >= s.closeTime.addingTimeInterval(-20 * 60) && $0.openedAt < s.closeTime }
        }
        .sorted { $0.closeTime > $1.closeTime }
    }

    private var skippedDays: [(Date, [SkippedHour])] {
        let cal = Analytics.calendar
        let groups = Dictionary(grouping: skipped) { cal.startOfDay(for: $0.closeTime.addingTimeInterval(-15 * 60)) }
        return groups.keys.sorted(by: >).map { ($0, groups[$0]!) }
    }

    private var filters: [Analytics.HourKind] {
        let k = Analytics.listedKinds(model.feed?.rules)
        return k.contains(.calmBest) ? [.calmBest] + k.filter { $0 != .calmBest } : k
    }

    var body: some View {
        let t = todayLive
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                // Dec 18 (the owner: "History should be centered"): the title and today's line sit in the middle.
                VStack(alignment: .center, spacing: 6) {
                    Text("History").font(.largeTitle.weight(.heavy)).foregroundStyle(Theme.text).accessibilityAddTraits(.isHeader)
                    (Text("Today, all live rules ").foregroundColor(Theme.muted)
                     + Text(Format.money(t.cents)).foregroundColor(Theme.moneyText(t.cents)).bold()
                     + Text(t.bets == 0 ? "" : " · \(t.won) of \(t.bets) won").foregroundColor(Theme.muted))
                        .font(.subheadline).monospacedDigit().multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 20).padding(.top, 16)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        chip("All", on: filter == nil && ruleFilter == nil && !showSkipped && !showMomentum && !showSold && !showFifteen) { filter = nil; showSkipped = false; showMomentum = false; showSold = false; showFifteen = false; ruleFilter = nil }
                        chip("Money-maker", on: ruleFilter == "moneyMaker" && filter == nil) { filter = nil; showSkipped = false; showMomentum = false; showSold = false; showFifteen = false; ruleFilter = "moneyMaker" }
                        chip("Hourly70", on: ruleFilter == "hourly70") { filter = nil; showSkipped = false; showMomentum = false; showSold = false; showFifteen = false; ruleFilter = "hourly70" }
                        chip("Skipped", on: showSkipped) { filter = nil; showSkipped = true; showMomentum = false; showSold = false; showFifteen = false; ruleFilter = nil }
                        chip("15 min", on: showFifteen) { filter = nil; showSkipped = false; showMomentum = false; showSold = false; showFifteen = true; ruleFilter = nil }
                        chip("Momentum test", on: showMomentum) { filter = nil; showSkipped = false; showMomentum = true; showSold = false; showFifteen = false; ruleFilter = nil }
                        chip("Sold early", on: showSold) { filter = nil; showSkipped = false; showMomentum = false; showSold = true; showFifteen = false; ruleFilter = nil }
                        ForEach(filters, id: \.self) { k in chip(k.name, on: filter == k && !showSkipped && !showMomentum && !showSold && !showFifteen) { filter = k; showSkipped = false; showMomentum = false; showSold = false; showFifteen = false; ruleFilter = nil } }
                    }
                    .padding(.horizontal, 20)
                }
                .padding(.top, 16)
                if showFifteen {
                    FifteenMinSection(trades: model.trades.filter { $0.isFifteenMin || Analytics.fifteenRule($0) != nil }.sorted { $0.closedAt > $1.closedAt })
                } else if showSold {
                    SellEarlySection(trades: all)
                } else if showMomentum {
                    MomentumSection(trades: all)
                } else if showSkipped {
                    if skipped.isEmpty {
                        Text(model.feed == nil ? "Loading…" : "No skipped hours in the last 8 days.")
                            .font(.subheadline).foregroundStyle(Theme.muted).padding(20)
                    }
                    if let p = PaperSummary(skipped) { PaperSummaryCard(p: p).padding(.horizontal, 20).padding(.top, 16) }
                    ForEach(skippedDays, id: \.0) { day, hours in
                        skippedHeader(day, hours.count).padding(.top, 20)
                        ForEach(hours) { h in SkippedRow(hour: h) }.padding(.horizontal, 20)
                    }
                } else {
                if filter == nil && ruleFilter == nil, let open = model.feed?.openBets, !open.isEmpty {
                    OpenNowSection(bets: open, now: model.now)
                }
                if shown.isEmpty {
                    Text(model.feed == nil ? "Loading…" : (filter == nil ? "No bets in the last 8 days." : "No \(filter!.name) bets in the last 8 days."))
                        .font(.subheadline).foregroundStyle(Theme.muted).padding(20)
                }
                ForEach(days, id: \.0) { day, trades in
                    dayHeader(day, trades).padding(.top, 20)
                    ForEach(trades) { t in
                        let r = ruleId(t)
                        BetRow(trade: t, isMoneyMaker: r == "moneyMaker", kind: r == "moneyMaker" ? kind(t) : nil,
                               ruleName: r == "hourly70" ? "Hourly70" : Analytics.fifteenName(t), dot: r == "moneyMaker" ? nil : Self.ruleColor(r))
                    }
                    .padding(.horizontal, 20)
                }
                }
            }
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .background(Theme.ground)
        .safeAreaInset(edge: .top, spacing: 0) { Color.clear.frame(height: 0).background(Theme.ground, ignoresSafeAreaEdges: .top) }
        .refreshable { await model.refresh() }
    }

    private func chip(_ text: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button { withAnimation(.snappy) { action() } } label: {
            Text(text).font(.subheadline.weight(.bold))
                .foregroundStyle(on ? Theme.upText : Theme.light)
                .padding(.horizontal, 16).frame(minHeight: 44)
                .background(on ? Theme.greenFill : .clear, in: Capsule())
                .overlay(Capsule().strokeBorder(on ? Theme.upText : Theme.hairline, lineWidth: 1.5))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func skippedHeader(_ day: Date, _ count: Int) -> some View {
        let isToday = Analytics.calendar.isDate(day, inSameDayAs: model.now)
        // Dec 14 (the owner: "Center the date and $"): the date and the count sit together in the middle.
        return HStack(spacing: 6) {
            Text((isToday ? "Today" : Format.day(day)).uppercased()).font(.footnote.weight(.bold)).tracking(0.6).foregroundStyle(Theme.muted)
            Text("·").font(.footnote.weight(.bold)).foregroundStyle(Theme.muted).accessibilityHidden(true)
            Text("\(count) skipped").font(.footnote.weight(.bold)).monospacedDigit().foregroundStyle(Theme.muted)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 20).padding(.bottom, 6)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private func dayHeader(_ day: Date, _ trades: [Trade]) -> some View {
        let p = trades.reduce(0) { $0 + $1.profitCents }
        let isToday = Analytics.calendar.isDate(day, inSameDayAs: model.now)
        return HStack(spacing: 6) {
            Text((isToday ? "Today" : Format.day(day)).uppercased()).font(.footnote.weight(.bold)).tracking(0.6).foregroundStyle(Theme.muted)
            Text("·").font(.footnote.weight(.bold)).foregroundStyle(Theme.muted).accessibilityHidden(true)
            Text(Format.money(p)).font(.footnote.weight(.bold)).monospacedDigit().foregroundStyle(Theme.moneyText(p))
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 20).padding(.bottom, 6)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// One hour with no bet: the buy time, "No bet" and the bot's reason.
struct SkippedRow: View {
    var hour: SkippedHour

    private var time: String { Format.time(hour.closeTime.addingTimeInterval(-15 * 60)) }
    private var why: String { hour.why ?? "The bot didn't log a bet this hour" }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(time).font(.body.weight(.bold)).foregroundStyle(Theme.text)
                Text(why).font(.footnote).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            Text("No bet").font(.body.weight(.bold)).foregroundStyle(Theme.muted)
        }
        .padding(.vertical, 14)
        .frame(minHeight: 44)
        .overlay(alignment: .top) { Rectangle().fill(Theme.hairline).frame(height: 1) }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(time), no bet")
        .accessibilityValue(why)
    }
}

/// Dec 22, 2026 (the owner, 2 AM: "why can't I see the bets"): real bets still open at Kalshi, at the top of History
/// until they settle and join the day's list.
struct OpenNowSection: View {
    var bets: [OpenBet]
    var now: Date

    var body: some View {
        let riding = bets.reduce(0) { $0 + $1.costCents }
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Text("OPEN NOW").font(.footnote.weight(.bold)).tracking(0.6).foregroundStyle(Theme.muted)
                Text("·").font(.footnote.weight(.bold)).foregroundStyle(Theme.muted).accessibilityHidden(true)
                Text("\(Format.stake(riding.rounded())) riding").font(.footnote.weight(.bold)).monospacedDigit().foregroundStyle(Theme.waitText)
            }
            .frame(maxWidth: .infinity)
            .padding(.bottom, 6)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            ForEach(bets.sorted { ($0.openedAt ?? now) > ($1.openedAt ?? now) }) { b in OpenBetRow(bet: b, now: now) }
        }
        .padding(.horizontal, 20).padding(.top, 20)
    }
}

struct OpenBetRow: View {
    var bet: OpenBet
    var now: Date

    private var trade: Trade { bet.asTrade(now: now) }
    private var name: String { Analytics.fifteenName(trade) ?? "Live bet" }
    private var subtitle: String {
        let s = BetRow.subtitle(trade, isMoneyMaker: false)
        return bet.closeTime.map { "\(s) · closes \(Format.time($0))" } ?? s
    }
    private var chance: String { bet.winNowPct.map { "\(Int($0.rounded()))% to win" } ?? "Open" }
    private var chanceColor: Color { bet.winNowPct.map { $0 >= 50 ? Theme.upText : Theme.downText } ?? Theme.waitText }

    var body: some View {
        HStack(spacing: 12) {
            Circle().fill(Theme.waitText).frame(width: 10, height: 10).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(Format.time(trade.openedAt)).font(.body.weight(.bold)).foregroundStyle(Theme.text)
                        .lineLimit(1).fixedSize()
                    Text(name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.light)
                        .lineLimit(1).fixedSize()
                }
                Text(subtitle).font(.footnote).foregroundStyle(Theme.muted).lineLimit(2)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 3) {
                Text(chance).font(.body.weight(.bold)).monospacedDigit().foregroundStyle(chanceColor)
                Text("bet \(Format.stake(bet.costCents.rounded()))").font(.footnote).foregroundStyle(Theme.muted)
            }
        }
        .padding(.vertical, 14)
        .frame(minHeight: 44)
        .overlay(alignment: .top) { Rectangle().fill(Theme.hairline).frame(height: 1) }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(Format.time(trade.openedAt)), \(name), open, \(chance)")
        .accessibilityValue(subtitle)
    }
}

struct BetRow: View {
    var trade: Trade
    var isMoneyMaker: Bool
    var kind: Analytics.HourKind?
    /// The live rule's name for a bet that isn't the money-maker's (Hourly70, Band55, ETH Mid50, ...).
    var ruleName: String? = nil
    /// The rule's dot colour; the money-maker's dot shows its hour type.
    var dot: Color? = nil

    private var name: String { isMoneyMaker ? (kind?.name ?? "") : ruleName ?? Analytics.fifteenName(trade) ?? (trade.isFifteenMin ? "15 min" : "Research") }

    var body: some View {
        HStack(spacing: 12) {
            Circle().fill(dot ?? kind.map(Theme.kindColor) ?? Theme.muted).frame(width: 10, height: 10).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                // Dec 15 (the owner: "look at this", a 5:45 PM row whose time and type wrapped into "5:4 / 5 / PM" and
                // "Ch / op / py" beside two tags): the time and type never wrap, and tags sit on their own line under them.
                HStack(spacing: 8) {
                    Text(Format.time(trade.openedAt)).font(.body.weight(.bold)).foregroundStyle(Theme.text)
                        .lineLimit(1).fixedSize()
                    Text(name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.light)
                        .lineLimit(1).fixedSize()
                }
                if hasTags {
                    HStack(spacing: 6) {
                        if isMoneyMaker && trade.raiseBy == "auto" {
                            Tag(text: "AUTO RAISE", fg: Theme.upText, bg: Theme.greenFill)
                        } else if isMoneyMaker && trade.isOneTap {
                            Tag(text: "RAISED BY TAP", fg: Theme.tapBlue, bg: Theme.infoFill)
                        }
                        if isMoneyMaker && trade.isMomentumTest {
                            Tag(text: (trade.momentumExtraCents ?? 0) <= 100 ? "+$1 TEST" : "$\(Int(((trade.momentumExtraCents ?? 0) / 100).rounded())) TEST", fg: Theme.waitText, bg: Theme.waitFill)
                        }
                        if isMoneyMaker && trade.isSoldEarly {
                            Tag(text: "SOLD EARLY", fg: Theme.waitText, bg: Theme.waitFill)
                        }
                    }
                }
                Text(subtitle).font(.footnote).foregroundStyle(Theme.muted).lineLimit(2)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 3) {
                Text(Format.money(trade.profitCents))
                    .font(.body.weight(.bold)).monospacedDigit()
                    .foregroundStyle(Theme.moneyText(trade.profitCents))
                Text("bet \(Format.stake(trade.costCents.rounded()))").font(.footnote).foregroundStyle(Theme.muted)
            }
        }
        .padding(.vertical, 14)
        .frame(minHeight: 44)
        .overlay(alignment: .top) { Rectangle().fill(Theme.hairline).frame(height: 1) }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(Format.time(trade.openedAt)), \(name), \(trade.won ? "won" : "lost") \(Format.money(trade.profitCents))")
        .accessibilityValue(subtitle)
    }

    private var subtitle: String { Self.subtitle(trade, isMoneyMaker: isMoneyMaker) }

    private var hasTags: Bool {
        isMoneyMaker && (trade.raiseBy == "auto" || trade.isOneTap || trade.isMomentumTest || trade.isSoldEarly)
    }

    static func subtitle(_ t: Trade, isMoneyMaker: Bool) -> String {
        var parts: [String] = []
        let fifteen = t.ticker.contains("15M-")
        if let k = t.strike, isMoneyMaker || !fifteen { parts.append("\(t.direction) \(Format.dollars0(k))") }
        else if fifteen {
            // "Bitcoin up", "ETH down": the coin from the ticker (KXETH15M-... -> ETH).
            let coin = t.ticker.hasPrefix("KXBTC15M-") ? "Bitcoin" : String(t.ticker.dropFirst(2).prefix { $0 != "1" })
            parts.append("\(coin) \((t.side == "up" || t.side == "yes") ? "up" : "down")")
        }
        else { parts.append(t.ticker) }
        if isMoneyMaker {
            let move = t.isMomentumTest ? t.momentumPct.map { String(format: " · Bitcoin %.2f%% our way", $0) } ?? "" : ""
            let sold = t.how != "sold" ? "" : t.soldAtCents.map { " · sold at \(Format.pct($0))" } ?? " · sold early"
            return parts.joined(separator: " ") + move + sold
        }
        parts.append("at \(Format.pct(t.boughtAtCents))")
        if t.how == "sold" { parts.append("sold early") }
        return parts.joined(separator: " · ")
    }

    /// What the search box matches: the time, the line and the price.
    static func searchText(_ t: Trade) -> String {
        "\(Format.time(t.openedAt)) \(subtitle(t, isMoneyMaker: true)) \(t.ticker)"
    }
}


/// Dec 16 (the owner: "paper trade [the skips] so we can assess if we should have skipped"): how the warning-sign skips
/// would have done, so the 2+ sign rule can be judged on its own record.
struct PaperSummary: Equatable {
    var settled = 0, won = 0, lost = 0, open = 0
    var netCents: Double = 0
    init?(_ hours: [SkippedHour]) {
        let ps = hours.compactMap(\.paper)
        guard !ps.isEmpty else { return nil }
        for p in ps {
            guard let r = p.result, let c = p.profitCents else { open += 1; continue }
            settled += 1; netCents += c
            if r == "won" { won += 1 } else { lost += 1 }
        }
    }
    var verdict: String {
        if settled == 0 { return "No paper results yet." }
        return netCents < 0 ? "Skipping saved \(Format.money(-netCents, signed: false)) so far."
            : netCents > 0 ? "Skipping cost \(Format.money(netCents, signed: false)) so far." : "Skipping made no difference so far."
    }
}

struct PaperSummaryCard: View {
    var p: PaperSummary
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("SKIPS ON PAPER").font(.caption.weight(.bold)).foregroundStyle(Theme.nowText)
            Text(p.verdict).font(.headline.weight(.bold)).foregroundStyle(Theme.text)
            Text("\(p.settled) warning-sign skip\(p.settled == 1 ? "" : "s") settled: \(p.won) would have won, \(p.lost) would have lost (\(Format.money(p.netCents)) before fees)" + (p.open > 0 ? " · \(p.open) waiting" : "") + ".")
                .font(.subheadline).foregroundStyle(Theme.light).fixedSize(horizontal: false, vertical: true)
            Text("Each skipped hour is bet on paper at the size the bot would have used.").font(.caption).foregroundStyle(Theme.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Theme.band, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Theme.hairline, lineWidth: 1))
        .accessibilityElement(children: .combine)
    }
}


/// Dec 16 (the owner: "try 15 min bets now just like you said at $0.25" and "label as \"15 min\""): the 15-minute Bitcoin
/// live test, $0.25 a bet, one per market, held to the close, until about 20 bets.
struct FifteenMinSection: View {
    var trades: [Trade]
    private var won: Int { trades.filter(\.won).count }
    private var net: Double { trades.reduce(0) { $0 + $1.profitCents } }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                Text(trades.isEmpty ? "No 15-minute bets yet" : "\(won) of \(trades.count) won · \(Format.money(net))")
                    .font(.title3.weight(.bold)).foregroundStyle(trades.isEmpty ? Theme.text : Theme.moneyText(net)).monospacedDigit()
                Text("Live 15-minute rules, each row named by its rule: Band55 (55–80%, 5–10 min left), Late60 (55–70%, 1–3 min left), Fav80 (81–85%, 7½–10 min left) and any paper rule the bot promoted at 2 wins. All held to the close. Earlier rows are past 15-minute tests.")
                    .font(.footnote).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.raised, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .padding(.horizontal, 20).padding(.top, 16)
            ForEach(trades) { t in BetRow(trade: t, isMoneyMaker: false, kind: nil) }
                .padding(.horizontal, 20).padding(.top, 8)
        }
    }
}
