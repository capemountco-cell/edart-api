import Charts
import SwiftUI

/// Dec 11 (the owner: "I've been withdrawing directly from the kalshi app ... omit it & in its place have paper trading tied
/// to this where we can change the amounts and simulate how much we'd be up ... same time of day ... same trade. So it would
/// only have above the fold experience but should say in red to the right 'Paper Trading'"). One screen, no scrolling:
/// the paper balance, its line, and the starting amount. Dec 11 PM (the owner: "it needs to be a clone"): each paper bet is
/// the same share of the paper balance as the real bet was of the real balance, so paper moves by the same % as real.
struct PaperView: View {
    @Environment(AppModel.self) private var model
    @AppStorage("paper.startCents") private var savedStartCents: Double = PaperSettings().startCents
    /// Dec 21, 2026 (the owner: "Our balance was adjusted so in paper it should auto adjust too"): Start with follows the
    /// real account until the owner types an amount; typing 0 goes back to following it.
    @AppStorage("paper.startAuto2") private var startAuto: Bool = true
    private var startCents: Double {
        if startAuto, let b = model.feed?.balanceCents, b > 0 { return b }
        return savedStartCents
    }
    /// Dec 19 (the owner: "it always should match what I'm getting but allow me to change that bet amount"): 0 = what
    /// real money bets on each rule; anything else = that flat amount on every bet.
    @AppStorage("paper.betCents") private var betCents: Double = 0
    @State private var range: Range = .hour
    /// When "From now" was last tapped: the live setup at the Start with amount from that moment.
    @AppStorage("paper.simFrom") private var simFrom: Double = 0

    /// Dec 17 (the owner: "You still haven't updated paper trading"): the skipped bets traded on paper; the copy of the real
    /// account stays one tap away. Dec 17 PM (the owner: "it needs to operate like live trading"): the tab opens on the
    /// test rules, each its own $3 paper account.
    enum Mode: String, CaseIterable, Identifiable {
        case rules = "Test rules", skips = "Skipped bets", copy = "Copy of real"
        var id: String { rawValue }
    }
    @State private var editing: Field?
    @State private var draft = ""

    /// Dec 19, 2026 (the owner: "what would right now be for an hour if I deposited $50"): from now on, the last hour,
    /// today, or 7 days.
    enum Range: String, CaseIterable, Identifiable {
        case now = "From now", hour = "Last hour", today = "Today", week = "7 days"
        var id: String { rawValue }
    }

    enum Field: String, Identifiable {
        case start = "Starting balance (0 = the real account)"
        case bet = "Bet per round (0 = same as real)"
        var id: String { rawValue }
    }

    private var settings: PaperSettings {
        var s = PaperSettings()
        s.startCents = startCents
        return s
    }

