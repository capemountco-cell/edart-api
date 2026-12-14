import SwiftUI

/// History's "Sold early" filter (Dec 14, the owner: "Show the sell-early results in the History tab"): the $100 bets the
/// bot sold before the close because their price fell to 50% or lower, next to what holding would have made.
struct SellEarlySection: View {
    @Environment(AppModel.self) private var model
    var trades: [Trade]

    private var record: SellEarlyRecord { Analytics.sellEarlyRecord(trades) }
    private var sold: [Trade] { trades.filter(\.isSoldEarly) }

    var body: some View {
        let r = record
        VStack(spacing: 0) {
            VStack(spacing: 6) {
                Text(r.sold == 0 ? "Nothing sold early yet" : "Sold early \(r.sold) time\(r.sold == 1 ? "" : "s")")
                    .font(.title2.weight(.heavy)).monospacedDigit().foregroundStyle(Theme.text)
                if r.compared > 0 {
                    (Text(r.savedCents >= 0 ? "Saved " : "Cost ").foregroundColor(Theme.muted)
                     + Text(Format.money(abs(r.savedCents))).foregroundColor(Theme.moneyText(r.savedCents)).bold()
                     + Text(" vs holding").foregroundColor(Theme.muted))
                        .font(.subheadline).monospacedDigit()
                    Text("\(r.wouldHaveLost) would have lost · \(r.wouldHaveWon) would have won")
                        .font(.subheadline).monospacedDigit().foregroundStyle(Theme.muted)
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 18).padding(.horizontal, 16)
            .background(Theme.band, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Theme.hairline, lineWidth: 1))
            .accessibilityElement(children: .combine)

            Text("A $\(Analytics.sellEarly.minBetDollars) bet is sold before the close only when its price falls to \(Analytics.sellEarly.atPct)% or lower, when a loss is more likely than a win. Every other bet is held to the close. Test ends \(Analytics.sellEarly.ends).")
                .font(.footnote).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 12)

            if sold.isEmpty {
                Text(model.feed == nil ? "Loading…" : "A sale shows here the hour it happens.")
                    .font(.subheadline).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
                    .padding(.top, 20)
            } else {
                VStack(spacing: 0) {
                    ForEach(sold) { t in
                        VStack(spacing: 0) {
                            BetRow(trade: t, isMoneyMaker: true, kind: model.feed.map { Analytics.hourKind(widthPct: t.widthPct, rules: $0.rules) }.map { $0 == .none ? .other : $0 })
                            HStack {
                                Text("Holding would have")
                                Spacer()
                                if let h = t.heldProfitCents {
                                    Text(Format.money(h)).foregroundStyle(Theme.moneyText(h)).bold()
                                } else {
                                    Text("settling…")
                                }
                            }
                            .font(.footnote).monospacedDigit().foregroundStyle(Theme.muted)
                            .padding(.leading, 22).padding(.bottom, 10)
                            .accessibilityElement(children: .combine)
                        }
                    }
                }
                .padding(.top, 16)
            }
        }
        .padding(.horizontal, 20).padding(.top, 20)
    }
}
