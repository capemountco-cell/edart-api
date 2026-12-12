import Charts
import SwiftUI

/// Dec 11 (the owner: "I've been withdrawing directly from the kalshi app ... omit it & in its place have paper trading tied
/// to this where we can change the amounts and simulate how much we'd be up ... same time of day ... same trade. So it would
/// only have above the fold experience but should say in red to the right 'Paper Trading'"). One screen, no scrolling:
/// the paper balance, its line, and the three amounts that set it.
struct PaperView: View {
    @Environment(AppModel.self) private var model
    @AppStorage("paper.startCents") private var startCents: Double = PaperSettings().startCents
    @AppStorage("paper.bigCents") private var bigCents: Double = PaperSettings().bigCents
    @AppStorage("paper.midCents") private var midCents: Double = PaperSettings().midCents
    @State private var range: Range = .today
    @State private var editing: Field?
    @State private var draft = ""

    enum Range: String, CaseIterable, Identifiable {
        case today = "Today", week = "7 days"
        var id: String { rawValue }
    }

    enum Field: String, Identifiable {
        case start = "Starting balance", big = "Paper bet for real $300+ bets", mid = "Paper bet for real $150–$299 bets"
        var id: String { rawValue }
    }

    private var settings: PaperSettings {
        var s = PaperSettings()
        s.startCents = startCents; s.bigCents = bigCents; s.midCents = midCents
        return s
    }

    var body: some View {
        let since = range == .today ? Analytics.startOfDay(model.now) : model.now.addingTimeInterval(-7 * 86_400)
        let run = Analytics.paperRun(model.feed?.trades ?? [], series: model.feed?.rules.series ?? "KXBTCD", since: since, settings: settings)
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Monemetrics").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.muted)
                Spacer()
                Text("Paper Trading").font(.subheadline.weight(.bold)).foregroundStyle(Theme.loss)
            }
            .padding(.horizontal, 20).padding(.top, 12)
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
            amountRow(.big, bigCents)
            amountRow(.mid, midCents)
            HStack {
                Text("Smaller real bets").foregroundStyle(Theme.light)
                Spacer()
                Text("Same as real").foregroundStyle(Theme.muted)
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
        case .big: return "Real $300–$350 bets"
        case .mid: return "Real $150–$299 bets"
        }
    }

    private var footnote: String {
        "The bot's real bets, at the same times, lines, prices and results, at these paper sizes. Profit after fees scales with the size. Real orders this big might not all fill at the same price."
    }

    private func save() {
        defer { editing = nil }
        guard let f = editing, let d = Double(draft.filter(\.isNumber)), d > 0 else { return }
        let c = min(d, 1_000_000) * 100
        switch f {
        case .start: startCents = c
        case .big: bigCents = c
        case .mid: midCents = c
        }
    }
}
