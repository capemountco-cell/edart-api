import Charts
import SwiftUI

/// Dec 11 (the owner: "I've been withdrawing directly from the kalshi app ... omit it & in its place have paper trading tied
/// to this where we can change the amounts and simulate how much we'd be up ... same time of day ... same trade. So it would
/// only have above the fold experience but should say in red to the right 'Paper Trading'"). One screen, no scrolling:
/// the paper balance, its line, and the starting amount. Dec 11 PM (the owner: "it needs to be a clone"): each paper bet is
/// the same share of the paper balance as the real bet was of the real balance, so paper moves by the same % as real.
struct PaperView: View {
    @Environment(AppModel.self) private var model
    @AppStorage("paper.startCents") private var startCents: Double = PaperSettings().startCents
    @State private var range: Range = .today
    @AppStorage("paper.mode") private var mode: Mode = .skips

    /// Dec 17 (the owner: "You still haven't updated paper trading"): the tab opens on the skipped bets traded on paper;
    /// the copy of the real account stays one tap away.
    enum Mode: String, CaseIterable, Identifiable {
        case skips = "Skipped bets", copy = "Copy of real"
        var id: String { rawValue }
    }
    @State private var editing: Field?
    @State private var draft = ""

    enum Range: String, CaseIterable, Identifiable {
        case today = "Today", week = "7 days"
        var id: String { rawValue }
    }

    enum Field: String, Identifiable {
        case start = "Starting balance"
        var id: String { rawValue }
    }

    private var settings: PaperSettings {
        var s = PaperSettings()
        s.startCents = startCents
        return s
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Monemetrics").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.muted)
                Spacer()
                Text("Paper Trading").font(.subheadline.weight(.bold)).foregroundStyle(Theme.loss)
            }
            .padding(.horizontal, 20).padding(.top, 12)
            Picker("Paper", selection: $mode) {
                ForEach(Mode.allCases) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, 20).padding(.top, 12)
            if mode == .skips {
                SkipsOnPaper(ledger: SkipLedger(model.feed?.skipped ?? []))
            } else {
                copyView
            }
        }
    }

    private var copyView: some View {
        let since = range == .today ? Analytics.startOfDay(model.now) : model.now.addingTimeInterval(-7 * 86_400)
        let run = Analytics.paperRun(model.feed?.trades ?? [], series: model.feed?.rules.series ?? "KXBTCD", since: since,
                                     realNowCents: model.feed?.balanceCents ?? 0, settings: settings)
        return VStack(alignment: .leading, spacing: 0) {
            summary(run).padding(.top, 14)
            chart(run, since: since).padding(.top, 14)
            HStack(spacing: 8) {
                ForEach(Range.allCases) { r in
                    let on = r == range
                    Button { withAnimation(.snappy) { range = r } } label: {
                        Text(r.rawValue).font(.subheadline.weight(.bold))
                            .foregroundStyle(on ? Theme.upText : Theme.muted)
                            .padding(.horizontal, 14).frame(minHeight: 40)
                            .background(on ? Theme.greenFill : .clear, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
                Spacer()
            }
            .padding(.horizontal, 20).padding(.top, 6)
            amounts.padding(.top, 12)
            Text(footnote).font(.caption).foregroundStyle(Theme.muted)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 20).padding(.top, 10)
            Spacer(minLength: 0)
        }
        .alert(editing?.rawValue ?? "", isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } })) {
            TextField("Dollars", text: $draft).keyboardType(.numberPad)
            Button("Save") { save() }
            Button("Cancel", role: .cancel) { editing = nil }
        } message: {
            Text("In dollars, whole numbers.")
        }
    }

    private func summary(_ run: Analytics.PaperRun) -> some View {
        let p = run.profitCents
        let pct = run.startCents > 0 ? p / run.startCents * 100 : 0
        let lost = run.bets.count - run.wins
        let line = run.bets.isEmpty ? "No bets yet \(range == .today ? "today" : "in 7 days")"
            : "\(run.bets.count) bets · \(run.wins) won" + (lost > 0 ? " · \(lost) lost" : "")
        return VStack(alignment: .leading, spacing: 6) {
            Text(Format.money(run.endCents, signed: false))
                .font(.system(size: 44, weight: .bold)).monospacedDigit().tracking(-1)
                .foregroundStyle(Theme.text).minimumScaleFactor(0.6).lineLimit(1)
            (Text("\(Format.money(p)) (\(pct >= 0 ? "+" : "−")\(String(format: "%.2f", abs(pct)))%) ").foregroundColor(Theme.moneyText(p))
             + Text(range == .today ? "Today" : "7 days").foregroundColor(Theme.muted))
                .font(.body.weight(.semibold)).monospacedDigit()
            Text(line).font(.footnote).foregroundStyle(Theme.muted)
        }
        .padding(.horizontal, 20)
        .accessibilityElement(children: .combine)
    }

    private func chart(_ run: Analytics.PaperRun, since: Date) -> some View {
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
                Text("Same % as real, up to 50%").foregroundStyle(Theme.muted)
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
        }
    }

    private var footnote: String {
        "Every real bet, at the same time, line and result, at the same share of the balance but never more than 50%. Bigger orders fill at worse prices, as they would on Kalshi: about the first 300 contracts at your real price, the next 3,000 one cent worse, the rest two cents worse. So paper grows by less than real does. Orders that would miss because of their size, and withdrawals, are not copied."
    }

    private func save() {
        defer { editing = nil }
        guard let f = editing, let d = Double(draft.filter(\.isNumber)), d > 0 else { return }
        let c = min(d, 1_000_000) * 100
        switch f {
        case .start: startCents = c
        }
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
