import SwiftUI

/// Dec 24, 2026 (the owner: "how far along is paper from going live, we need to add something like that in the app so I can
/// see how far along paper is"): every 15-minute rule's standing on the bot's stricter paper test, closest to live first.
/// A rule bets $0.25 of real money only while it has 100+ paper bets in 7 days and both its last 100 and its whole week are
/// ahead, scored at each price + 2% with Kalshi's fee (what real fills cost). "To go" is what its $1-a-bet paper account
/// still has to win back; the bar fills as it closes in on going live.
struct GoingLiveCard: View {
    var rules: [PaperRule]
    @State private var standings: [String: PaperRule.Strict] = [:]

    struct Row: Identifiable {
        var id: String
        var name: String
        var s: PaperRule.Strict
        /// Dollars (per $1 bet) still to win back; 0 once both records are ahead.
        var toGo: Double { s.ok ? 0 : max(0, -min(s.lastNet, s.weekNet)) }
        var betsShort: Int { max(0, s.needBets - s.bets) }
        /// 0...1: half for having enough bets, half for being ahead (a $10 hole reads as empty).
        var progress: Double {
            if s.ok { return 1 }
            let count = min(1, Double(s.bets) / Double(max(1, s.needBets)))
            let money = s.lastNet > 0 && s.weekNet > 0 ? 1 : max(0, 1 - toGo / 10)
            return count * 0.5 + money * 0.5
        }
    }

    static func rows(_ standings: [String: PaperRule.Strict], names: [String: String]) -> [Row] {
        standings.map { Row(id: $0.key, name: names[$0.key] ?? $0.key, s: $0.value) }
            .sorted { a, b in a.s.ok != b.s.ok ? a.s.ok : (a.progress != b.progress ? a.progress > b.progress : a.name < b.name) }
    }

    var body: some View {
        content.task {
            // Every minute while the Paper tab is open (the server recomputes at most every 5 minutes).
            while !Task.isCancelled {
                if let s = try? await StrictClient().fetch() { standings = s }
                try? await Task.sleep(nanoseconds: 60_000_000_000)
            }
        }
    }

    @ViewBuilder private var content: some View {
        let rows = Self.rows(standings, names: Dictionary(rules.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a }))
        if !rows.isEmpty {
            let live = rows.filter { $0.s.ok }.count
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("Going live").font(.headline).foregroundStyle(Theme.text)
                    Spacer()
                    Text("\(live) of \(rows.count) live").font(.footnote.weight(.semibold).monospacedDigit())
                        .foregroundStyle(live > 0 ? Theme.win : Theme.muted)
                }
                ForEach(rows) { row($0) }
                Text("Live = $0.25 real bets. Needs 100+ paper bets in 7 days, with the last 100 and the whole week both ahead after fees, at real prices (+2%). \"To go\" is what its $1-a-bet paper record still has to win back.")
                    .font(.caption).foregroundStyle(Theme.muted)
            }
            .padding(16)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .padding(.horizontal, 16).padding(.top, 18)
        } else {
            // Something on screen so the fetch below runs before the first standings arrive.
            Color.clear.frame(height: 1)
        }
    }

    private func row(_ r: Row) -> some View {
        let color = r.s.ok ? Theme.win : (r.progress >= 0.75 ? Color.orange : Theme.loss)
        let status: String = {
            if r.s.ok { return "LIVE" }
            if r.betsShort > 0 && r.toGo == 0 { return "\(r.betsShort) bets to go" }
            if r.betsShort > 0 { return "\(r.betsShort) bets + \(Format.money(r.toGo * 100, signed: false)) to go" }
            return "\(Format.money(r.toGo * 100, signed: false)) to go"
        }()
        return VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(r.name).font(.subheadline.weight(.medium)).foregroundStyle(Theme.text).lineLimit(1)
                Spacer()
                Text(status).font(.caption.weight(.heavy).monospacedDigit()).foregroundStyle(color)
            }
            ProgressView(value: r.progress).tint(color)
            Text("Last \(min(r.s.bets, r.s.needBets)): \(Format.money(r.s.lastNet * 100)) · week: \(Format.money(r.s.weekNet * 100)) · \(r.s.bets) bets")
                .font(.caption.monospacedDigit()).foregroundStyle(Theme.muted).lineLimit(1).minimumScaleFactor(0.8)
        }
        .accessibilityElement(children: .combine)
    }
}
