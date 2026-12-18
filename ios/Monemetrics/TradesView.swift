import SwiftUI

/// History (Dec 9 PM PT redesign): every money-maker bet, newest first, grouped by day, with a filter by hour type.
struct BetsView: View {
    @Environment(AppModel.self) private var model
    @State private var filter: Analytics.HourKind? = nil
    /// Dec 13 (the owner: "a filter also showing skipped bets ... to the right of All"): the hours with no bet, and why.
    @State private var showSkipped = false
    /// Dec 14 (the owner): the momentum test's results, in place of the Paper tab.
    @State private var showMomentum = false
    @State private var showSold = false
    @State private var showFifteen = false

    private var all: [Trade] {
        model.trades
            .filter { Analytics.isMoneyMaker($0, series: model.series) }
            .sorted { $0.closedAt > $1.closedAt }
    }

    private func kind(_ t: Trade) -> Analytics.HourKind? {
        model.feed.map { Analytics.hourKind(widthPct: t.widthPct, rules: $0.rules) }.map { $0 == .none ? .other : $0 }
    }

    private var shown: [Trade] { filter.map { f in all.filter { kind($0) == f } } ?? all }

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
        let t = model.today
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("History").font(.largeTitle.weight(.heavy)).foregroundStyle(Theme.text).accessibilityAddTraits(.isHeader)
                    (Text("Today ").foregroundColor(Theme.muted)
                     + Text(Format.money(t.moneyMakerCents)).foregroundColor(Theme.moneyText(t.moneyMakerCents)).bold()
                     + Text(t.moneyMakerBets == 0 ? "" : " · \(t.moneyMakerWins) of \(t.moneyMakerBets) won").foregroundColor(Theme.muted))
                        .font(.subheadline).monospacedDigit()
                }
                .padding(.horizontal, 20).padding(.top, 16)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        chip("All", on: filter == nil && !showSkipped && !showMomentum && !showSold && !showFifteen) { filter = nil; showSkipped = false; showMomentum = false; showSold = false; showFifteen = false }
                        chip("Skipped", on: showSkipped) { filter = nil; showSkipped = true; showMomentum = false; showSold = false; showFifteen = false }
                        chip("15 min", on: showFifteen) { filter = nil; showSkipped = false; showMomentum = false; showSold = false; showFifteen = true }
                        chip("Momentum test", on: showMomentum) { filter = nil; showSkipped = false; showMomentum = true; showSold = false; showFifteen = false }
                        chip("Sold early", on: showSold) { filter = nil; showSkipped = false; showMomentum = false; showSold = true; showFifteen = false }
                        ForEach(filters, id: \.self) { k in chip(k.name, on: filter == k && !showSkipped && !showMomentum && !showSold && !showFifteen) { filter = k; showSkipped = false; showMomentum = false; showSold = false; showFifteen = false } }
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
                if shown.isEmpty {
                    Text(model.feed == nil ? "Loading…" : (filter == nil ? "No bets in the last 8 days." : "No \(filter!.name) bets in the last 8 days."))
                        .font(.subheadline).foregroundStyle(Theme.muted).padding(20)
                }
                ForEach(days, id: \.0) { day, trades in
                    dayHeader(day, trades).padding(.top, 20)
                    ForEach(trades) { t in
                        BetRow(trade: t, isMoneyMaker: true, kind: kind(t))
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

struct BetRow: View {
    var trade: Trade
    var isMoneyMaker: Bool
    var kind: Analytics.HourKind?

    var body: some View {
        HStack(spacing: 12) {
            Circle().fill(kind.map(Theme.kindColor) ?? Theme.muted).frame(width: 10, height: 10).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                // Dec 15 (the owner: "look at this", a 5:45 PM row whose time and type wrapped into "5:4 / 5 / PM" and
                // "Ch / op / py" beside two tags): the time and type never wrap, and tags sit on their own line under them.
                HStack(spacing: 8) {
                    Text(Format.time(trade.openedAt)).font(.body.weight(.bold)).foregroundStyle(Theme.text)
                        .lineLimit(1).fixedSize()
                    Text(isMoneyMaker ? (kind?.name ?? "") : Analytics.fifteenName(trade) ?? (trade.isFifteenMin ? "15 min" : "Research")).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.light)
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
        .accessibilityLabel("\(Format.time(trade.openedAt)), \(isMoneyMaker ? (kind?.name ?? "") : Analytics.fifteenName(trade) ?? (trade.isFifteenMin ? "15 min" : "Research")), \(trade.won ? "won" : "lost") \(Format.money(trade.profitCents))")
        .accessibilityValue(subtitle)
    }

    private var subtitle: String { Self.subtitle(trade, isMoneyMaker: isMoneyMaker) }

    private var hasTags: Bool {
        isMoneyMaker && (trade.raiseBy == "auto" || trade.isOneTap || trade.isMomentumTest || trade.isSoldEarly)
    }

    static func subtitle(_ t: Trade, isMoneyMaker: Bool) -> String {
        var parts: [String] = []
        if let k = t.strike, isMoneyMaker { parts.append("\(t.direction) \(Format.dollars0(k))") }
        else if t.isFifteenMin { parts.append((t.side == "up" || t.side == "yes") ? "Bitcoin up" : "Bitcoin down") }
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
                Text("Live 15-minute rules, each row named by its rule: Band55 (55–80%, 5–10 min left), Late60 (55–70%, 1–3 min left), Fav80 (81–85%, 7½–10 min left) and any paper rule the bot promoted at 3 wins. All held to the close. Earlier rows are past 15-minute tests.")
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
