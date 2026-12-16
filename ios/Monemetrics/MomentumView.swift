import SwiftUI

/// History's "Momentum test" filter (Dec 14, the owner: "Show the momentum test results in the app instead of paper
/// trading"): the live record of the $1 extra, next to the hours without it, then every test bet.
struct MomentumSection: View {
    @Environment(AppModel.self) private var model
    var trades: [Trade]

    private var record: MomentumRecord { Analytics.momentumRecord(trades) }
    private var tests: [Trade] { trades.filter(\.isMomentumTest) }

    var body: some View {
        let r = record
        VStack(spacing: 0) {
            VStack(spacing: 6) {
                Text(r.testBets == 0 ? "No test bets yet" : "\(r.testWins) of \(r.testBets) won")
                    .font(.title2.weight(.heavy)).monospacedDigit().foregroundStyle(Theme.text)
                if r.testBets > 0 {
                    (Text("Test money ").foregroundColor(Theme.muted)
                     + Text(Format.money(r.extraProfitCents)).foregroundColor(Theme.moneyText(r.extraProfitCents)).bold())
                        .font(.subheadline).monospacedDigit()
                }
                Text(r.otherBets == 0 ? "Other hours: none logged yet" : "Other hours: \(r.otherWins) of \(r.otherBets) won")
                    .font(.subheadline).monospacedDigit().foregroundStyle(Theme.muted)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 18).padding(.horizontal, 16)
            .background(Theme.band, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Theme.hairline, lineWidth: 1))
            .accessibilityElement(children: .combine)

            Text("When Bitcoin is already moving away from the line, more than 0.2% in the 5 minutes before the bet, the hour bets $100 this week (it was an extra $1 before Dec 15). Choppy hours stay at $25 and Wild hours at $1, and every bet is held to the close. Not after a big jump our way last hour. Before the test, \(Analytics.momentumReplay.wins) of \(Analytics.momentumReplay.bets) of those hours won.")
                .font(.footnote).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 12)

            if tests.isEmpty {
                Text(trades.contains { $0.momentumExtraCents != nil } ? "The first test bet comes in an hour where Bitcoin is already moving away from the line." : "Loading the test's first hours…")
                    .font(.subheadline).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                    .padding(.top, 20)
            } else {
                VStack(spacing: 0) {
                    ForEach(tests) { t in
                        BetRow(trade: t, isMoneyMaker: true, kind: model.feed.map { Analytics.hourKind(widthPct: t.widthPct, rules: $0.rules) }.map { $0 == .none ? .other : $0 })
                    }
                }
                .padding(.top, 16)
            }
        }
        .padding(.horizontal, 20).padding(.top, 20)
    }
}
