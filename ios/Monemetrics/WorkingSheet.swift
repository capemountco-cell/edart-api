import SwiftUI

/// "Is it working?": opens part-way up (about 60%) over the Now screen; pull it up for comeback mode and research.
/// One verdict card (won of bets, a square per bet) and one compact row per hour type.
struct WorkingSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                header
                verdictCard
                kindRows
                HStack(alignment: .top, spacing: 10) {
                    comebackCard
                    researchCard
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 18)
            .padding(.bottom, 32)
        }
        .scrollIndicators(.hidden)
        .background(Theme.surface)
        .presentationDetents([.fraction(0.62), .large])
        .presentationDragIndicator(.visible)
        .presentationBackground(Theme.surface)
        .presentationCornerRadius(28)
        .preferredColorScheme(.dark)
    }

    private var header: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text("MONEY-MAKER · TODAY").font(.caption.weight(.semibold)).tracking(0.6).foregroundStyle(Theme.muted)
                Text("Is it working?").font(.title2.weight(.bold)).foregroundStyle(Theme.text)
            }
            Spacer()
            Button { dismiss() } label: {
                Image(systemName: "xmark").font(.system(size: 15, weight: .bold)).foregroundStyle(Theme.text)
                    .frame(width: 44, height: 44).background(Theme.surface2, in: Circle())
            }
            .accessibilityLabel("Close")
        }
    }

    // MARK: Verdict

    private var verdictCard: some View {
        let t = model.today
        let pct = t.moneyMakerBets == 0 ? 0 : Double(t.moneyMakerWins) / Double(t.moneyMakerBets) * 100
        let verdict: (String, Color, Color) = t.moneyMakerBets == 0 ? ("WAITING", Theme.nowRing, Theme.nowFill)
            : pct >= 95 ? ("YES", Color(red: 0.02, green: 0.18, blue: 0.11), Theme.upText)
            : pct >= 90 ? ("CLOSE", Theme.nowRing, Theme.nowFill)
            : ("NOT YET", Theme.downText, Theme.downFill)
        let results = todayResults
        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text(t.moneyMakerBets == 0 ? "No bets yet" : "\(t.moneyMakerWins) of \(t.moneyMakerBets) won")
                    .font(.system(size: 30, weight: .bold, design: .rounded)).monospacedDigit().foregroundStyle(Theme.text)
                Spacer()
                Text(verdict.0).font(.caption.weight(.bold)).foregroundStyle(verdict.1)
                    .padding(.horizontal, 8).padding(.vertical, 4)
                    .background(verdict.2, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            }
            if !results.isEmpty {
                HStack(spacing: 4) {
                    ForEach(Array(results.enumerated()), id: \.offset) { _, won in
                        RoundedRectangle(cornerRadius: 3, style: .continuous)
                            .fill(won ? Theme.upText : Theme.downText)
                            .frame(maxWidth: .infinity).frame(height: 14)
                    }
                }
                .accessibilityLabel("One square per bet today, \(t.moneyMakerWins) won, \(t.moneyMakerBets - t.moneyMakerWins) lost")
            }
            Text("Favourite at 90–95%, held to the close · \(model.streak) wins in a row")
                .font(.caption).foregroundStyle(Theme.muted)
        }
        .padding(.horizontal, 16).padding(.vertical, 14)
        .background(Theme.ground, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    // MARK: Hour types, one row each

    private var kindRows: some View {
        let rows = model.kindsToday
        return VStack(alignment: .leading, spacing: 0) {
            Text("BY HOUR TYPE").font(.caption.weight(.semibold)).tracking(0.6).foregroundStyle(Theme.muted).padding(.bottom, 2)
            ForEach(Array(rows.enumerated()), id: \.element.id) { i, d in
                HStack(spacing: 10) {
                    RoundedRectangle(cornerRadius: 3).fill(Theme.kindColor(d.kind)).frame(width: 10, height: 10)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(title(d)).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                        Text(detail(d)).font(.caption).foregroundStyle(d.losses > 0 ? Theme.downText : Theme.muted)
                    }
                    Spacer()
                    if d.bets == 0 {
                        Text("Waiting").font(.caption.weight(.semibold)).foregroundStyle(Theme.nowRing)
                            .padding(.horizontal, 8).padding(.vertical, 4)
                            .background(Theme.nowFill, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                    } else {
                        Text(Format.money(d.profitCents)).font(.system(.body, design: .rounded).weight(.bold)).monospacedDigit()
                            .foregroundStyle(Theme.moneyText(d.profitCents))
                    }
                }
                .padding(.vertical, 11)
                .overlay(alignment: .bottom) {
                    if i < rows.count - 1 { Rectangle().fill(Color.white.opacity(0.08)).frame(height: 1) }
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func title(_ d: Analytics.KindDay) -> String {
        let size = model.feed.flatMap { Analytics.betCents(for: d.kind, rules: $0.rules, balanceCents: $0.balanceCents) }.map { " · " + Format.stake($0) } ?? ""
        switch d.kind {
        case .calm: return "Still" + size
        case .calmBest: return "Sweet spot" + size
        case .nearCalm: return "Mild" + size
        case .band: return "Choppy" + size
        case .other, .none: return "Wild" + size
        }
    }

    private func detail(_ d: Analytics.KindDay) -> String {
        if d.bets == 0 { return Analytics.replayWinPct(d.kind).map { String(format: "No bets yet · %.1f%% in replay", $0) } ?? "No bets yet" }
        return d.losses == 0 ? "\(d.wins) of \(d.bets) won" : "\(d.wins) of \(d.bets) won · \(d.losses) lost"
    }

    // MARK: Comeback and research (seen when pulled up)

    private var comebackCard: some View {
        let c = model.feed?.rules.comeback
        let w = model.comebackWins
        return smallCard(title: "Comeback", tag: w == nil ? "Off" : "On", tagFg: w == nil ? Theme.muted : Theme.nowRing,
                         tagBg: w == nil ? Theme.surface2 : Theme.nowFill,
                         value: w.map { "\($0) of \(c?.wins ?? 3) back" } ?? "\(model.streak) in a row",
                         note: c.map { "\(Format.stake($0.smallCents)) jumpy bets after a loss until \($0.wins) wins (Still and Sweet spot keep their bet)" } ?? "Not set")
    }

    private var researchCard: some View {
        let t = model.today
        return smallCard(title: "Research", tag: "1¢ tests", tagFg: Theme.infoText, tagBg: Theme.infoFill,
                         value: t.researchBets == 0 ? "0 today" : "\(t.researchBets) · \(Format.money(t.researchCents))",
                         note: "Kept apart from the money-maker")
    }

    private func smallCard(title: String, tag: String, tagFg: Color, tagBg: Color, value: String, note: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(title).font(.footnote.weight(.semibold)).foregroundStyle(Theme.text)
                Spacer()
                Text(tag).font(.caption2.weight(.semibold)).foregroundStyle(tagFg)
                    .padding(.horizontal, 7).padding(.vertical, 3)
                    .background(tagBg, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            }
            Text(value).font(.system(size: 22, weight: .bold, design: .rounded)).monospacedDigit().foregroundStyle(Theme.text)
                .lineLimit(1).minimumScaleFactor(0.7)
            Text(note).font(.caption).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .background(Theme.ground, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    /// Today's money-maker results, oldest first.
    private var todayResults: [Bool] {
        let start = Analytics.startOfDay(model.now)
        return model.trades
            .filter { Analytics.isMoneyMaker($0, series: model.series) && $0.closedAt >= start }
            .sorted { $0.openedAt < $1.openedAt }
            .map(\.won)
    }
}
