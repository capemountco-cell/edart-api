import SwiftUI

/// History (Dec 9 PM PT redesign): every money-maker bet, newest first, grouped by day, with a filter by hour type.
struct BetsView: View {
    @Environment(AppModel.self) private var model
    @State private var filter: Analytics.HourKind? = nil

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
                        chip("All", on: filter == nil) { filter = nil }
                        ForEach(filters, id: \.self) { k in chip(k.name, on: filter == k) { filter = k } }
                    }
                    .padding(.horizontal, 20)
                }
                .padding(.top, 16)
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

    private func dayHeader(_ day: Date, _ trades: [Trade]) -> some View {
        let p = trades.reduce(0) { $0 + $1.profitCents }
        let isToday = Analytics.calendar.isDate(day, inSameDayAs: model.now)
        return HStack {
            Text((isToday ? "Today" : Format.day(day)).uppercased()).font(.footnote.weight(.bold)).tracking(0.6).foregroundStyle(Theme.muted)
            Spacer()
            Text(Format.money(p)).font(.footnote.weight(.bold)).monospacedDigit().foregroundStyle(Theme.moneyText(p))
        }
        .padding(.horizontal, 20).padding(.bottom, 6)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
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
                HStack(spacing: 8) {
                    Text(Format.time(trade.openedAt)).font(.body.weight(.bold)).foregroundStyle(Theme.text)
                    Text(isMoneyMaker ? (kind?.name ?? "") : "Research").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.light)
                    if isMoneyMaker && trade.raiseBy == "auto" {
                        Tag(text: "AUTO RAISE", fg: Theme.upText, bg: Theme.greenFill)
                    } else if isMoneyMaker && trade.isOneTap {
                        Tag(text: "RAISED BY TAP", fg: Theme.tapBlue, bg: Theme.infoFill)
                    }
                }
                Text(subtitle).font(.footnote).foregroundStyle(Theme.muted).lineLimit(1)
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
        .accessibilityLabel("\(Format.time(trade.openedAt)), \(kind?.name ?? ""), \(trade.won ? "won" : "lost") \(Format.money(trade.profitCents))")
        .accessibilityValue(subtitle)
    }

    private var subtitle: String { Self.subtitle(trade, isMoneyMaker: isMoneyMaker) }

    static func subtitle(_ t: Trade, isMoneyMaker: Bool) -> String {
        var parts: [String] = []
        if let k = t.strike, isMoneyMaker { parts.append("\(t.direction) \(Format.dollars0(k))") } else { parts.append(t.ticker) }
        if isMoneyMaker { return parts.joined(separator: " ") + (t.how == "sold" ? " · sold early" : "") }
        parts.append("at \(Format.pct(t.boughtAtCents))")
        if t.how == "sold" { parts.append("sold early") }
        return parts.joined(separator: " · ")
    }

    /// What the search box matches: the time, the line and the price.
    static func searchText(_ t: Trade) -> String {
        "\(Format.time(t.openedAt)) \(subtitle(t, isMoneyMaker: true)) \(t.ticker)"
    }
}
