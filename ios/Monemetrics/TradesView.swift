import SwiftUI

/// Bets screen in the new look: search, filter pills, a summary card for today and every bet grouped by day.
struct BetsView: View {
    @Environment(AppModel.self) private var model
    @State private var filter: Filter = .moneyMaker
    @State private var query = ""

    enum Filter: String, CaseIterable, Identifiable {
        case moneyMaker = "Money-maker", research = "Research", all = "All"
        var id: String { rawValue }
    }

    private func matches(_ t: Trade) -> Bool {
        switch filter {
        case .moneyMaker: return Analytics.isMoneyMaker(t, series: model.series)
        case .research: return !Analytics.isMoneyMaker(t, series: model.series)
        case .all: return true
        }
    }

    private var shown: [Trade] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return model.trades
            .filter(matches)
            .filter { q.isEmpty || BetRow.searchText($0).lowercased().contains(q) }
            .sorted { $0.closedAt > $1.closedAt }
    }

    private var days: [(Date, [Trade])] {
        let cal = Analytics.calendar
        let groups = Dictionary(grouping: shown) { cal.startOfDay(for: $0.closedAt) }
        return groups.keys.sorted(by: >).map { ($0, groups[$0]!) }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Label("Activity", systemImage: "list.bullet")
                    .font(.callout).foregroundStyle(Theme.muted)
                    .frame(minHeight: 44)
                    .padding(.top, 8)
                (Text("Bets ").foregroundStyle(Theme.ink) + Text("today").foregroundStyle(Theme.muted.opacity(0.75)))
                    .font(.system(size: 44, weight: .semibold))
                    .padding(.top, 4)
                    .accessibilityAddTraits(.isHeader)
                search.padding(.top, 20)
                pills.padding(.top, 14)
                summary.padding(.top, 16)
                if shown.isEmpty {
                    SoftCard {
                        Text(model.feed == nil ? "Loading…" : (query.isEmpty ? "No bets in the last 8 days." : "No bets match “\(query)”."))
                            .font(.subheadline).foregroundStyle(Theme.muted).padding(20)
                    }
                    .padding(.top, 16)
                }
                ForEach(days, id: \.0) { day, trades in
                    dayHeader(day, trades).padding(.top, 24)
                    SoftCard {
                        VStack(spacing: 0) {
                            ForEach(Array(trades.enumerated()), id: \.element.id) { i, t in
                                BetRow(trade: t, isMoneyMaker: Analytics.isMoneyMaker(t, series: model.series),
                                       kind: model.feed.map { Analytics.hourKind(widthPct: t.widthPct, rules: $0.rules) })
                                if i < trades.count - 1 { Divider().padding(.leading, 42) }
                            }
                        }
                    }
                    .padding(.top, 8)
                }
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.immediately)
        .background(Theme.ground)
        .refreshable { await model.refresh() }
    }

    private var search: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").foregroundStyle(Theme.muted)
            TextField("Search by time or price", text: $query)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .foregroundStyle(Theme.ink)
            if !query.isEmpty {
                Button { query = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.muted) }
                    .accessibilityLabel("Clear search")
            }
        }
        .font(.body)
        .padding(.horizontal, 18)
        .frame(minHeight: 52)
        .background(Color.white, in: Capsule())
        .overlay(Capsule().stroke(Color.black.opacity(0.06)))
    }

    private var pills: some View {
        HStack(spacing: 8) {
            ForEach(Filter.allCases) { f in
                let on = f == filter
                Button { withAnimation(.snappy) { filter = f } } label: {
                    Text(f.rawValue)
                        .font(.callout.weight(on ? .semibold : .regular))
                        .foregroundStyle(on ? Color.white : Theme.ink)
                        .padding(.horizontal, 18).frame(minHeight: 40)
                        .background(on ? Theme.ink : Color.white, in: Capsule())
                        .overlay(Capsule().stroke(on ? Color.clear : Color.black.opacity(0.08)))
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }

    /// Today's closed bets for the chosen filter: count, money, and a won/lost bar.
    private var summary: some View {
        let start = Analytics.startOfDay(model.now)
        let today = model.trades.filter { matches($0) && $0.closedAt >= start }
        let won = today.filter(\.won)
        let lost = today.filter { !$0.won }
        let total = today.reduce(0) { $0 + $1.profitCents }
        let wonCents = won.reduce(0) { $0 + $1.profitCents }
        let lostCents = lost.reduce(0) { $0 + $1.profitCents }
        let share = today.isEmpty ? 0 : CGFloat(won.count) / CGFloat(today.count)
        return SoftCard {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .firstTextBaseline) {
                    Text("\(today.count) closed today").font(.callout).foregroundStyle(Theme.muted)
                    Spacer()
                    Text(Format.money(total))
                        .font(.system(size: 30, weight: .bold)).monospacedDigit()
                        .foregroundStyle(Theme.moneyText(total))
                }
                GeometryReader { g in
                    HStack(spacing: 2) {
                        if share > 0 { Capsule().fill(Theme.win).frame(width: max(6, (g.size.width - 2) * share)) }
                        if share < 1 { Capsule().fill(today.isEmpty ? Theme.soft : Theme.downBar) }
                    }
                }
                .frame(height: 10)
                .accessibilityHidden(true)
                HStack {
                    Text("\(won.count) won · \(Format.money(wonCents))").foregroundStyle(Theme.upText).fontWeight(.semibold)
                    Spacer()
                    Text(lost.isEmpty ? "0 lost · \(model.streak) in a row" : "\(lost.count) lost · \(Format.money(lostCents))")
                        .foregroundStyle(lost.isEmpty ? Theme.muted : Theme.downText)
                }
                .font(.subheadline)
            }
            .padding(20)
        }
        .accessibilityElement(children: .combine)
    }

    private func dayHeader(_ day: Date, _ trades: [Trade]) -> some View {
        let p = trades.reduce(0) { $0 + $1.profitCents }
        let isToday = Analytics.calendar.isDate(day, inSameDayAs: model.now)
        return HStack {
            Text(isToday ? "Today" : Format.day(day)).font(.headline).foregroundStyle(Theme.ink)
            Spacer()
            Text(Format.money(p)).font(.subheadline.weight(.semibold)).monospacedDigit().foregroundStyle(Theme.moneyText(p))
        }
        .padding(.horizontal, 4)
        .accessibilityElement(children: .combine)
    }
}

