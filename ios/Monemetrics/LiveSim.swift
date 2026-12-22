import Foundation

/// Dec 19, 2026 (the owner: "tied to me simulating a larger balance ... exactly our current setup ... what would right now be
/// for an hour if I deposited $50"): the live setup replayed on paper at any starting amount. It takes every paper round of
/// a rule the bot can put live, in the order they were bought, and keeps only what the live bot would have bought:
/// - the rule was live at that moment: 2+ paper wins, paper $1+ ahead of its $3 start, last settled paper round a win;
/// - the price is not 66-75%;
/// - the rule is not past its day stop (2 bets' worth, $4 at least), today is not down 20%, cash plus open is $1+;
/// - at most 20% of the account rides on one 15-minute round (a round's first bet is never cut).
/// Dec 19, 2026 (the owner: "it always should match what I'm getting but allow me to change that bet amount"): each bet is
/// the flat amount real money bets ($5), or the amount set in the app's Bet button, at
/// the paper price with Kalshi's fee; real money buys only at 50-60% (Fav72 at its own 72-79%).
/// Not replayed: the line checks at the moment of buying (the paper rounds don't keep the coin price), and order fills.
/// Dec 21, 2026 (the owner: "why did you say it's done when we aren't up like paper?!"): the card said "Live setup" but
/// replayed the Dec 19 promotion rules (any rule with 2+ paper wins going live at $5), which real money no longer does: since
/// Dec 21 6:15 AM PT only Hour fav and HYPE Late50 bet real money. It now replays exactly those two:
/// - Hour fav: rounds closing 4:00-4:45 PM and 2:00-2:45 AM Las Vegas time, at its current step ($10), $35 day stop;
/// - HYPE Late50: $0.25, $3 day stop, only while its last 15 paper bets are ahead (per $1);
/// - or the amount set in the app's Bet button, at the paper price with Kalshi's fee.
/// Not replayed: the line checks at the moment of buying, and order fills (the real copy can miss a round paper took).
enum LiveSim {
    /// The rules that bet real money now (src/lib/loose15.ts: Hour fav and the HYPE Late50 test).
    static let liveIDs: Set<String> = ["hourfav", "hype_late50"]
    static let floorCents = 100.0, late50TrendN = 15

    /// What real money bets on a live rule now: Hour fav's step ($15 from the Dec 22 2 AM PT window), HYPE Late50's $0.25 test.
    static func realBetCents(_ id: String) -> Double {
        switch id {
        case "hourfav": return 1500
        case "hype_late50": return 25
        default: return 0
        }
    }
    /// Each live rule's day stop at its real bet (Hour fav $50 at $15, HYPE Late50 $3), scaled with the Bet button.
    static func dayStopCents(_ id: String, bet: Double) -> Double {
        let real = realBetCents(id)
        let stop: Double = id == "hourfav" ? 5000 : 300
        return real > 0 ? stop * bet / real : stop
    }
    /// The bet the paper copies use: the amount the owner set (over 0), else real money's.
    static func betCents(_ id: String, override: Double) -> Double { override > 0 ? override : realBetCents(id) }

    /// Hour fav's windows: rounds closing in the 0:00 and 10:00 UTC hours (4 PM and 2 AM Las Vegas time).
    static func hourfavRound(_ close: Date) -> Bool {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return [0, 10].contains(c.component(.hour, from: close))
    }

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
        for r in rules where liveIDs.contains(r.id) {
            let settled = r.bets.filter { $0.result != nil }
            var all = settled
            if let o = r.open, !all.contains(where: { $0.id == o.id }) { all.append(o) }
            for b in all.sorted(by: { $0.placedAt < $1.placedAt }) {
                if r.id == "hourfav" {
                    guard hourfavRound(b.closeTime) else { continue }
                } else {
                    let done = settled.filter { $0.closeTime <= b.placedAt && $0.stakeCents > 0 }.sorted { $0.closeTime < $1.closeTime }.suffix(late50TrendN)
                    let net = done.reduce(0) { $0 + ($1.profitCents ?? 0) / $1.stakeCents }
                    guard done.count >= late50TrendN, net > 0 else { continue }
                }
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
            guard cash + held >= floorCents else { continue }
            let flat = betCents(r.id, override: override)
            // Bets still open count as lost against the rule's day stop (as the bot does).
            let openHere = open.filter { $0.ruleID == r.id }.reduce(0) { $0 + $1.cost }
            guard day[r.id, default: 0] - openHere - flat >= -dayStopCents(r.id, bet: flat) - 0.5 else { continue }
            let bet = min(flat, max(0, cash - 10))
            let round = b.ticker.split(separator: "-").dropFirst().first.map(String.init) ?? b.ticker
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
