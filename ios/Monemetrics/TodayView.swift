import Charts
import SwiftUI

struct TodayView: View {
    @Environment(AppModel.self) private var model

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
                        rateCard
                        nextBetCard
                        hourlyCard
                        dailyCard
                        accuracyCard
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

    private var hourlyCard: some View {
        Card(title: "Profit per hour · last 24 h") {
            Chart(model.hourly) { b in
                BarMark(x: .value("Hour", b.start, unit: .hour), y: .value("Profit", b.profitCents / 100))
                    .foregroundStyle(b.profitCents >= 0 ? Theme.win : Theme.loss)
                    .cornerRadius(3)
            }
            .chartXAxis {
                AxisMarks(values: .stride(by: .hour, count: 6)) { v in
                    AxisGridLine()
                    AxisValueLabel {
                        if let d = v.as(Date.self) { Text(Format.hourLabel(d)) }
                    }
                }
            }
            .chartYAxis {
                AxisMarks { v in
                    AxisGridLine()
                    AxisValueLabel { if let d = v.as(Double.self) { Text(String(format: "$%.0f", d)) } }
                }
            }
            .frame(height: 180)
            .accessibilityLabel("Profit per hour for the last 24 hours")
        }
    }

    private var dailyCard: some View {
        Card(title: "Profit per day · last 7 days") {
            Chart(model.daily) { b in
                BarMark(x: .value("Day", Format.shortDay(b.start)), y: .value("Profit", b.profitCents / 100))
                    .foregroundStyle(b.profitCents >= 0 ? Theme.win : Theme.loss)
                    .cornerRadius(4)
                    .annotation(position: b.profitCents >= 0 ? .top : .bottom) {
                        Text(Format.money(b.profitCents)).font(.caption2.monospacedDigit()).foregroundStyle(.secondary)
                    }
            }
            .chartYAxis {
                AxisMarks { v in
                    AxisGridLine()
                    AxisValueLabel { if let d = v.as(Double.self) { Text(String(format: "$%.0f", d)) } }
                }
            }
            .frame(height: 200)
            .accessibilityLabel("Profit per day for the last 7 days")
        }
    }

    private var accuracyCard: some View {
        let a = model.accuracy24h, w = model.accuracy7d
        return Card(title: "Money-maker accuracy") {
            HStack(alignment: .top, spacing: 12) {
                StatTile(label: "Won · 24 h", value: Format.pct(a.winPct), color: a.winPct >= a.averagePricePct ? Theme.win : Theme.loss,
                         detail: "\(a.wins)/\(a.bets) · paid \(Format.pct(a.averagePricePct))")
                StatTile(label: "Won · 7 days", value: Format.pct(w.winPct), color: w.winPct >= w.averagePricePct ? Theme.win : Theme.loss,
                         detail: "\(w.wins)/\(w.bets) · paid \(Format.pct(w.averagePricePct))")
            }
            Text("Winning more often than the price paid means the bets have an edge.")
                .font(.caption).foregroundStyle(.secondary)
        }
    }
}