    /// Dec 19 (the owner: "copy of real can be integrated into paper trading so I can manually update the $ from $3 to any
    /// amount & skipped bets is already a part of the main app view, so let's also simplify the paper trading so it's
    /// similar to the main app too"): one scrolling screen, no tabs. The copy of real sits on top at the amount set in
    /// Start with; every test rule starts with that same amount and bets the same share of it as its $3 test does.
    /// Skipped bets are on the main app only.
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            PaperHeader(updated: model.feed?.generatedAt)
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    GoingLiveCard(rules: model.feed?.paperRules ?? [])
                    copyView
                    PaperRulesView(rules: model.feed?.paperRules ?? [], now: model.now, startCents: startCents, betCents: betCents)
                }
                .padding(.bottom, 24)
            }
            .scrollIndicators(.hidden)
        }
    }

    private var copyView: some View {
        let since = sinceDate
        let run = LiveSim.run(model.feed?.paperRules ?? [], since: since, startCents: startCents, betCents: betCents, now: model.now)
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) { startPill; betPill }.frame(maxWidth: .infinity).padding(.top, 14)
            summary(run).padding(.top, 12)
            chart(run, since: since).padding(.top, 14)
            HStack(spacing: 8) {
                ForEach(Range.allCases) { r in
                    let on = r == range
                    Button {
                        if r == .now { simFrom = model.now.timeIntervalSince1970 }
                        withAnimation(.snappy) { range = r }
                    } label: {
                        Text(r.rawValue).font(.subheadline.weight(.bold)).lineLimit(1)
                            .foregroundStyle(on ? Theme.upText : Theme.muted)
                            .padding(.horizontal, 11).frame(minHeight: 40)
                            .background(on ? Theme.greenFill : .clear, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
                Spacer()
            }
            .padding(.horizontal, 20).padding(.top, 6)
            betList(run).padding(.top, 14)
            Text(footnote).font(.caption).foregroundStyle(Theme.muted)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 20).padding(.top, 10)
        }
        .alert(editing?.rawValue ?? "", isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } })) {
            TextField("Dollars", text: $draft).keyboardType(editing == .bet ? .decimalPad : .numberPad)
            Button("Save") { save() }
            Button("Cancel", role: .cancel) { editing = nil }
        } message: {
            Text(editing == .bet ? "In dollars, like 5 or 0.25. 0 bets what real money bets." : "In dollars, whole numbers.")
        }
    }

    /// Dec 19: the bet every paper copy uses; "Same as real" until the owner sets an amount.
    private var betPill: some View {
        Button {
            draft = betCents > 0 ? String(format: betCents.truncatingRemainder(dividingBy: 100) == 0 ? "%.0f" : "%.2f", betCents / 100) : "0"
            editing = .bet
        } label: {
            HStack(spacing: 8) {
                Text("Bet").foregroundStyle(Theme.muted)
                Text(betCents > 0 ? Format.stake(betCents) : "Same as real").fontWeight(.bold).monospacedDigit().foregroundStyle(Theme.text)
                Image(systemName: "pencil").font(.caption).foregroundStyle(Theme.muted)
            }
            .font(.subheadline)
            .padding(.horizontal, 16).frame(minHeight: 44)
            .background(Theme.surface, in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Change the bet the paper copies use; 0 matches real money")
    }

    /// The one amount on the screen: the copy of real and every test rule start with it.
    private var startPill: some View {
        Button {
            draft = String(Int((startCents / 100).rounded()))
            editing = .start
        } label: {
            HStack(spacing: 8) {
                Text("Start with").foregroundStyle(Theme.muted)
                Text(Format.stake(startCents)).fontWeight(.bold).monospacedDigit().foregroundStyle(Theme.text)
                Image(systemName: "pencil").font(.caption).foregroundStyle(Theme.muted)
            }
            .font(.subheadline)
            .padding(.horizontal, 16).frame(minHeight: 44)
            .background(Theme.surface, in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityHint(startAuto ? "Follows the real account; tap to set your own amount" : "Your amount; type 0 to follow the real account")
    }

    private func summary(_ run: LiveSim.Run) -> some View {
        let p = run.profitCents
        let pct = run.startCents > 0 ? p / run.startCents * 100 : 0
        let lost = run.bets.count - run.wins
        let line = run.openCents > 0 ? "\(Format.money(run.openCents, signed: false)) in bets waiting on their round"
            : range == .now ? "Waiting for the next live bet" : "No live bets \(rangeWords)"
        return VStack(alignment: .center, spacing: 6) {
            Text("Live setup at \(Format.stake(startCents))").font(.footnote).foregroundStyle(Theme.muted)
            Text(Format.money(run.endCents, signed: false))
                .font(.system(size: 44, weight: .bold)).monospacedDigit().tracking(-1)
                .foregroundStyle(Theme.text).minimumScaleFactor(0.6).lineLimit(1)
            (Text("\(Format.money(p)) (\(pct >= 0 ? "+" : "−")\(String(format: "%.2f", abs(pct)))%) ").foregroundColor(Theme.moneyText(p))
             + Text(rangeWords).foregroundColor(Theme.muted))
                .font(.body.weight(.semibold)).monospacedDigit()
            if run.bets.isEmpty {
                Text(line).font(.footnote).foregroundStyle(Theme.muted)
            } else {
                HStack(spacing: 0) {
                    stat("\(run.wins) / \(run.bets.count)", "won", Theme.text)
                    Rectangle().fill(Theme.hairline).frame(width: 1, height: 36)
                    stat("\(lost)", "lost", lost > 0 ? Theme.downText : Theme.text)
                    Rectangle().fill(Theme.hairline).frame(width: 1, height: 36)
                    stat("\(streak(run))", best(run) > streak(run) ? "wins in a row · best \(best(run))" : "wins in a row", streak(run) > 0 ? Theme.upText : Theme.text)
                }
                .padding(.top, 10)
                if run.openCents > 0 { Text(line).font(.footnote).foregroundStyle(Theme.muted).padding(.top, 6) }
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 20)
        .accessibilityElement(children: .combine)
    }

    private func stat(_ value: String, _ label: String, _ color: Color) -> some View {
        VStack(spacing: 4) {
            Text(value).font(.title3.weight(.bold)).monospacedDigit().foregroundStyle(color)
            Text(label).font(.caption).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
    }

    private func streak(_ run: LiveSim.Run) -> Int {
        var n = 0
        for b in run.bets.reversed() { if b.won { n += 1 } else { break } }
        return n
    }

    private func best(_ run: LiveSim.Run) -> Int {
        var b = 0, n = 0
        for x in run.bets { n = x.won ? n + 1 : 0; b = max(b, n) }
        return b
    }

    private func chart(_ run: LiveSim.Run, since: Date) -> some View {
        let pts = run.points(from: since)
        let color = run.profitCents >= 0 ? Theme.upText : Theme.downText
        let lo = (pts.map(\.cents).min() ?? run.startCents) / 100
        let hi = (pts.map(\.cents).max() ?? run.startCents) / 100
        let pad = max((hi - lo) * 0.15, 1)
        return Chart {
            RuleMark(y: .value("Start", run.startCents / 100))
                .foregroundStyle(Theme.hairline)
                .lineStyle(StrokeStyle(lineWidth: 1, dash: [2, 4]))
            ForEach(pts) { p in
                LineMark(x: .value("Time", p.date), y: .value("Balance", p.cents / 100))
                    .foregroundStyle(color)
                    .lineStyle(StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
            }
            if let last = pts.last {
                PointMark(x: .value("Time", last.date), y: .value("Balance", last.cents / 100)).foregroundStyle(color).symbolSize(60)
            }
        }
        .chartYScale(domain: (lo - pad)...(hi + pad))
        .chartXAxis(.hidden)
        .chartYAxis(.hidden)
        .frame(height: 120)
        .accessibilityLabel("Paper balance")
    }

    private var amounts: some View {
        VStack(spacing: 0) {
            amountRow(.start, startCents)
            HStack {
                Text("Each bet").foregroundStyle(Theme.light)
                Spacer()
                Text(betCents > 0 ? Format.stake(betCents) : "Same as real").foregroundStyle(Theme.muted)
            }
            .font(.subheadline).padding(.vertical, 10)
        }
        .padding(.horizontal, 16)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .padding(.horizontal, 20)
    }

    private func amountRow(_ f: Field, _ cents: Double) -> some View {
        Button {
            draft = String(Int((cents / 100).rounded()))
            editing = f
        } label: {
            HStack {
                Text(label(f)).foregroundStyle(Theme.light)
                Spacer()
                Text(Format.stake(cents)).font(.subheadline.weight(.bold)).monospacedDigit().foregroundStyle(Theme.text)
                Image(systemName: "pencil").font(.caption).foregroundStyle(Theme.muted)
            }
            .font(.subheadline).padding(.vertical, 10)
            .overlay(alignment: .bottom) { Rectangle().fill(Theme.hairline).frame(height: 1) }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Change the amount")
    }

    private func label(_ f: Field) -> String {
        switch f {
        case .start: return "Start with"
        case .bet: return "Bet per round"
        }
    }

    private var sinceDate: Date {
        switch range {
        case .now: return simFrom > 0 ? Date(timeIntervalSince1970: simFrom) : model.now
        case .hour: return model.now.addingTimeInterval(-3600)
        case .today: return Analytics.startOfDay(model.now)
        case .week: return model.now.addingTimeInterval(-7 * 86_400)
        }
    }

    private var rangeWords: String {
        switch range {
        case .now: return "since \(Format.time(sinceDate))"
        case .hour: return "last hour"
        case .today: return "today"
        case .week: return "7 days"
        }
    }

    /// The newest live bets of the simulation: when the round closed, the rule, the side and price, and the result.
    @ViewBuilder private func betList(_ run: LiveSim.Run) -> some View {
        if !run.bets.isEmpty {
            VStack(spacing: 0) {
                ForEach(run.bets.suffix(8).reversed()) { b in
                    HStack(spacing: 10) {
                        Text(Format.time(b.closeTime)).font(.caption.weight(.semibold)).monospacedDigit().foregroundStyle(Theme.muted)
                            .frame(width: 62, alignment: .leading)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(b.rule).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text).lineLimit(1)
                            Text("\(b.label) · \(Format.money(b.costCents, signed: false)) bet").font(.caption).foregroundStyle(Theme.muted).lineLimit(1)
                        }
                        Spacer(minLength: 8)
                        Text(Format.money(b.profitCents)).font(.subheadline.weight(.bold)).monospacedDigit()
                            .foregroundStyle(Theme.moneyText(b.profitCents))
                    }
                    .padding(.vertical, 9)
                    .overlay(alignment: .bottom) { Rectangle().fill(Theme.hairline).frame(height: 1) }
                    .accessibilityElement(children: .combine)
                }
            }
            .padding(.horizontal, 16)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .padding(.horizontal, 20)
        }
    }

    private var footnote: String {
        "What real money bets now, run on the amount in Start with (\(startAuto ? "the real account, updated as it changes; type 0 to follow it again" : "your amount; type 0 to follow the real account")): Hour fav in its 4 PM and 2 AM windows at \(betCents > 0 ? Format.stake(betCents) : "$15") ($50 day stop), and HYPE Late50 at \(betCents > 0 ? Format.stake(betCents) : "$0.25") ($3 day stop) while its last 15 paper bets are ahead\(betCents > 0 ? " (your bet amount; real money bets Hour fav $15 and HYPE Late50 $0.25)" : ""). Kalshi's fee included. Not replayed: the line checks at the moment of buying, and order fills. The other rules are paper only."
    }

    private func save() {
        defer { editing = nil }
        guard let f = editing else { return }
        if f == .bet {
            guard let d = Double(draft.filter { $0.isNumber || $0 == "." }), d >= 0 else { return }
            betCents = (min(d, 100_000) * 100).rounded()
            return
        }
        guard let d = Double(draft.filter(\.isNumber)) else { return }
        if d <= 0 { startAuto = true; return }
        savedStartCents = min(d, 1_000_000) * 100
        startAuto = false
    }
}

/// The skip rule on paper: every bet with 2+ warning signs, before the rule (placed for real, replayed at $25) and since
/// (skipped by the bot, bet on paper at the size it would have used).
struct SkipsOnPaper: View {
    var ledger: SkipLedger

    var body: some View {
        let all = ledger.tally(live: nil), before = ledger.tally(live: false), since = ledger.tally(live: true)
        let saved = ledger.savedCents
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(Format.money(abs(saved), signed: false))
                        .font(.system(size: 44, weight: .bold)).monospacedDigit().tracking(-1)
                        .foregroundStyle(Theme.text).minimumScaleFactor(0.6).lineLimit(1)
                    Text(saved >= 0 ? "saved by skipping" : "lost by skipping")
                        .font(.body.weight(.semibold)).foregroundStyle(saved >= 0 ? Theme.upText : Theme.downText)
                    Text("\(all.bets) bets with 2+ warning signs · \(all.won) won · \(all.lost) lost" + (all.open > 0 ? " · \(all.open) waiting" : ""))
                        .font(.footnote).foregroundStyle(Theme.muted)
                }
                .padding(.horizontal, 20).padding(.top, 14)
                .accessibilityElement(children: .combine)
                chart.padding(.top, 14)
                Text(verdict(all)).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.light)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 20).padding(.top, 10)
                HStack(spacing: 10) {
                    tile("Before the rule", "Nov 29 – Dec 16, $25 each", before)
                    tile("Since the rule", "Skipped, bet on paper", since)
                }
                .padding(.horizontal, 20).padding(.top, 14)
                let live = ledger.entries.filter(\.live).reversed()
                if !live.isEmpty {
                    Text("SKIPPED HOURS").font(.caption.weight(.bold)).foregroundStyle(Theme.muted)
                        .padding(.horizontal, 20).padding(.top, 18)
                    VStack(spacing: 0) {
                        ForEach(Array(live)) { e in row(e) }
                    }
                    .padding(.horizontal, 16)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .padding(.horizontal, 20).padding(.top, 8)
                }
                Text("Since Dec 16 at 1 PM the bot skips an hour with 2 or more warning signs (weak hour, Bitcoin jumping toward the line, a line close for the width) and bets it on paper at the size it would have used. Kalshi's result settles it, before fees. The earlier bets were placed for real before the rule; they count at $25 each so every hour weighs the same.")
                    .font(.caption).foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 20).padding(.top, 14).padding(.bottom, 24)
            }
        }
    }

    private func verdict(_ t: SkipLedger.Tally) -> String {
        guard t.bets > 0 else { return "No results yet." }
        let rate = Double(t.won) / Double(t.bets) * 100
        let need = ledger.averagePrice
        return "These bets won \(Format.pct(rate)) of the time; at an average price of \(Format.pct(need)) they need more than that to pay. "
            + (rate > need + 1 ? "Skipping is costing money: worth loosening the rule." : "Skipping is the right call so far.")
    }

    private var chart: some View {
        let pts = ledger.points
        let color = ledger.savedCents >= 0 ? Theme.upText : Theme.downText
        let lo = min(pts.map(\.cents).min() ?? 0, 0) / 100, hi = max(pts.map(\.cents).max() ?? 0, 0) / 100
        let pad = max((hi - lo) * 0.15, 1)
        return Chart {
            RuleMark(y: .value("Even", 0)).foregroundStyle(Theme.hairline).lineStyle(StrokeStyle(lineWidth: 1, dash: [2, 4]))
            ForEach(pts) { p in
                LineMark(x: .value("Time", p.date), y: .value("Saved", p.cents / 100))
                    .foregroundStyle(color).lineStyle(StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
            }
            if let last = pts.last {
                PointMark(x: .value("Time", last.date), y: .value("Saved", last.cents / 100)).foregroundStyle(color).symbolSize(60)
            }
        }
        .chartYScale(domain: (lo - pad)...(hi + pad))
        .chartXAxis(.hidden).chartYAxis(.hidden)
        .frame(height: 110)
        .accessibilityLabel("Money saved by skipping, over time")
    }

    private func tile(_ title: String, _ sub: String, _ t: SkipLedger.Tally) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.caption.weight(.bold)).foregroundStyle(Theme.muted)
            Text(t.bets + t.open == 0 ? "None yet" : "\(t.won) won · \(t.lost) lost")
                .font(.headline.weight(.bold)).foregroundStyle(Theme.text)
            if t.bets > 0 {
                Text(t.netCents <= 0 ? "Saved \(Format.money(-t.netCents, signed: false))" : "Cost \(Format.money(t.netCents, signed: false))")
                    .font(.subheadline.weight(.semibold)).foregroundStyle(t.netCents <= 0 ? Theme.upText : Theme.downText)
            }
            if t.open > 0 { Text("\(t.open) waiting").font(.caption).foregroundStyle(Theme.waitText) }
            Text(sub).font(.caption).foregroundStyle(Theme.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private func row(_ e: SkipLedger.Entry) -> some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(Format.dayTime(e.date)).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                Text("\(e.line) at \(Format.pct(e.priceCents)) · \(Format.stake(e.stakeCents))").font(.caption).foregroundStyle(Theme.muted)
            }
            Spacer()
            if let w = e.won, let c = e.profitCents {
                Text(w ? "Would have won \(Format.money(c, signed: false))" : "Would have lost \(Format.money(-c, signed: false))")
                    .font(.caption.weight(.bold)).foregroundStyle(w ? Theme.downText : Theme.upText)
            } else {
                Text("Waiting").font(.caption.weight(.bold)).foregroundStyle(Theme.waitText)
            }
        }
        .padding(.vertical, 10)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.hairline).frame(height: 1) }
        .accessibilityElement(children: .combine)
    }
}