struct BetRow: View {
    var trade: Trade
    var isMoneyMaker: Bool
    var kind: Analytics.HourKind?

    var body: some View {
        HStack(spacing: 14) {
            Circle().fill(trade.won ? Theme.win : Theme.loss).frame(width: 8, height: 8).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(Format.time(trade.openedAt)).font(.body.weight(.semibold)).foregroundStyle(Theme.ink)
                    tag
                }
                Text(subtitle).font(.footnote).foregroundStyle(Theme.muted).lineLimit(1)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 3) {
                Text(Format.money(trade.profitCents))
                    .font(.body.weight(.semibold)).monospacedDigit()
                    .foregroundStyle(Theme.moneyText(trade.profitCents))
                Text("bet \(Format.stake(trade.costCents.rounded()))").font(.caption).foregroundStyle(Theme.muted)
            }
        }
        .padding(.horizontal, 20).padding(.vertical, 14)
        .frame(minHeight: 44)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var tag: some View {
        if !isMoneyMaker {
            Chip(text: "Research", tone: .plain).font(.caption)
        } else if let k = kind {
            switch k {
            case .calm: Chip(text: "Calm", tone: .up)
            case .band: Chip(text: "Band", tone: .info)
            case .other, .none: Chip(text: "Jumpy", tone: .wait)
            }
        }
    }

    private var subtitle: String { Self.subtitle(trade, isMoneyMaker: isMoneyMaker) }

    static func subtitle(_ t: Trade, isMoneyMaker: Bool) -> String {
        var parts: [String] = []
        if let k = t.strike, isMoneyMaker { parts.append("\(t.direction) \(Format.dollars0(k))") } else { parts.append(t.ticker) }
        parts.append("paid \(Format.pct(t.boughtAtCents))")
        if t.how == "sold" { parts.append("sold early") }
        return parts.joined(separator: " · ")
    }

    /// What the search box matches: the time, the line and the price.
    static func searchText(_ t: Trade) -> String {
        "\(Format.time(t.openedAt)) \(subtitle(t, isMoneyMaker: true)) \(t.ticker)"
    }
}
