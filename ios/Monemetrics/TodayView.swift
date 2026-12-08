import Charts
import SwiftUI

struct TodayView: View {
    @Environment(AppModel.self) private var model
    @State private var range: ChartRange = .today
    @State private var mixLive = true

    enum ChartRange: String, CaseIterable, Identifiable {
        case today = "Today"
        case vsYesterday = "vs Yesterday"
        case week = "7 days"
        var id: String { rawValue }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    if let err = model.lastError {
                        StatusBanner(text: model.feed == nil ? err : "Showing saved data. \(err)")
                    }
                    if model.feed == nil && model.lastError == nil {
                        ProgressView("Loading…").frame(maxWidth: .infinity, minHeight: 200)
                    }
                    if model.feed != nil {
                        totalsCard
                        compareCard
                        hourMixCard
                        runningCard
                        winRateCard
                        nextBetCard
                        rateCard
                    }
                }
                .padding(.horizontal, Theme.pad)
                .padding(.bottom, 24)
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("Today")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    if let f = model.feed {
                        Text("Updated \(Format.time(f.generatedAt))")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .refreshable { await model.refresh() }
        }
    }

    private var totalsCard: some View {
        let t = model.today
        return Card(title: "Today since midnight") {
            HStack(alignment: .top, spacing: 12) {
                StatTile(label: "Money-maker", value: Format.money(t.moneyMakerCents), color: Theme.money(t.moneyMakerCents),
                         detail: "\(t.moneyMakerWins) of \(t.moneyMakerBets) won")
                StatTile(label: "Research", value: Format.money(t.researchCents), color: Theme.money(t.researchCents),
                         detail: "\(t.researchBets) bets")
                StatTile(label: "Total", value: Format.money(t.totalCents), color: Theme.money(t.totalCents))
            }
        }
    }

    private var rateCard: some View {
        Card(title: "Profit rate") {
            HStack(alignment: .top, spacing: 12) {
                StatTile(label: "Per hour", value: Format.money(model.perHour), color: Theme.money(model.perHour), detail: "last 24 h")
                StatTile(label: "Per day", value: Format.money(model.perDay), color: Theme.money(model.perDay), detail: "7-day average")
                StatTile(label: "Last 24 h", value: Format.money(model.profit24h), color: Theme.money(model.profit24h))
            }
        }
    }

    @ViewBuilder private var nextBetCard: some View {
        if let nb = model.nextBet, let f = model.feed {
            Card(title: "Money-maker now") {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("\(model.streak)")
                            .font(.system(size: 40, weight: .bold, design: .rounded).monospacedDigit())
                        Text(model.streak == 1 ? "win in a row" : "wins in a row")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                    .frame(minWidth: 96, alignment: .leading)
                    Divider().frame(height: 56)
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 8) {
                            Text(nb.mood.rawValue.capitalized)
                                .font(.caption.weight(.bold))
                                .padding(.horizontal, 10).padding(.vertical, 4)
                                .background(Theme.mood(nb.mood).opacity(0.18), in: Capsule())
                                .foregroundStyle(Theme.mood(nb.mood))
                            Text("Next bet \(Format.stake(nb.cents))")
                                .font(.headline.monospacedDigit())
                        }
                        Text(nb.reason).font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
                if let h = f.hour {
                    HStack {
                        Label("Hour closing \(Format.time(h.closeTime))", systemImage: "clock")
                        Spacer()
                        Text("Width \(h.widthPct.map { Format.pct2(($0 * 100).rounded() / 100) } ?? "unknown")")
                            .monospacedDigit()
                    }
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                }
                if f.rules.jumpyTest != nil {
                    Text(model.jumpyTestActive ? "Jumpy-hour test bets are on until the next loss." : "Jumpy-hour test ended after a loss; jumpy hours bet small.")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
        }
    }

    // MARK: Today vs yesterday vs the week

    private var compareCard: some View {
        let c = model.comparison
        let ahead = c.today.profitCents - c.yesterdaySoFar.profitCents
        return Card(title: "How today compares") {
            VStack(alignment: .leading, spacing: 8) {
                TrendChip(up: ahead >= 0,
                          text: ahead.rounded() == 0 ? "Even with yesterday at this time"
                              : "\(Format.money(abs(ahead), signed: false)) \(ahead > 0 ? "ahead of" : "behind") yesterday at this time")
                if let t = c.today.winPct, let w = c.weekAverage.winPct {
                    let pts = (t - w).rounded()
                    TrendChip(up: pts >= 0,
                              text: pts == 0 ? "Win rate level with the week" : "Win rate \(Int(abs(pts))) pts \(pts > 0 ? "above" : "below") the week")
                }
            }
            Grid(alignment: .trailing, horizontalSpacing: 8, verticalSpacing: 10) {
                GridRow {
                    Text("").gridColumnAlignment(.leading)
                    Text("Today").fontWeight(.semibold)
                    Text("Yesterday").fontWeight(.semibold)
                    Text("7-day avg").fontWeight(.semibold)
                }
                .font(.caption)
                .foregroundStyle(.secondary)
                Divider()
                compareRow("Profit", c) { Text(Format.money($0.profitCents)).foregroundStyle(Theme.money($0.profitCents)) }
                compareRow("Won", c) { Text($0.winPct.map(Format.pct) ?? "—") }
                compareRow("Bets", c) { Text(Self.count($0.bets)) }
                compareRow("Losses", c) { Text(Self.count($0.losses)).foregroundStyle($0.losses > 0 ? Theme.loss : .primary) }
            }
            .font(.subheadline.monospacedDigit())
            Text(yesterdaySoFarLine(c.yesterdaySoFar))
                .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func compareRow<V: View>(_ label: String, _ c: Analytics.Comparison, @ViewBuilder value: (Analytics.Summary) -> V) -> some View {
        let today = value(c.today), yesterday = value(c.yesterday), week = value(c.weekAverage)
        return GridRow {
            Text(label).foregroundStyle(.secondary).gridColumnAlignment(.leading)
            today.fontWeight(.semibold)
            yesterday
            week
        }
    }

    private static func count(_ v: Double) -> String { v == v.rounded() ? String(Int(v)) : String(format: "%.1f", v) }

    private func yesterdaySoFarLine(_ y: Analytics.Summary) -> String {
        "Yesterday by \(Format.time(model.now)): \(Format.money(y.profitCents)), \(Int(y.wins)) of \(Int(y.bets)) won. "
            + "Yesterday and the 7-day average are whole days."
    }

    // MARK: Hour mix

    private var hourMixCard: some View {
        let live = model.liveHourMix
        let useLive = mixLive && (live?.bets ?? 0) > 0
        let rows = useLive ? live!.rows : Analytics.hourMix
        let byHour = useLive ? live!.byHour : Analytics.hourMixByHour
        let days = useLive ? live!.days : Analytics.hourMixDays
        let perDay = useLive ? live!.betsPerDay : Analytics.hourMixBetsPerDay
        return Card(title: "Hour mix · a typical day") {
            Picker("Period", selection: $mixLive) {
                Text("Last 7 days").tag(true)
                Text("31-day replay").tag(false)
            }
            .pickerStyle(.segmented)
            if mixLive && !useLive {
                Text("No logged bets yet in the last 7 days; showing the 31-day replay.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            if let k = model.hourKindNow, let f = model.feed {
                HStack(spacing: 8) {
                    Circle().fill(Theme.hourKind(k)).frame(width: 10, height: 10)
                    Text("This hour: \(k.title)").font(.subheadline.weight(.semibold))
                    Spacer()
                    if let b = Analytics.betCents(for: k, rules: f.rules) {
                        Text("bet \(Format.stake(b))").font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                    }
                }
            }
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("24 hours").font(.subheadline.weight(.bold))
                    Spacer()
                    Text(String(format: "%.1f bets a day", perDay)).font(.caption).foregroundStyle(.secondary)
                }
                GeometryReader { geo in
                    HStack(spacing: 2) {
                        ForEach(rows) { r in
                            Rectangle().fill(Theme.hourKind(r.kind))
                                .frame(width: max(0, (geo.size.width - 6) * r.dayShare))
                                .overlay {
                                    if r.hoursPerDay >= 4 {
                                        Text(String(format: "%.1fh", r.hoursPerDay)).font(.caption2.weight(.bold))
                                            .foregroundStyle(r.kind == .none ? Color.primary : Color.white)
                                    }
                                }
                        }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                .frame(height: 28)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(rows.map { "\($0.kind.title) \(String(format: "%.1f", $0.hoursPerDay)) hours" }.joined(separator: ", "))
            }
            VStack(alignment: .leading, spacing: 14) {
                ForEach(rows) { r in hourMixRow(r) }
            }
            Divider()
            VStack(alignment: .leading, spacing: 6) {
                Text("When each type happens").font(.subheadline.weight(.bold))
                Text("Each column is one hour of the day, Las Vegas time").font(.caption).foregroundStyle(.secondary)
                HStack(alignment: .bottom, spacing: 2) {
                    ForEach(0..<24, id: \.self) { h in
                        let c = byHour[h]
                        let none = max(0, days - c[0] - c[1] - c[2])
                        VStack(spacing: 0) {
                            ForEach(Array(zip([none, c[2], c[1], c[0]], [Analytics.HourKind.none, .other, .band, .calm]).enumerated()), id: \.offset) { _, part in
                                Rectangle().fill(Theme.hourKind(part.1)).frame(height: 96 * CGFloat(part.0) / CGFloat(max(days, 1)))
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .clipShape(RoundedRectangle(cornerRadius: 3))
                    }
                }
                .frame(height: 96, alignment: .bottom)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Hour types by hour of day")
                HStack {
                    Text("12 AM"); Spacer(); Text("6 AM"); Spacer(); Text("12 PM"); Spacer(); Text("6 PM"); Spacer(); Text("11 PM")
                }
                .font(.caption2).foregroundStyle(.secondary)
            }
            Text(useLive ? "From \(live!.bets) logged money-maker bets in the last 7 days. Hours a day = bets of that type ÷ 7."
                         : "31-day replay of the money-maker rule: 743 clock hours, 599 bets, after fees.")
                .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func hourMixRow(_ r: Analytics.HourMixRow) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                HStack(spacing: 8) {
                    RoundedRectangle(cornerRadius: 3).fill(Theme.hourKind(r.kind)).frame(width: 12, height: 12)
                    Text(r.kind.title).font(.subheadline.weight(.semibold))
                }
                Spacer()
                Text(String(format: "%.1f h", r.hoursPerDay)).font(.subheadline.weight(.bold).monospacedDigit())
                    + Text(" · \(Format.pct(r.dayShare * 100)) of day").font(.subheadline).foregroundColor(.secondary)
            }
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color(.systemGray6))
                    Capsule().fill(Theme.hourKind(r.kind)).frame(width: geo.size.width * min(1, r.dayShare))
                }
            }
            .frame(height: 12)
            if r.kind == .none {
                Text("No strike priced 90–95%, or no market that hour.").font(.caption).foregroundStyle(.secondary)
            } else {
                HStack(alignment: .top) {
                    mixStat("Of bets", r.betShare.map { Format.pct($0 * 100) } ?? "—")
                    mixStat("Won", r.winPct.map { String(format: "%.1f%%", $0) } ?? "—")
                    mixStat("Per $1", r.centsPerDollar.map { String(format: "%+.1f¢", $0) } ?? "—",
                            color: (r.centsPerDollar ?? 0) >= 0 ? Theme.win : Theme.loss)
                    mixStat("Bet now", model.feed.flatMap { Analytics.betCents(for: r.kind, rules: $0.rules) }.map { Format.stake($0) } ?? "—")
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func mixStat(_ label: String, _ value: String, color: Color = .primary) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption2).foregroundStyle(.secondary)
            Text(value).font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(color)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: Running profit

    private var runningCard: some View {
        Card(title: "Running profit") {
            Picker("Chart range", selection: $range) {
                ForEach(ChartRange.allCases) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            switch range {
            case .today, .vsYesterday: dayChart(withYesterday: range == .vsYesterday)
            case .week: weekChart
            }
        }
    }

    private func dayChart(withYesterday: Bool) -> some View {
        let today = model.runningToday
        let yesterday = withYesterday ? model.runningYesterday : []
        let midnight = Analytics.startOfDay(model.now)
        let end = Analytics.calendar.date(byAdding: .day, value: 1, to: midnight) ?? midnight.addingTimeInterval(86400)
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(withYesterday ? "Today against yesterday, hour by hour" : "Since midnight, each closed bet moves the line")
                Spacer()
                Text(Format.money(today.last?.cents ?? 0)).fontWeight(.semibold).foregroundStyle(Theme.money(today.last?.cents ?? 0))
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            Chart {
                RuleMark(y: .value("Zero", 0)).foregroundStyle(Color.secondary.opacity(0.35))
                ForEach(yesterday) { p in
                    LineMark(x: .value("Time", p.date), y: .value("Profit", p.cents / 100), series: .value("Day", "Yesterday"))
                        .interpolationMethod(.stepEnd)
                        .foregroundStyle(Color.gray)
                        .lineStyle(StrokeStyle(lineWidth: 2, dash: [5, 4]))
                }
                ForEach(today) { p in
                    LineMark(x: .value("Time", p.date), y: .value("Profit", p.cents / 100), series: .value("Day", "Today"))
                        .interpolationMethod(.stepEnd)
                        .foregroundStyle(Theme.line)
                        .lineStyle(StrokeStyle(lineWidth: 2.5))
                }
                if let last = today.last {
                    PointMark(x: .value("Time", last.date), y: .value("Profit", last.cents / 100))
                        .foregroundStyle(Theme.line)
                        .symbolSize(60)
                }
            }
            .chartXScale(domain: midnight...end)
            .chartXAxis {
                AxisMarks(values: .stride(by: .hour, count: 6)) { v in
                    AxisGridLine()
                    AxisValueLabel { if let d = v.as(Date.self) { Text(Format.hourLabel(d)) } }
                }
            }
            .chartYAxis { dollarAxis }
            .frame(height: 190)
            .accessibilityLabel(withYesterday ? "Running profit today and yesterday" : "Running profit today")
            .accessibilityValue("Today \(Format.money(today.last?.cents ?? 0))"
                + (withYesterday ? ", yesterday \(Format.money(yesterday.last?.cents ?? 0))" : ""))
            if withYesterday {
                HStack(spacing: 16) {
                    LegendSwatch(color: Theme.line, dashed: false, label: "Today")
                    LegendSwatch(color: .gray, dashed: true, label: "Yesterday")
                }
            }
        }
    }

    private var weekChart: some View {
        let week = model.runningWeek
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Last 7 days, added up day by day")
                Spacer()
                Text(Format.money(week.last?.cents ?? 0)).fontWeight(.semibold).foregroundStyle(Theme.money(week.last?.cents ?? 0))
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            Chart {
                RuleMark(y: .value("Zero", 0)).foregroundStyle(Color.secondary.opacity(0.35))
                ForEach(week) { p in
                    LineMark(x: .value("Day", p.date, unit: .day), y: .value("Profit", p.cents / 100))
                        .foregroundStyle(Theme.line)
                        .lineStyle(StrokeStyle(lineWidth: 2.5))
                    PointMark(x: .value("Day", p.date, unit: .day), y: .value("Profit", p.cents / 100))
                        .foregroundStyle(Theme.line)
                        .symbolSize(30)
                }
            }
            .chartXAxis {
                AxisMarks(values: .stride(by: .day)) { v in
                    AxisGridLine()
                    AxisValueLabel { if let d = v.as(Date.self) { Text(Format.shortDay(d)) } }
                }
            }
            .chartYAxis { dollarAxis }
            .frame(height: 190)
            .accessibilityLabel("Running profit over the last 7 days")
            .accessibilityValue(week.map { "\(Format.shortDay($0.date)) \(Format.money($0.cents))" }.joined(separator: ", "))
        }
    }

    private var dollarAxis: some AxisContent {
        AxisMarks { v in
            AxisGridLine()
            AxisValueLabel {
                if let d = v.as(Double.self) {
                    Text(abs(d) < 10 && d != d.rounded() ? String(format: "$%.2f", d) : String(format: "$%.0f", d))
                }
            }
        }
    }

    // MARK: Win rate

    private var winRateCard: some View {
        let a = model.accuracy24h, w = model.accuracy7d
        let days = model.dailyRates.filter { $0.winPct != nil }
        let lowest = days.compactMap(\.winPct).min() ?? 90
        let floorPct = min(80, (lowest / 5).rounded(.down) * 5 - 5)
        return Card(title: "Win rate · 7 days") {
            HStack(alignment: .top, spacing: 12) {
                StatTile(label: "Won · 24 h", value: Format.pct(a.winPct), color: a.winPct >= a.averagePricePct ? Theme.win : Theme.loss,
                         detail: "\(a.wins)/\(a.bets) · paid \(Format.pct(a.averagePricePct))")
                StatTile(label: "Won · 7 days", value: Format.pct(w.winPct), color: w.winPct >= w.averagePricePct ? Theme.win : Theme.loss,
                         detail: "\(w.wins)/\(w.bets) · paid \(Format.pct(w.averagePricePct))")
            }
            if days.count >= 2 {
                Chart {
                    ForEach(days) { d in
                        if let p = d.averagePricePct {
                            LineMark(x: .value("Day", d.start, unit: .day), y: .value("Percent", p), series: .value("Line", "Price paid"))
                                .foregroundStyle(Theme.breakEven)
                                .lineStyle(StrokeStyle(lineWidth: 2, dash: [5, 4]))
                        }
                    }
                    ForEach(days) { d in
                        if let p = d.winPct {
                            LineMark(x: .value("Day", d.start, unit: .day), y: .value("Percent", p), series: .value("Line", "Won"))
                                .foregroundStyle(Theme.line)
                                .lineStyle(StrokeStyle(lineWidth: 2.5))
                            PointMark(x: .value("Day", d.start, unit: .day), y: .value("Percent", p))
                                .foregroundStyle(Theme.line)
                                .symbolSize(30)
                        }
                    }
                }
                .chartYScale(domain: floorPct...100)
                .chartXAxis {
                    AxisMarks(values: .stride(by: .day)) { v in
                        AxisGridLine()
                        AxisValueLabel { if let d = v.as(Date.self) { Text(Format.shortDay(d)) } }
                    }
                }
                .chartYAxis {
                    AxisMarks { v in
                        AxisGridLine()
                        AxisValueLabel { if let d = v.as(Double.self) { Text(Format.pct(d)) } }
                    }
                }
                .frame(height: 160)
                .accessibilityLabel("Money-maker win rate per day against the price paid")
                .accessibilityValue(days.map { "\(Format.shortDay($0.start)) \(Format.pct($0.winPct ?? 0))" }.joined(separator: ", "))
                HStack(spacing: 16) {
                    LegendSwatch(color: Theme.line, dashed: false, label: "Won")
                    LegendSwatch(color: Theme.breakEven, dashed: true, label: "Price paid (break-even)")
                }
            }
            Text("Above the orange line means winning more often than the price paid, so the bets have an edge.")
                .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// A small pill: up arrow on green when things are better, down arrow on red when worse.
private struct TrendChip: View {
    var up: Bool
    var text: String

    var body: some View {
        Label(text, systemImage: up ? "arrow.up" : "arrow.down")
            .font(.footnote.weight(.semibold))
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background((up ? Theme.win : Theme.loss).opacity(0.14), in: Capsule())
            .foregroundStyle(up ? Theme.win : Theme.loss)
    }
}

private struct LegendSwatch: View {
    var color: Color
    var dashed: Bool
    var label: String

    var body: some View {
        HStack(spacing: 6) {
            Path { p in p.move(to: CGPoint(x: 0, y: 2)); p.addLine(to: CGPoint(x: 18, y: 2)) }
                .stroke(color, style: StrokeStyle(lineWidth: dashed ? 2 : 3, dash: dashed ? [4, 3] : []))
                .frame(width: 18, height: 4)
            Text(label)
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .accessibilityElement(children: .combine)
    }
}
