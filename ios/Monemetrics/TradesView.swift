import SwiftUI

struct TradesView: View {
    @Environment(AppModel.self) private var model
    @State private var filter: Filter = .moneyMaker

    enum Filter: String, CaseIterable, Identifiable {
        case moneyMaker = "Money-maker", research = "Research", all = "All"
        var id: String { rawValue }
    }

    private var shown: [Trade] {
        let s = model.series
        let ts = model.trades.sorted { $0.closedAt > $1.closedAt }
        switch filter {
        case .moneyMaker: return ts.filter { Analytics.isMoneyMaker($0, series: s) }
        case .research: return ts.filter { !Analytics.isMoneyMaker($0, series: s) }
        case .all: return ts
        }
    }

    private var days: [(Date, [Trade])] {
        let cal = Analytics.calendar
        let groups = Dictionary(grouping: shown) { cal.startOfDay(for: $0.closedAt) }
        return groups.keys.sorted(by: >).map { ($0, groups[$0]!) }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Picker("Show", selection: $filter) {
                        ForEach(Filter.allCases) { Text($0.rawValue).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                }
                if shown.isEmpty {
                    Text(model.feed == nil ? "Loading…" : "No closed trades in the last 8 days.")
                        .foregroundStyle(.secondary)
                }
                ForEach(days, id: \.0) { day, trades in
                    Section {
                        ForEach(trades) { TradeRow(trade: $0, isMoneyMaker: Analytics.isMoneyMaker($0, series: model.series)) }
                    } header: {
                        HStack {
                            Text(Format.day(day))
                            Spacer()
                            let p = trades.reduce(0) { $0 + $1.profitCents }
                            Text(Format.money(p)).foregroundStyle(Theme.money(p)).monospacedDigit()
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Trades")
            .refreshable { await model.refresh() }
        }
    }
}

struct TradeRow: View {
    var trade: Trade
    var isMoneyMaker: Bool

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: trade.won ? "checkmark.circle.fill" : "xmark.circle.fill")
                .font(.title3)
                .foregroundStyle(trade.won ? Theme.win : Theme.loss)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(Format.time(trade.openedAt)).font(.subheadline.weight(.semibold))
                    if !isMoneyMaker {
                        Text("Research").font(.caption2.weight(.semibold))
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background(Color.secondary.opacity(0.15), in: Capsule())
                    }
                }
                Text(subtitle).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 3) {
                Text(Format.money(trade.profitCents))
                    .font(.subheadline.weight(.semibold).monospacedDigit())
                    .foregroundStyle(Theme.money(trade.profitCents))
                Text("bet \(Format.stake(trade.costCents.rounded()))").font(.caption).foregroundStyle(.secondary)
            }
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .combine)
    }

    private var subtitle: String {
        var parts: [String] = []
        if let k = trade.strike, isMoneyMaker {
            parts.append("\(trade.direction) \(Format.dollars0(k))")
        } else {
            parts.append(trade.ticker)
        }
        parts.append("paid \(Format.pct(trade.boughtAtCents))")
        if trade.how == "sold" { parts.append("sold early") }
        return parts.joined(separator: " · ")
    }
}
