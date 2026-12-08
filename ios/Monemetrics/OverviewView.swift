import Charts
import SwiftUI

/// Home screen in the new look: big centred profit, the day's line, hour-type cards and the next bet.
struct OverviewView: View {
    @Environment(AppModel.self) private var model
    @Binding var tab: AppTab
    @State private var period: Analytics.Period = .today
    @State private var showWorking = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                header
                if let err = model.lastError {
                    StatusBanner(text: model.feed == nil ? err : "Showing saved data. \(err)").padding(.top, 12)
                }
                if model.feed == nil && model.lastError == nil {
                    ProgressView("Loading…").frame(maxWidth: .infinity, minHeight: 240)
                }
                if model.feed != nil {
                    hero.padding(.top, 20)
                    if period == .today { dayChart.padding(.top, 16) }
                    periodPicker.padding(.top, 20)
                    workingButton.padding(.top, 16)
                    nextBetCard.padding(.top, 24)
                    sectionTitle("Hour types today").padding(.top, 28)
                    kindCards.padding(.top, 12)
                    openNow.padding(.top, 28)
                }
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .background(Theme.ground)
        .refreshable { await model.refresh() }
        .sheet(isPresented: $showWorking) { WorkingSheet() }
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 12) {
            Text("M")
                .font(.headline)
                .foregroundStyle(.white)
                .frame(width: 44, height: 44)
                .background(Theme.ink, in: Circle())
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text("Monemetrics").font(.headline).foregroundStyle(Theme.ink)
                HStack(spacing: 6) {
                    Circle().fill(model.lastError == nil ? Theme.win : Color.orange).frame(width: 7, height: 7)
                    Text(statusLine).font(.footnote).foregroundStyle(Theme.muted)
                }
            }
            Spacer()
            if model.isLoading {
                ProgressView().frame(width: 44, height: 44)
            }
        }
        .frame(minHeight: 56)
        .padding(.top, 8)
    }

    private var statusLine: String {
        guard let f = model.feed else { return "Connecting…" }
        return "Betting · updated \(Format.time(f.generatedAt))"
    }

    // MARK: Hero

    private var hero: some View {
        let t = model.periodTotals(period)
        let lost = t.moneyMakerBets - t.moneyMakerWins
        let label: String
        switch period {
        case .today: label = "Today · money-maker"
        case .week: label = "Last 7 days · money-maker"
        case .all: label = "Everything in the app · money-maker"
        }
        let when = period == .today ? " today" : ""
        return VStack(spacing: 8) {
            Text(label).font(.subheadline).foregroundStyle(Theme.muted)
            Text(Format.money(t.moneyMakerCents))
                .font(.system(size: 56, weight: .medium))
                .monospacedDigit()
                .foregroundStyle(Theme.ink)
                .minimumScaleFactor(0.6)
                .lineLimit(1)
                .contentTransition(.numericText())
            Chip(text: "\(t.moneyMakerWins) won · \(lost) lost\(when)",
                 tone: t.moneyMakerBets == 0 ? .plain : (t.moneyMakerCents >= 0 ? .up : .down), arrow: t.moneyMakerBets > 0)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }

    private var dayChart: some View {
        let pts = model.runningToday
        let last = pts.last?.cents ?? 0
        let color = last >= 0 ? Theme.win : Theme.loss
        return Chart {
            RuleMark(y: .value("Even", 0))
                .foregroundStyle(Theme.muted.opacity(0.3))
                .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
            ForEach(pts) { p in
                AreaMark(x: .value("Time", p.date), y: .value("Profit", p.cents / 100))
                    .foregroundStyle(color.opacity(0.10))
                    .interpolationMethod(.monotone)
                LineMark(x: .value("Time", p.date), y: .value("Profit", p.cents / 100))
                    .foregroundStyle(color)
                    .lineStyle(StrokeStyle(lineWidth: 2.25, lineCap: .round, lineJoin: .round))
                    .interpolationMethod(.monotone)
            }
        }
        .chartYAxis(.hidden)
        .chartXAxis {
            AxisMarks(values: .stride(by: .hour, count: 6)) { v in
                AxisValueLabel {
                    if let d = v.as(Date.self) { Text(Format.hourLabel(d)).font(.caption2).foregroundStyle(Theme.muted) }
                }
            }
        }
        .frame(height: 110)
        .accessibilityLabel("Profit through today")
        .accessibilityValue(Format.money(last))
    }

    // MARK: Controls

    private var periodPicker: some View {
        HStack(spacing: 4) {
            ForEach(Analytics.Period.allCases) { p in
                let on = p == period
                Button {
                    withAnimation(.snappy) { period = p }
                } label: {
                    Text(p.rawValue)
                        .font(.callout.weight(on ? .semibold : .regular))
                        .foregroundStyle(on ? Theme.ink : Theme.muted)
                        .frame(maxWidth: .infinity, minHeight: 40)
                        .background(on ? Color.white : Color.clear, in: Capsule())
                        .shadow(color: on ? Theme.ink.opacity(0.08) : .clear, radius: 2, y: 1)
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(4)
        .background(Theme.soft, in: Capsule())
    }

    private var workingButton: some View {
        Button {
            showWorking = true
        } label: {
            Label("Is it working?", systemImage: "chart.bar.fill")
                .font(.headline)
                .foregroundStyle(.white)
                .frame(maxWidth: .infinity, minHeight: 56)
                .background(Theme.ink, in: Capsule())
        }
        .buttonStyle(.plain)
    }

    // MARK: Next bet

    private var nextBetCard: some View {
        SoftCard {
            HStack(spacing: 14) {
                Image(systemName: "clock")
                    .font(.title3)
                    .foregroundStyle(Theme.ink)
                    .frame(width: 44, height: 44)
                    .background(Theme.ground, in: Circle())
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(model.nextBetTime.map { "Next bet · \(Format.time($0))" } ?? "Next bet")
                        .font(.footnote).foregroundStyle(Theme.muted)
                    Text(sizesLine).font(.headline).foregroundStyle(Theme.ink).fixedSize(horizontal: false, vertical: true)
                    if let nb = model.nextBet {
                        Text("Right now: \(Format.stake(nb.cents)) · \(nb.reason)")
                            .font(.footnote).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .padding(.horizontal, 20).padding(.vertical, 18)
        }
        .accessibilityElement(children: .combine)
    }

    private var sizesLine: String {
        guard let r = model.feed?.rules else { return "—" }
        if let w = model.comebackWins, let c = r.comeback {
            return "\(Format.stake(c.smallCents)) until \(c.wins) wins in a row (\(w) so far)"
        }
        let parts: [(String, Analytics.HourKind)] = [("calm", .calm), ("band", .band), ("other", .other)]
        return parts.compactMap { name, k in Analytics.betCents(for: k, rules: r).map { "\(Format.stake($0)) \(name)" } }
            .joined(separator: " · ")
    }

    // MARK: Hour-type cards

    private var kindCards: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 12) {
                ForEach(orderedKinds) { k in
                    Button { tab = .bets } label: { KindCard(day: k, betCents: model.feed.flatMap { Analytics.betCents(for: k.kind, rules: $0.rules) }) }
                        .buttonStyle(.plain)
                }
            }
            .padding(.trailing, 20)
        }
        .scrollIndicators(.hidden)
        .padding(.trailing, -20)
    }

    /// Hour types that had bets come first, busiest first; calm stays visible even when empty.
    private var orderedKinds: [Analytics.KindDay] {
        model.kindsToday.sorted { a, b in a.bets == b.bets ? a.kind == .calm : a.bets > b.bets }
    }

    // MARK: Open now

    private var openNow: some View {
        let open = model.feed?.openPositions ?? 0
        return VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                sectionTitle("Open now · \(open)")
                Spacer()
                Button("All bets ›") { tab = .bets }
                    .font(.callout).foregroundStyle(Theme.muted)
            }
            SoftCard {
                Text(open == 0
                     ? (model.nextBetTime.map { "Nothing open. The next bet goes in at \(Format.time($0))." } ?? "Nothing open right now.")
                     : "\(open) bet\(open == 1 ? "" : "s") open, held to the close.")
                    .font(.subheadline).foregroundStyle(Theme.muted)
                    .padding(.horizontal, 20).padding(.vertical, 18)
            }
        }
    }

    private func sectionTitle(_ s: String) -> some View {
        Text(s).font(.title3.weight(.semibold)).foregroundStyle(Theme.ink).padding(.horizontal, 4)
            .accessibilityAddTraits(.isHeader)
    }
}

