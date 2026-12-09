import SwiftUI

/// Bets screen: every money-maker bet, newest first, grouped by day.
struct BetsView: View {
    @Environment(AppModel.self) private var model

    private var shown: [Trade] {
        model.trades
            .filter { Analytics.isMoneyMaker($0, series: model.series) }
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
                if shown.isEmpty {
                    SoftCard {
                        Text(model.feed == nil ? "Loading…" : "No bets in the last 8 days.")
                            .font(.subheadline).foregroundStyle(Theme.muted).padding(20)
                    }
                    .padding(.top, 8)
                }
                ForEach(days, id: \.0) { day, trades in
                    dayHeader(day, trades).padding(.top, day == days.first?.0 ? 8 : 24)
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
        .background(Theme.ground)
        .safeAreaInset(edge: .top, spacing: 0) {
            PinnedHeader(title: "Bets", subtitle: "Money-maker bets", live: model.lastError == nil, busy: model.isLoading)
        }
        .refreshable { await model.refresh() }
    }

    private func dayHeader(_ day: Date, _ trades: [Trade]) -> some View {
        let p = trades.reduce(0) { $0 + $1.profitCents }
        let isToday = Analytics.calendar.isDate(day, inSameDayAs: model.now)
        return HStack {
            Text(isToday ? "Today" : Format.day(day)).font(.headline).foregroundStyle(Theme.text)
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
                HStack(spacing: 6) {
                    Text(Format.time(trade.openedAt)).font(.body.weight(.semibold)).foregroundStyle(Theme.text)
                        .padding(.trailing, 2)
                    tag
                    if isMoneyMaker && trade.raiseBy == "auto" {
                        Chip(text: "Auto raise", tone: .up, icon: "arrow.up.circle.fill")
                            .accessibilityLabel("Raised automatically")
                    } else if isMoneyMaker && trade.isOneTap {
                        Chip(text: OneTapBadge.text, tone: .tap, icon: OneTapBadge.icon)
                            .accessibilityLabel("Raised by your tap")
                    }
                }
                .lineLimit(1).minimumScaleFactor(0.8)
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
            case .calmBest: Chip(text: "Best calm", tone: .up)
            case .nearCalm: Chip(text: "Near-calm", tone: .up)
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
