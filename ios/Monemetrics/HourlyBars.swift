import SwiftUI
import Charts

/// Dec 23 (the owner, /design: "remove this because it really serves no purpose, perhaps replace it with a vertical bar
/// chart of the past 24 hours ... per hour ... see what the trend is like tied to winning so far"): the last 24 hours as
/// bars, up green above the line and down orange below it, with a tap-to-read row and the best and worst hours.
struct HourlyBars: View {
    var hours: [Analytics.HourBar]
    @State private var picked: Date?

    private var played: [Analytics.HourBar] { hours.filter { $0.bets > 0 } }
    private var selected: Analytics.HourBar? {
        if let p = picked, let h = hours.first(where: { p >= $0.start && p < $0.start.addingTimeInterval(3600) }) { return h }
        return played.last ?? hours.last
    }

    var body: some View {
        let total = hours.reduce(0) { $0 + $1.profitCents }
        let bets = hours.reduce(0) { $0 + $1.bets }
        let wins = hours.reduce(0) { $0 + $1.wins }
        let top = max(hours.map { abs($0.profitCents) }.max() ?? 0, 25) / 100
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text("Last 24 hours, by hour").font(.footnote.weight(.semibold)).foregroundStyle(Theme.text)
                Spacer()
                Text(bets == 0 ? "No bets settled" : "\(Format.money(total)) · \(wins) of \(bets) won")
                    .font(.footnote.weight(.semibold)).monospacedDigit()
                    .foregroundStyle(bets == 0 ? Theme.muted : total >= 0 ? Theme.upText : Theme.downText)
            }
            Chart {
                RuleMark(y: .value("Even", 0)).foregroundStyle(Theme.muted.opacity(0.35)).lineStyle(StrokeStyle(lineWidth: 1))
                ForEach(hours) { h in
                    let on = h.start == selected?.start
                    let base = h.profitCents >= 0 ? Theme.upText : Theme.downText
                    BarMark(x: .value("Hour", h.start, unit: .hour),
                            y: .value("Profit", Self.barHeight(h, top: top)),
                            width: .ratio(0.78))
                        .foregroundStyle(base.opacity(on ? 1 : 0.55))
                        .cornerRadius(3)
                }
            }
            .chartYScale(domain: -top...top)
            .chartXAxis {
                AxisMarks(values: .stride(by: .hour, count: 6)) { v in
                    AxisValueLabel {
                        if let d = v.as(Date.self) { Text(Format.hourLabel(d)).font(.caption2).foregroundStyle(Theme.muted) }
                    }
                }
            }
            .chartYAxis(.hidden)
            .chartXSelection(value: $picked.animation(.easeOut(duration: 0.15)))
            .frame(height: 130)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Profit by hour, last 24 hours")
            .accessibilityValue(played.map { "\(Format.hourLabel($0.start)) \(Format.money($0.profitCents))" }.joined(separator: ", "))

            if let s = selected {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(Format.hourLabel(s.start))–\(Format.hourLabel(s.start.addingTimeInterval(3600)))")
                            .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                        Text(s.bets == 0 ? "No bets settled" : "\(s.wins) of \(s.bets) bets won")
                            .font(.caption).foregroundStyle(Theme.muted)
                    }
                    Spacer()
                    Text(s.bets == 0 ? "—" : Format.money(s.profitCents))
                        .font(.headline.weight(.bold)).monospacedDigit()
                        .foregroundStyle(s.bets == 0 ? Theme.muted : s.profitCents >= 0 ? Theme.upText : Theme.downText)
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                .frame(minHeight: 44)
                .background(Theme.hairline.opacity(0.6), in: RoundedRectangle(cornerRadius: 12))
                .accessibilityElement(children: .combine)
            }

            if !played.isEmpty, let best = played.max(by: { $0.profitCents < $1.profitCents }),
               let worst = played.min(by: { $0.profitCents < $1.profitCents }) {
                HStack(spacing: 8) {
                    tile("Hours up", "\(played.filter { $0.profitCents >= 0 }.count) of \(played.count)", Theme.upText)
                    tile("Best hour", "\(Format.hourLabel(best.start)) \(Format.money(best.profitCents))", best.profitCents >= 0 ? Theme.upText : Theme.downText)
                    tile("Worst hour", "\(Format.hourLabel(worst.start)) \(Format.money(worst.profitCents))", worst.profitCents >= 0 ? Theme.upText : Theme.downText)
                }
            }
        }
    }

    /// Dollars to draw: none for an hour with no bets, and at least 4% of the scale for a tiny result so it still shows.
    static func barHeight(_ h: Analytics.HourBar, top: Double) -> Double {
        guard h.bets > 0 else { return 0 }
        let v = h.profitCents / 100, floor = top * 0.04
        return abs(v) >= floor ? v : (v >= 0 ? floor : -floor)
    }

    private func tile(_ label: String, _ value: String, _ color: Color) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption).foregroundStyle(Theme.muted)
            Text(value).font(.footnote.weight(.bold)).monospacedDigit().foregroundStyle(color)
                .lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 10).padding(.vertical, 8)
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Theme.hairline, lineWidth: 1))
        .accessibilityElement(children: .combine)
    }
}
