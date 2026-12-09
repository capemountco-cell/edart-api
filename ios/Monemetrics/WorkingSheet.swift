import SwiftUI

/// "Is it working?": one card per question about today's money-maker, on a dark sheet.
struct WorkingSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Money-maker · today")
                    .font(.callout.weight(.medium))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 18).frame(minHeight: 44)
                    .background(Color.white.opacity(0.14), in: Capsule())
                Spacer()
                Button { dismiss() } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 44, height: 44)
                        .background(Color.white.opacity(0.14), in: Circle())
                }
                .accessibilityLabel("Close")
            }
            .padding(.horizontal, 20)
            .padding(.top, 20)
            .padding(.bottom, 32)

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text("Is it working?")
                        .font(.system(size: 32, weight: .bold))
                        .foregroundStyle(Theme.text)
                        .padding(.horizontal, 8).padding(.bottom, 4)
                    pickingCard
                    ForEach(model.kindsToday) { kindCard($0) }
                    comebackCard
                    researchCard
                }
                .padding(.horizontal, 16)
                .padding(.top, 28)
                .padding(.bottom, 40)
            }
            .background(Theme.surface)
            .clipShape(UnevenRoundedRectangle(topLeadingRadius: 32, topTrailingRadius: 32, style: .continuous))
        }
        .background(Theme.sheetTop.ignoresSafeArea())
        .presentationDragIndicator(.visible)
    }

    // MARK: Cards

    private var pickingCard: some View {
        let t = model.today
        let lost = t.moneyMakerBets - t.moneyMakerWins
        let pct = t.moneyMakerBets == 0 ? 0 : Double(t.moneyMakerWins) / Double(t.moneyMakerBets) * 100
        let verdict: (String, Chip.Tone)
        if t.moneyMakerBets == 0 { verdict = ("No bets yet", .plain) }
        else if pct >= 95 { verdict = ("Yes", .up) }
        else if pct >= 90 { verdict = ("Close", .wait) }
        else { verdict = ("Not yet", .down) }
        let results = todayResults
        return QuestionCard(title: "Picking the winner", verdict: verdict.0, tone: verdict.1,
                            detail: "Favourite at 90–95%, held to the close",
                            value: "\(t.moneyMakerWins) of \(t.moneyMakerBets) today",
                            valueColor: lost == 0 && t.moneyMakerBets > 0 ? Theme.upText : Theme.text) {
            if !results.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 3) {
                        ForEach(Array(results.enumerated()), id: \.offset) { _, won in
                            RoundedRectangle(cornerRadius: 3, style: .continuous)
                                .fill(won ? Theme.win : Theme.loss)
                                .frame(maxWidth: .infinity)
                                .frame(height: 18)
                        }
                    }
                    .accessibilityHidden(true)
                    Text("One square per bet today, green won, red lost").font(.caption).foregroundStyle(Theme.muted)
                }
                .padding(.top, 4)
            }
        }
    }

    private func kindCard(_ d: Analytics.KindDay) -> some View {
        let size = model.feed.flatMap { Analytics.betCents(for: d.kind, rules: $0.rules) }
        let title: String
        let detail: String
        switch d.kind {
        case .calm:
            title = "\(size.map(Format.stake) ?? "") calm bets"
            detail = d.bets == 0 ? "No calm hour yet today. In the 31-day replay calm hours won 97.3%." : "Calm hours, width under 0.55%"
        case .nearCalm:
            title = "\(size.map(Format.stake) ?? "") near-calm bets"
            detail = "Just above calm, width 0.55–0.7%"
        case .band:
            title = "\(size.map(Format.stake) ?? "") band bets"
            detail = "Jumpy hours, width 0.7–1.2%"
        case .other, .none:
            title = "\(size.map(Format.stake) ?? "") other jumpy bets"
            detail = "Jumpy hours outside the band"
        }
        let verdict: (String, Chip.Tone) = d.bets == 0 ? ("Waiting", .wait) : (d.losses == 0 ? ("Yes", .up) : ("\(d.losses) lost", .down))
        return QuestionCard(title: title.trimmingCharacters(in: .whitespaces), verdict: verdict.0, tone: verdict.1, detail: detail,
                            value: d.bets == 0 ? "0 bets" : "\(d.wins) of \(d.bets) won · \(Format.money(d.profitCents))",
                            valueColor: Theme.text) { EmptyView() }
    }

    private var comebackCard: some View {
        let c = model.feed?.rules.comeback
        let w = model.comebackWins
        return QuestionCard(title: "Comeback mode", verdict: w == nil ? "Off" : "On", tone: w == nil ? .plain : .wait,
                            detail: c.map { "After a loss, bets drop to \(Format.stake($0.smallCents)) until \($0.wins) wins in a row" } ?? "Not set",
                            value: w.map { "\($0) of \(c?.wins ?? 3) wins back" } ?? "\(model.streak) wins in a row",
                            valueColor: Theme.text) { EmptyView() }
    }

    private var researchCard: some View {
        let t = model.today
        return QuestionCard(title: "Research tests", verdict: "1¢ tests", tone: .info,
                            detail: "Small test bets, kept apart from the money-maker",
                            value: t.researchBets == 0 ? "0 trades today" : "\(t.researchBets) trades · \(Format.money(t.researchCents))",
                            valueColor: Theme.text) { EmptyView() }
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

/// A grey card with a question, a verdict chip, a line of detail and the number that answers it.
struct QuestionCard<Extra: View>: View {
    var title: String
    var verdict: String
    var tone: Chip.Tone
    var detail: String
    var value: String
    var valueColor: Color
    @ViewBuilder var extra: () -> Extra

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top, spacing: 12) {
                Text(title).font(.title3.weight(.semibold)).foregroundStyle(Theme.text)
                Spacer(minLength: 8)
                Chip(text: verdict, tone: tone)
            }
            Text(detail).font(.subheadline).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            Text(value)
                .font(.system(size: 30, weight: .semibold)).monospacedDigit()
                .foregroundStyle(valueColor)
                .minimumScaleFactor(0.6).lineLimit(1)
                .padding(.top, 6)
            extra()
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.ground, in: RoundedRectangle(cornerRadius: Theme.bigRadius, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}
