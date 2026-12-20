import Foundation

/// Dec 19, 2026 (the owner: "tied to me simulating a larger balance ... exactly our current setup ... what would right now be
/// for an hour if I deposited $50"): the live setup replayed on paper at any starting amount. It takes every paper round of
/// a rule the bot can put live, in the order they were bought, and keeps only what the live bot would have bought:
/// - the rule was live at that moment: 2+ paper wins, paper $1+ ahead of its $3 start, last settled paper round a win;
/// - the price is not 66-75%;
/// - the rule is not past its day stop (2 bets' worth, $4 at least), today is not down 20%, cash plus open is $1+;
/// - at most 20% of the account rides on one 15-minute round (a round's first bet is never cut).
/// Dec 19, 2026 (the owner: "it always should match what I'm getting but allow me to change that bet amount"): each bet is
/// the flat amount real money bets ($5; $1 HYPE Mid50/Late50; $0.25 Fav72), or the amount set in the app's Bet button, at
/// the paper price with Kalshi's fee; real money buys only at 50-60% (Fav72 at its own 72-79%).
/// Not replayed: the line checks at the moment of buying (the paper rounds don't keep the coin price), and order fills.
enum LiveSim {
    /// The rules the bot can put live (monemetrics-app PROMOTABLE_IDS), used when the feed doesn't say.
    static let promotableIDs: Set<String> = ["early50", "eth_early50", "eth_mid65", "eth_fav55", "eth_late55", "hype_mid50", "hype_late50",
                                            "hype_early55", "bnb_late65", "bnb_late50", "bnb_fav85", "doge_late60", "doge_mid50", "xrp_late60",
                                            "sol_early50", "sol_late60", "zec_mid50", "fav72"]
    static let share = 0.1, minBetCents = 200.0, ruleDayStopCents = 400.0, dayStop = 0.2, roundCap = 0.2, floorCents = 100.0

    /// What real money bets on a live rule now (src/lib/loose15.ts promoBet): $5, $1 HYPE Mid50/Late50, $0.25 Fav72.
    static func realBetCents(_ id: String) -> Double {
        switch id {
        case "fav72": return 25
        case "hype_mid50", "hype_late50": return 100
        default: return 500
        }
    }
    /// The bet the paper copies use: the amount the owner set (over 0), else real money's.
    static func betCents(_ id: String, override: Double) -> Double { override > 0 ? override : realBetCents(id) }
    /// Real money buys only at 50-60% (PROMOTED_LIVE_PRICE), Fav72 inside its own band.
    static func realPriceOK(_ id: String, _ priceCents: Double) -> Bool { id == "fav72" || (50...60).contains(priceCents) }

    struct Bet: Equatable, Identifiable {
        var rule: String
        var label: String
        var placedAt: Date
        var closeTime: Date
        var costCents: Double
        var profitCents: Double
        var won: Bool
        var id: String { rule + "|" + label + "|" + String(placedAt.timeIntervalSince1970) }
    }

    struct Run: Equatable {
        var startCents: Double
        var bets: [Bet] = []
        /// Bets still open (bought, round not settled), at cost.
        var openCents: Double = 0
        var profitCents: Double { bets.reduce(0) { $0 + $1.profitCents } }
        var endCents: Double { startCents + profitCents }
        var wins: Int { bets.filter(\.won).count }
        func points(from start: Date) -> [Analytics.Point] {
            var out = [Analytics.Point(date: start, cents: startCents)]
            var b = startCents
            for x in bets.sorted(by: { $0.closeTime < $1.closeTime }) { b += x.profitCents; out.append(Analytics.Point(date: x.closeTime, cents: b)) }
            return out
        }
    }

    static func feeCents(_ contracts: Double, _ priceCents: Double) -> Double {
        let p = priceCents / 100
        return (7 * contracts * p * (1 - p) - 1e-9).rounded(.up)
    }