/// Dec 17 (the owner: "Redesign all of this to be more like the current live trading"): the same pinned header as the
/// live tabs, with a red PAPER badge in place of Live.
struct PaperHeader: View {
    var updated: Date?

    var body: some View {
        HStack(spacing: 10) {
            Text("M")
                .font(.subheadline.weight(.bold)).foregroundStyle(Theme.text)
                .frame(width: 30, height: 30)
                .background(Theme.nowRing, in: Circle())
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                Text("Paper trading").font(.headline).foregroundStyle(Theme.text)
                Text(updated.map { "Updated \(Format.time($0)) · Las Vegas" } ?? "Connecting…")
                    .font(.caption).foregroundStyle(Theme.muted).lineLimit(1)
            }
            Spacer(minLength: 8)
            Text("PAPER").font(.caption.weight(.bold)).tracking(0.4)
                .foregroundStyle(Color(red: 1.0, green: 0.541, blue: 0.541))
                .padding(.horizontal, 10).padding(.vertical, 6)
                .background(Color(red: 0.227, green: 0.078, blue: 0.086), in: Capsule())
        }
        .padding(.horizontal, 20)
        .frame(height: 52)
        .frame(maxWidth: .infinity)
        .overlay(alignment: .bottom) { Rectangle().fill(Color.white.opacity(0.08)).frame(height: 0.5) }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// Dec 17 (the owner: "update the paper trading app side ... it needs to operate like live trading", then "Redesign all of
/// this to be more like the current live trading"): laid out like the Hour types tab. A Today card for the chosen rule, a
/// yellow This round card for its open paper bet, a table of the rules (tap one to show it), and its bets.
struct PaperRulesView: View {
    var rules: [PaperRule]
    var now: Date
    /// Dec 19: the amount set in Start with. Each rule's $3 test is shown at this start, every bet the same share.
    var startCents: Double = 300
    /// Dec 19 (the owner: "Make this card bet a flat $5 ... allow me to change that bet amount"): every paper bet at a flat
    /// amount, real money's own unless the owner set one; a bet's profit scales with its stake (fee rounding aside).
    var betCents: Double = 0
    private func bet(_ r: PaperRule) -> Double { LiveSim.betCents(r.id, override: betCents) }
    private func flat(_ b: PaperRule.Bet, _ r: PaperRule) -> Double { b.stakeCents > 0 ? (b.profitCents ?? 0) * bet(r) / b.stakeCents : 0 }
    private func balance(_ r: PaperRule) -> Double { startCents + r.bets.filter { $0.result != nil }.reduce(0) { $0 + flat($1, r) } }
    @AppStorage("paper.rule") private var pick: String = "looser"