/// One swipeable card per hour type: bets today, wins, a bar per bet, and a footer saying how it went.
struct KindCard: View {
    var day: Analytics.KindDay
    var betCents: Double?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.headline).foregroundStyle(Theme.ink).lineLimit(1)
                Text(subtitle).font(.footnote).foregroundStyle(Theme.muted).lineLimit(1)
                Text(day.bets == 0 ? "None yet" : Format.money(day.profitCents))
                    .font(.system(size: 28, weight: .medium)).monospacedDigit()
                    .foregroundStyle(Theme.ink)
                    .padding(.top, 8)
                bars.frame(height: 40).padding(.top, 6)
            }
            .padding(16)
            Text(footer)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(footerText)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16).padding(.vertical, 10)
                .background(footerFill)
        }
        .frame(width: 176)
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: Theme.bigRadius, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private var title: String {
        switch day.kind {
        case .calm: return "Calm hours"
        case .band: return "Band hours"
        case .other, .none: return "Other jumpy"
        }
    }

    private var subtitle: String {
        let size = betCents.map { " · \(Format.stake($0)) each" } ?? ""
        return "\(day.bets) bet\(day.bets == 1 ? "" : "s")\(size)"
    }

    private var footer: String {
        if day.bets == 0 { return day.kind == .calm ? "Waiting for calm" : "No bets yet" }
        if day.losses == 0 { return "▲ \(day.wins) of \(day.bets) won" }
        return (day.profitCents >= 0 ? "▲ " : "▼ ") + "\(day.losses) lost today"
    }

    private var footerFill: Color { day.bets == 0 ? Theme.soft : (day.profitCents >= 0 ? Theme.upFill : Theme.downFill) }
    private var footerText: Color { day.bets == 0 ? Theme.muted : (day.profitCents >= 0 ? Theme.upText : Theme.downText) }

    @ViewBuilder private var bars: some View {
        if day.profits.isEmpty {
            Color.clear
        } else {
            let top = max(day.profits.map { abs($0) }.max() ?? 1, 1)
            HStack(alignment: .bottom, spacing: 3) {
                ForEach(Array(day.profits.suffix(14).enumerated()), id: \.offset) { _, p in
                    RoundedRectangle(cornerRadius: 2, style: .continuous)
                        .fill(p > 0 ? Theme.upBar : Theme.downBar)
                        .frame(maxWidth: .infinity)
                        .frame(height: max(4, 40 * abs(p) / top))
                }
            }
            .accessibilityHidden(true)
        }
    }
}