    /// The bets the live bot would have copied, oldest first, settled or open.
    static func candidates(_ rules: [PaperRule]) -> [(rule: PaperRule, bet: PaperRule.Bet)] {
        var out: [(rule: PaperRule, bet: PaperRule.Bet)] = []
        for r in rules where r.promotable ?? promotableIDs.contains(r.id) {
            let settled = r.bets.filter { $0.result != nil }
            var all = settled
            if let o = r.open, !all.contains(where: { $0.id == o.id }) { all.append(o) }
            for b in all.sorted(by: { $0.placedAt < $1.placedAt }) {
                let done = settled.filter { $0.closeTime <= b.placedAt }
                let wins = done.filter { $0.result == "won" }.count
                let bal = r.startCents + done.reduce(0) { $0 + ($1.profitCents ?? 0) }
                let last = done.max(by: { $0.closeTime < $1.closeTime })
                guard wins >= 2, bal > r.startCents + 100, last?.result == "won" else { continue }
                guard !(66...75).contains(b.priceCents), realPriceOK(r.id, b.priceCents) else { continue }
                out.append((r, b))
            }
        }
        return out.sorted { $0.bet.placedAt < $1.bet.placedAt }
    }

    static func run(_ rules: [PaperRule], since: Date, startCents: Double, betCents override: Double = 0, now: Date = Date()) -> Run {
        var run = Run(startCents: startCents)
        var cash = startCents
        struct Open { var close: Date; var ruleID: String; var rule: String; var label: String; var placed: Date; var cost: Double; var payout: Double; var settled: Bool }
        var open: [Open] = []
        var day: [String: Double] = [:]
        var dayKey = Analytics.startOfDay(since)
        func settle(upTo t: Date) {
            for i in open.indices where open[i].close <= t && open[i].settled {
                let o = open[i]
                cash += o.payout
                day[o.ruleID, default: 0] += o.payout - o.cost
                run.bets.append(Bet(rule: o.rule, label: o.label, placedAt: o.placed, closeTime: o.close, costCents: o.cost, profitCents: o.payout - o.cost, won: o.payout > o.cost))
            }
            open.removeAll { $0.close <= t && $0.settled }
        }
        for (r, b) in candidates(rules) where b.placedAt >= since && b.placedAt <= now {
            settle(upTo: b.placedAt)
            let d = Analytics.startOfDay(b.placedAt)
            if d != dayKey { dayKey = d; day = [:] }
            let held = open.reduce(0) { $0 + $1.cost }
            let worth = cash + held
            let today = day.values.reduce(0, +)
            guard worth >= floorCents, !(worth - today > 0 && today <= -dayStop * (worth - today)) else { continue }
            let flat = betCents(r.id, override: override)
            guard day[r.id, default: 0] > -max(100, 2 * flat) else { continue }
            var bet = min(flat, max(0, cash - 10))
            let round = b.ticker.split(separator: "-").dropFirst().first.map(String.init) ?? b.ticker
            let used = open.filter { ($0.label.split(separator: "|").first.map(String.init) ?? "") == round }.reduce(0) { $0 + $1.cost }
            if used > 0 {
                let room = (roundCap * worth - used).rounded(.down)
                if room < 100 { continue }
                bet = min(bet, room)
            }
            guard bet >= 25 else { continue }
            let contracts = (bet / b.priceCents * 100).rounded(.down) / 100
            guard contracts > 0 else { continue }
            let cost = contracts * b.priceCents + feeCents(contracts, b.priceCents)
            cash -= cost
            let payout = b.result == "won" ? contracts * 100 : 0
            open.append(Open(close: b.closeTime, ruleID: r.id, rule: r.name, label: round + "|" + b.label, placed: b.placedAt, cost: cost, payout: payout, settled: b.result != nil))
        }
        settle(upTo: .distantFuture)
        run.openCents = open.reduce(0) { $0 + $1.cost }
        run.bets = run.bets.map { var x = $0; x.label = String(x.label.split(separator: "|").dropFirst().joined(separator: "|")); return x }
        run.bets.sort { $0.closeTime < $1.closeTime }
        return run
    }
}