    /// Dec 18 (the owner: "only show the positive results hide everything else & hide the coins that are live trading real
    /// money"): the table lists only paper accounts that are ahead of their $3 start and not betting real money now (not
    /// promoted-and-live, and not Band55, Late60, Fav80 or Hourly70, which are live tests). A paused rule is back on paper, so it shows.
    static let liveIds: Set<String> = ["band55", "late60", "fav80", "hourly70"]
    private var shown: [PaperRule] {
        rules.filter { $0.balanceCents > $0.startCents && $0.liveSince == nil && !Self.liveIds.contains($0.id) }
    }

    var body: some View {
        if rules.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text("Waiting for the paper accounts").font(.headline).foregroundStyle(Theme.text)
                Text("Pull to refresh in a moment. The paper rules come from the server with the rest of the feed.")
                    .font(.subheadline).foregroundStyle(Theme.muted)
            }
            .padding(20)
        } else {
            let r = shown.first { $0.id == pick } ?? shown.first ?? rules.first { $0.id == pick } ?? rules[0]
                VStack(alignment: .leading, spacing: 12) {
                    todayCard(r)
                    if let e = PaperEdge(r) { edgeCard(r, e) }
                    roundCard(r)
                    table(r)
                    list(r)
                    Text("Paper only: no real money. Settled with Kalshi's results.")
                        .font(.caption).foregroundStyle(Theme.muted).padding(.horizontal, 4)
                }
                .padding(.horizontal, 16).padding(.top, 18)
        }
    }

    // MARK: Today

    private func today(_ r: PaperRule) -> [PaperRule.Bet] {
        let start = Analytics.startOfDay(now)
        return r.bets.filter { $0.result != nil && $0.closeTime >= start }
    }

    private func todayCard(_ r: PaperRule) -> some View {
        let t = today(r)
        let p = t.reduce(0) { $0 + flat($1, r) }
        let won = t.filter { $0.result == "won" }.count
        let line = t.isEmpty ? "No bets yet today" : "\(won) won · \(t.count - won) lost · \(Format.money(balance(r), signed: false)) of \(Format.money(startCents, signed: false))"
        return HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Today · \(r.name)").font(.footnote.weight(.medium)).foregroundStyle(Theme.muted)
                Text(t.isEmpty ? "$0.00" : Format.money(p))
                    .font(.system(size: 32, weight: .bold)).monospacedDigit()
                    .foregroundStyle(t.isEmpty ? Theme.muted : Theme.moneyText(p))
                    .minimumScaleFactor(0.6).lineLimit(1)
                    .contentTransition(.numericText())
                Text(line).font(.footnote.monospacedDigit()).foregroundStyle(Theme.muted).lineLimit(1).minimumScaleFactor(0.8)
            }
            Spacer(minLength: 0)
            dayChart(t).frame(width: 112)
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private struct Pt: Identifiable { var i: Int; var cents: Double; var id: Int { i } }

    private func dayChart(_ t: [PaperRule.Bet]) -> some View {
        var run = 0.0
        var pts = [Pt(i: 0, cents: 0)]
        for b in t.reversed() { run += b.profitCents ?? 0; pts.append(Pt(i: pts.count, cents: run)) }
        let color = run >= 0 ? Theme.win : Theme.loss
        return Chart {
            RuleMark(y: .value("Even", 0))
                .foregroundStyle(Theme.muted.opacity(0.3))
                .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
            ForEach(pts) { p in
                LineMark(x: .value("Bet", p.i), y: .value("Profit", p.cents / 100))
                    .foregroundStyle(color)
                    .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                    .interpolationMethod(.monotone)
            }
        }
        .chartXScale(domain: 0...max(1, pts.count - 1))
        .chartYAxis(.hidden).chartXAxis(.hidden)
        .frame(height: 48)
        .accessibilityLabel("Paper profit through today")
    }

    // MARK: Wins vs break-even

    /// Dec 19 (the owner: "I should visually know it's at 88.5% and needs to be at 89% in order to just break even"): the
    /// rule's win rate against the win rate its own prices need to break even after Kalshi's fee, on one bar.
    private func edgeCard(_ r: PaperRule, _ e: PaperEdge) -> some View {
        let ahead = e.winPct >= e.breakEvenPct
        let color = ahead ? Theme.win : Theme.loss
        let gap = abs(e.winPct - e.breakEvenPct)
        let stake = bet(r)
        let goal = r.startCents + 100
        let toGo = max(0, goal - r.balanceCents)
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Wins vs break-even · \(r.name)").font(.footnote.weight(.medium)).foregroundStyle(Theme.muted).lineLimit(1)
                Spacer()
                Text(ahead ? "ABOVE" : "BELOW")
                    .font(.caption2.weight(.heavy)).tracking(0.5)
                    .foregroundStyle(ahead ? Theme.upText : Theme.downText)
                    .padding(.horizontal, 7).padding(.vertical, 3)
                    .background(color.opacity(0.18), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            }
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(Format.pct1(e.winPct)).font(.system(size: 32, weight: .bold)).monospacedDigit().foregroundStyle(ahead ? Theme.upText : Theme.downText)
                Text("won · needs \(Format.pct1(e.breakEvenPct))").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
            }
            EdgeBar(win: e.winPct, breakEven: e.breakEvenPct).frame(height: 44)
            Text(gap < 0.05 ? "Right at break-even." : "\(String(format: "%.1f", gap)) points \(ahead ? "above" : "short of") break-even.")
                .font(.subheadline.weight(.semibold)).foregroundStyle(ahead ? Theme.upText : Theme.downText)
            Text("\(e.won) of \(e.settled) won. At about \(Format.pct(e.avgPrice)) a \(Format.stake(stake)) bet wins +\(Format.money(e.winPer1 * stake, signed: false)) and loses −\(Format.money(e.lossPer1 * stake, signed: false)), so it must win \(Format.pct1(e.breakEvenPct)) of bets just to stay even.")
                .font(.caption).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            if r.liveSince == nil {
                Text(toGo > 0 ? "Goes live when its $3 test reaches \(Format.money(goal, signed: false)) ($1 ahead): \(Format.money(toGo, signed: false)) to go." : "Ahead enough to go live once its newest round is a win.")
                    .font(.caption.weight(.medium)).foregroundStyle(Theme.text.opacity(0.8)).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    // MARK: This round (yellow = now, as on the live tabs)

    private func roundCard(_ r: PaperRule) -> some View {
        let faint = Color.white.opacity(0.72)
        let o = r.open
        let mins = o.map { max(0, Int(ceil($0.closeTime.timeIntervalSince(now) / 60))) }
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(o.map { "THIS ROUND · \(Format.time($0.closeTime))" } ?? "THIS ROUND")
                    .font(.caption.weight(.heavy)).tracking(0.6)
                    .foregroundStyle(Color(red: 0.169, green: 0.129, blue: 0.0))
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(Theme.nowRing, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                Spacer()
                Text(o == nil ? "No paper bet open" : "1 paper bet open").font(.footnote).foregroundStyle(faint)
            }
            if let o {
                HStack(alignment: .bottom) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Paper bet").font(.footnote).foregroundStyle(faint)
                        Text(o.label).font(.system(size: 26, weight: .bold)).lineLimit(1).minimumScaleFactor(0.6)
                        Text((mins ?? 0) > 0 ? "\(mins ?? 0) min left" : "Waiting for the result").font(.footnote).foregroundStyle(faint)
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) {
                        Text("If it wins").font(.footnote).foregroundStyle(faint)
                        Text(Format.money(o.stakeCents > 0 ? payout(o) * bet(r) / o.stakeCents : 0)).font(.system(size: 26, weight: .bold)).monospacedDigit().foregroundStyle(Theme.upText)
                        Text("bet \(Format.stake(bet(r)))").font(.footnote).foregroundStyle(faint)
                    }
                }
            } else {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Waiting for a price in range").font(.system(size: 22, weight: .bold))
                    Text(r.what).font(.footnote).foregroundStyle(faint)
                }
            }
            HStack(spacing: 8) {
                RoundedRectangle(cornerRadius: 3).fill(r.wins + r.losses == 0 ? Theme.muted : (r.balanceCents >= r.startCents ? Theme.win : Theme.loss)).frame(width: 10, height: 10)
                Text("\(r.name) · \(record(r))").font(.subheadline).lineLimit(1).minimumScaleFactor(0.85)
                Spacer(minLength: 4)
                Text("Paper").font(.caption.weight(.bold))
                    .foregroundStyle(Color(red: 0.498, green: 0.878, blue: 0.651))
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(Color(red: 0.090, green: 0.239, blue: 0.153), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            }
            .padding(.horizontal, 10).padding(.vertical, 8)
            .background(Color.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 14).padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.ink, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Theme.nowRing, lineWidth: 3).padding(-3))
        .padding(3)
        .accessibilityElement(children: .combine)
    }

    private func record(_ r: PaperRule) -> String {
        let n = r.wins + r.losses
        if r.bust { return "out of money" }
        return n == 0 ? "no bets yet" : "won \(r.wins) of \(n)"
    }

    /// What the open bet makes if it wins: contracts x (100 - price) less Kalshi's fee, as the server settles it.
    private func payout(_ b: PaperRule.Bet) -> Double {
        guard b.priceCents > 0 else { return 0 }
        let c = (b.stakeCents / b.priceCents * 100).rounded(.down) / 100
        let p = b.priceCents / 100
        let fee = (7 * c * p * (1 - p) - 1e-9).rounded(.up)
        return c * (100 - b.priceCents) - fee
    }

    // MARK: The rules table

    private func table(_ sel: PaperRule) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
                Text("PAPER RULE").frame(maxWidth: .infinity, alignment: .leading)
                Text("BALANCE").frame(width: 62, alignment: .trailing)
                Text("TODAY").frame(width: 60, alignment: .trailing)
                Text("RECORD").frame(width: 52, alignment: .trailing)
            }
            .font(.caption2.weight(.semibold)).tracking(0.3).foregroundStyle(Theme.muted)
            .padding(.horizontal, 10).padding(.bottom, 4)
            if shown.isEmpty {
                Text("No paper account is ahead right now (live ones are hidden).")
                    .font(.subheadline).foregroundStyle(Theme.muted).padding(.horizontal, 10).padding(.vertical, 8)
            }
            ForEach(shown) { r in
                let on = r.id == sel.id
                let t = today(r)
                let p = t.reduce(0) { $0 + flat($1, r) }
                let played = r.wins + r.losses > 0
                Button { withAnimation(.snappy) { pick = r.id } } label: {
                    HStack(spacing: 6) {
                        HStack(spacing: 8) {
                            RoundedRectangle(cornerRadius: 3).fill(played ? (r.balanceCents >= r.startCents ? Theme.win : Theme.loss) : Theme.surface2).frame(width: 10, height: 10)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(r.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text).lineLimit(1)
                                Text(on ? "Showing · \(short(r))" : short(r))
                                    .font(.caption.weight(on ? .semibold : .regular))
                                    .foregroundStyle(on ? Theme.nowText : Theme.muted)
                                    .lineLimit(1).minimumScaleFactor(0.8)
                                if let e = PaperEdge(r) {
                                    HStack(spacing: 6) {
                                        MiniEdge(win: e.winPct, breakEven: e.breakEvenPct).frame(width: 54, height: 6)
                                        Text("\(Format.pct1(e.winPct)) / \(Format.pct1(e.breakEvenPct))")
                                            .font(.caption2.weight(.semibold)).monospacedDigit()
                                            .foregroundStyle(e.winPct >= e.breakEvenPct ? Theme.upText : Theme.downText)
                                            .lineLimit(1).minimumScaleFactor(0.7)
                                    }
                                    .accessibilityLabel("Won \(Format.pct1(e.winPct)), break-even \(Format.pct1(e.breakEvenPct))")
                                }
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Text(Format.money(balance(r), signed: false))
                            .font(.subheadline.weight(.semibold)).monospacedDigit().foregroundStyle(Theme.text)
                            .lineLimit(1).minimumScaleFactor(0.6)
                            .frame(width: 62, alignment: .trailing)
                        Text(t.isEmpty ? "—" : Format.money(p))
                            .font(.subheadline.weight(.bold)).monospacedDigit()
                            .foregroundStyle(t.isEmpty ? Theme.muted : Theme.moneyText(p))
                            .lineLimit(1).minimumScaleFactor(0.7)
                            .frame(width: 60, alignment: .trailing)
                        Text("\(r.wins)–\(r.losses)")
                            .font(.caption.weight(.bold)).monospacedDigit()
                            .foregroundStyle(played && r.balanceCents >= r.startCents ? Theme.upText : Theme.text.opacity(0.7))
                            .padding(.horizontal, 8).padding(.vertical, 3)
                            .background(played && r.balanceCents >= r.startCents ? Theme.upFill : Theme.soft, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                            .frame(width: 52, alignment: .trailing)
                    }
                    .padding(.horizontal, 10).padding(.vertical, 7)
                    .frame(minHeight: 44)
                    .background(on ? Theme.nowFill : .clear, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(on ? Theme.nowRing : .clear, lineWidth: 2))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(on ? .isSelected : [])
                .accessibilityHint(r.what)
            }
            Text("Only paper accounts that are ahead and not live with real money. Each starts with \(Format.stake(startCents)) and bets \(betCents > 0 ? Format.stake(betCents) : "what real money bets ($5)") every round. Today is since midnight, after Kalshi's fee. Under each name: won % / the win % its prices need to break even.")
                .font(.caption2).foregroundStyle(Theme.muted).padding(.horizontal, 10).padding(.top, 4)
        }
        .padding(.horizontal, 6).padding(.vertical, 10)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private func short(_ r: PaperRule) -> String {
        switch r.id {
        case "looser": return "65–72%, 5–10 min"
        case "fav72": return "72–79%, 9 min left"
        case "hourly70": return ":30, nearest 70%"
        case "strict": return "Bot's own rule"
        default: return r.what
        }
    }

    // MARK: Bets

    @ViewBuilder private func list(_ r: PaperRule) -> some View {
        let t = today(r)
        let shown = t.isEmpty ? Array(r.bets.filter { $0.result != nil }.prefix(10)) : t
        if !shown.isEmpty {
            HStack(alignment: .firstTextBaseline) {
                Text(t.isEmpty ? "Recent paper bets" : "Today's paper bets").font(.headline).foregroundStyle(Theme.text)
                Spacer()
                Text(r.name).font(.footnote).foregroundStyle(Theme.muted)
            }
            .padding(.horizontal, 4).padding(.top, 6)
            VStack(spacing: 0) {
                ForEach(shown) { b in
                    let c = flat(b, r)
                    let won = b.result == "won"
                    HStack(spacing: 10) {
                        RoundedRectangle(cornerRadius: 3).fill(won ? Theme.win : Theme.loss).frame(width: 10, height: 10)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(t.isEmpty ? Format.dayTime(b.closeTime) : Format.time(b.closeTime))
                                .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                            Text("\(b.label) · bet \(Format.stake(bet(r)))").font(.caption).foregroundStyle(Theme.muted)
                        }
                        Spacer()
                        Text(Format.money(c)).font(.subheadline.weight(.bold)).monospacedDigit().foregroundStyle(Theme.moneyText(c))
                    }
                    .padding(.vertical, 10)
                    .overlay(alignment: .bottom) { Rectangle().fill(Theme.hairline).frame(height: 1) }
                    .accessibilityElement(children: .combine)
                }
            }
            .padding(.horizontal, 16)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
    }
}


/// A paper rule's win rate and the win rate its own prices need to break even (Dec 19, 2026). Per $1 bet: a win pays W (its
/// settled wins' average, after Kalshi's fee), a loss costs L (its settled losses' average, about $1); break-even is
/// L / (W + L). With no win or no loss yet, W or L comes from its average price.
struct PaperEdge {
    let won: Int
    let settled: Int
    let winPct: Double
    let breakEvenPct: Double
    let winPer1: Double
    let lossPer1: Double
    let avgPrice: Double

    init?(_ r: PaperRule) {
        let s = r.bets.filter { ($0.result == "won" || $0.result == "lost") && $0.stakeCents > 0 && $0.profitCents != nil }
        guard !s.isEmpty else { return nil }
        let wins = s.filter { $0.result == "won" }
        let losses = s.filter { $0.result == "lost" }
        let avgP = s.map(\.priceCents).reduce(0, +) / Double(s.count)
        let byPrice = avgP > 0 && avgP < 100 ? (100 - avgP) / avgP - 0.07 * (1 - avgP / 100) : 0
        let w = wins.isEmpty ? byPrice : wins.map { ($0.profitCents ?? 0) / $0.stakeCents }.reduce(0, +) / Double(wins.count)
        let l = losses.isEmpty ? 1 : losses.map { -($0.profitCents ?? 0) / $0.stakeCents }.reduce(0, +) / Double(losses.count)
        guard w > 0, l > 0 else { return nil }
        won = wins.count
        settled = s.count
        winPct = Double(wins.count) / Double(s.count) * 100
        breakEvenPct = l / (w + l) * 100
        winPer1 = w
        lossPer1 = l
        avgPrice = avgP
    }
}

/// The win-rate bar: the fill is the win rate (green above break-even, red below), the white tick is break-even.
struct EdgeBar: View {
    var win: Double
    var breakEven: Double

    private var range: (Double, Double) {
        let lo = max(0, (min(win, breakEven) - 8) / 5).rounded(.down) * 5
        let hi = min(100, ((max(win, breakEven) + 4) / 5).rounded(.up) * 5)
        return (lo, max(hi, lo + 5))
    }

    var body: some View {
        let (lo, hi) = range
        let ahead = win >= breakEven
        GeometryReader { g in
            let x = { (v: Double) in CGFloat((min(max(v, lo), hi) - lo) / (hi - lo)) * g.size.width }
            ZStack(alignment: .topLeading) {
                Capsule().fill(Theme.surface2).frame(height: 12).offset(y: 6)
                Capsule().fill(ahead ? Theme.win : Theme.loss).frame(width: max(12, x(win)), height: 12).offset(y: 6)
                RoundedRectangle(cornerRadius: 1).fill(Theme.text).frame(width: 3, height: 24).offset(x: x(breakEven) - 1.5, y: 0)
                Text("break-even \(Format.pct1(breakEven))")
                    .font(.caption2.weight(.semibold)).foregroundStyle(Theme.text)
                    .fixedSize()
                    .offset(x: min(max(0, x(breakEven) - 44), g.size.width - 92), y: 27)
                Text(Format.pct(lo)).font(.caption2).foregroundStyle(Theme.muted).offset(y: 27).opacity(x(breakEven) > 60 ? 1 : 0)
                Text(Format.pct(hi)).font(.caption2).foregroundStyle(Theme.muted).frame(width: g.size.width, alignment: .trailing).offset(y: 27)
                    .opacity(x(breakEven) < g.size.width - 100 ? 1 : 0)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Won \(Format.pct1(win)), break-even \(Format.pct1(breakEven))")
    }
}

/// The table's small version: same scale idea, no labels.
struct MiniEdge: View {
    var win: Double
    var breakEven: Double

    var body: some View {
        let lo = max(0, min(win, breakEven) - 10), hi = min(100, max(win, breakEven) + 5)
        GeometryReader { g in
            let x = { (v: Double) in CGFloat((min(max(v, lo), hi) - lo) / max(1, hi - lo)) * g.size.width }
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.surface2)
                Capsule().fill(win >= breakEven ? Theme.win : Theme.loss).frame(width: max(6, x(win)))
                Rectangle().fill(Theme.text).frame(width: 2, height: g.size.height + 4).offset(x: x(breakEven) - 1)
            }
        }
    }
}
