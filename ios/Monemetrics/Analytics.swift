import Foundation

/// All the numbers the app shows, computed from the feed. Pure functions so they can be unit tested.
enum Analytics {
    static let lasVegas = TimeZone(identifier: "America/Los_Angeles")!

    static var calendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = lasVegas
        return c
    }

    /// Dec 18: the Hourly70 test buys the same series at 30-80% (src/lib/hourly70.ts ownLo/ownHi), so its bets are left out:
    /// the money-maker buys at 85%+.
    static func isMoneyMaker(_ t: Trade, series: String) -> Bool { t.ticker.hasPrefix(series + "-") && t.boughtAtCents > 80 }

    // MARK: Bet grades (Dec 18)

    /// Dec 18 (the owner: "Aren't we going to modify hour types now that we have new names"): since Dec 18 the warning signs
    /// size the money-maker's bet (src/lib/hourly.ts signSizedCents), so bets are graded by them: Clean (0 signs, full size,
    /// at most half the cash), Caution (1 sign, at most 10% of the cash), Skip (2+ signs, no bet).
    enum Grade: String, CaseIterable, Identifiable {
        case clean, caution, skip
        var id: String { rawValue }
        init(signs n: Int) { self = n <= 0 ? .clean : n == 1 ? .caution : .skip }
        var name: String {
            switch self {
            case .clean: return "Clean"
            case .caution: return "Caution"
            case .skip: return "Skip"
            }
        }
        var signsText: String {
            switch self {
            case .clean: return "No warning signs"
            case .caution: return "1 warning sign"
            case .skip: return "2+ warning signs"
            }
        }
        var sizeText: String {
            switch self {
            case .clean: return "up to 20% of the cash"
            case .caution: return "no bet since Dec 18 (was at most 10%)"
            case .skip: return "no bet"
            }
        }
    }

    struct GradeDay: Equatable, Identifiable {
        var grade: Grade
        var bets = 0
        var wins = 0
        var profitCents: Double = 0
        var id: String { grade.rawValue }
    }

    /// Money-maker bets closed since `start`, by the warning signs the bot logged at the buy (bets with no logged count are left out).
    static func grades(_ trades: [Trade], series: String, since start: Date) -> [GradeDay] {
        var out = Dictionary(uniqueKeysWithValues: Grade.allCases.map { ($0, GradeDay(grade: $0)) })
        for t in trades where isMoneyMaker(t, series: series) && t.closedAt >= start {
            guard let n = t.signs else { continue }
            let g = Grade(signs: n)
            out[g]!.bets += 1
            if t.won { out[g]!.wins += 1 }
            out[g]!.profitCents += t.profitCents
        }
        return Grade.allCases.map { out[$0]! }
    }

    // MARK: Money makers (Dec 18)

    /// Dec 18 (the owner: "We have some real potential money makers now hope this is reflected in the app now"): the live
    /// rules. Hourly70 buys the hourly line priced 55-80% at :30 (src/lib/hourly70.ts); Band55 buys a 15-minute round's side
    /// priced 55-80% with 5-10 min left (src/lib/loose15.ts BAND55), live from Dec 18 6:20 AM PT at $0.25 a round.
    static func isHourly70(_ t: Trade, series: String) -> Bool {
        t.ticker.hasPrefix(series + "-") && t.boughtAtCents >= 55 && t.boughtAtCents <= 80
    }
    static let band55Since = Date(timeIntervalSince1970: 1_797_603_600) // 2026-12-18T14:20:00Z
    /// Rounds the live Band55 test needs before its raise check (the owner's daily check: 60+ rounds, 5+ points over break-even).
    static let band55CheckRounds = 60
    /// Dec 18 (the owner: "Any that has 3 wins should automatically go live at $0.25 bets until enough data is in to lift it
    /// to $1"): a promoted rule bets $1 once it has this many settled live rounds and its live total is ahead.
    static let promoLiftRounds = 20
    /// Dec 18 4:40 PM PT (the owner: "let's put Zec at $1"): promoted rules that bet $1 from the start (src/lib/loose15.ts PROMO_DOLLAR).
    static let promoDollar: Set<String> = [] // ZEC back to $0.25 (Dec 18 4:55 PM PT)

    /// When a 15-minute round closes, from its ticker (e.g. KXBTC15M-26DEC181515-15 = Dec 18 2026 3:15 PM New York).
    static func closeOfTicker(_ ticker: String) -> Date? {
        let parts = ticker.split(separator: "-")
        guard parts.count >= 2 else { return nil }
        let s = String(parts[1])
        guard s.count == 11 else { return nil }
        let months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]
        let ch = Array(s)
        guard let yy = Int(String(ch[0...1])), let mon = months.firstIndex(of: String(ch[2...4])),
              let dd = Int(String(ch[5...6])), let hh = Int(String(ch[7...8])), let mm = Int(String(ch[9...10])) else { return nil }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "America/New_York")!
        return cal.date(from: DateComponents(year: 2000 + yy, month: mon + 1, day: dd, hour: hh, minute: mm))
    }

    /// The paper rules the bot may promote (src/lib/loose15.ts PROMOTABLE): series, price band and seconds-left window.
    struct PromoDef { var id: String; var series: String; var lo: Double; var hi: Double; var smin: Double; var smax: Double }
    static let promotable: [PromoDef] = [
        .init(id: "early50", series: "KXBTC15M", lo: 50, hi: 60, smin: 610, smax: 869),
        .init(id: "eth_early50", series: "KXETH15M", lo: 50, hi: 60, smin: 600, smax: 869),
        .init(id: "eth_mid65", series: "KXETH15M", lo: 65, hi: 70, smin: 300, smax: 449),
        .init(id: "eth_fav55", series: "KXETH15M", lo: 55, hi: 60, smin: 450, smax: 599),
        .init(id: "eth_late55", series: "KXETH15M", lo: 55, hi: 75, smin: 180, smax: 299),
        .init(id: "hype_mid50", series: "KXHYPE15M", lo: 50, hi: 60, smin: 300, smax: 449),
        .init(id: "hype_late50", series: "KXHYPE15M", lo: 50, hi: 55, smin: 120, smax: 299),
        .init(id: "hype_early55", series: "KXHYPE15M", lo: 55, hi: 60, smin: 600, smax: 869),
        .init(id: "bnb_late65", series: "KXBNB15M", lo: 65, hi: 70, smin: 120, smax: 299),
        .init(id: "bnb_late50", series: "KXBNB15M", lo: 50, hi: 55, smin: 120, smax: 299),
        .init(id: "bnb_fav85", series: "KXBNB15M", lo: 85, hi: 90, smin: 180, smax: 299),
        .init(id: "doge_late60", series: "KXDOGE15M", lo: 55, hi: 70, smin: 60, smax: 179),
        .init(id: "doge_mid50", series: "KXDOGE15M", lo: 50, hi: 65, smin: 300, smax: 449),
        .init(id: "xrp_late60", series: "KXXRP15M", lo: 55, hi: 70, smin: 60, smax: 179),
        .init(id: "sol_early50", series: "KXSOL15M", lo: 50, hi: 55, smin: 600, smax: 869),
        .init(id: "sol_late60", series: "KXSOL15M", lo: 60, hi: 65, smin: 180, smax: 299),
        .init(id: "zec_mid50", series: "KXZEC15M", lo: 50, hi: 65, smin: 300, smax: 449),
    ]

    /// Which live 15-minute rule a trade belongs to, the bot's own way (src/lib/loose15.ts ruleOfFill): Bitcoin with over 605 s
    /// left = early50, under 240 s = late60, priced 81%+ = fav80, else band55; other coins by the promoted rule whose window
    /// and band fit. nil for anything else (and for Bitcoin 15-minute bets before Band55 went live).
    static let fav72Since = FeedDecoding.parseDate("2026-12-20T00:25:00Z")!
    static let hourfavSince = FeedDecoding.parseDate("2026-12-20T16:30:00Z")!
    /// When BTC 73-80's $0.25 real test started (src/lib/loose15.ts BTC7380_FROM).
    static let btc7380Since = FeedDecoding.parseDate("2026-12-22T05:50:00Z")!
    /// Hour fav's rounds close in UTC hours 0 and 10 (4:00-4:45 PM and 2:00-2:45 AM PT); same as LiveSim.hourfavRound.
    static func utcHour(_ d: Date) -> Int {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c.component(.hour, from: d)
    }
    /// When HYPE Late50's $0.25 real test started (src/lib/loose15.ts LATE50_TEST, Dec 21, 2026 8:35 AM PT).
    static let late50TestSince = Date(timeIntervalSince1970: 1_797_870_900)
    static func fifteenRule(_ t: Trade) -> String? {
        guard let close = closeOfTicker(t.ticker) else { return nil }
        let left = close.timeIntervalSince(t.openedAt)
        // Dec 21, 2026 4:35 PM PT (the owner: "How are we at $127 we lost? I thought we were winning?"): Hour fav's real bets
        // (any coin at 70-89%, Kalshi may fill down to 62%, 2-10 min left, rounds closing 4:00-4:45 PM and 2:00-2:45 AM PT)
        // were named ETH Fav55, HYPE Mid50 or Fav80 by time and price, or left out. Same match as the server (loose15.ts
        // ruleOfFill), checked first.
        if t.openedAt >= hourfavSince && left >= 100 && left <= 601 && t.boughtAtCents >= 62 && t.boughtAtCents <= 90
            && [0, 10].contains(utcHour(close)) { return "hourfav" }
        // Dec 21, 2026 9:50 PM PT (the owner: "Start the $0.25 real test on 73-80% now"): Bitcoin outside Hour fav's hours,
        // 5-10 min left, filled at 62-81% (same match as the server, loose15.ts ruleOfFill).
        if t.ticker.hasPrefix("KXBTC15M-") && t.openedAt >= btc7380Since && left >= 280 && left <= 601 && t.boughtAtCents >= 62
            && t.boughtAtCents <= 81 && ![0, 10].contains(utcHour(close)) { return "btc7380" }
        if t.ticker.hasPrefix("KXBTC15M-") {
            guard t.openedAt >= band55Since else { return nil }
            // Dec 20, 2026: Fav72 (live from Dec 19 4:25 PM PT, Bitcoin 72-79% at about 9 min left) was shown as Band55.
            if left >= 500 && left <= 561 && t.boughtAtCents >= 72 && t.boughtAtCents <= 80 && t.openedAt >= fav72Since { return "fav72" }
            if left > 605 { return "early50" }
            if left <= 240 { return "late60" }
            return t.boughtAtCents >= 81 ? "fav80" : "band55"
        }
        let p = t.boughtAtCents
        func dist(_ d: PromoDef) -> Double { p < d.lo ? d.lo - p : p > d.hi ? p - d.hi : 0 }
        return promotable.filter { t.ticker.hasPrefix($0.series + "-") && left >= $0.smin - 20 && left <= $0.smax + 1 }
            .min { dist($0) < dist($1) }?.id
    }

    /// The rule's short name for a 15-minute trade's row in History ("Band55", "ETH Mid65"), nil for other trades.
    static func fifteenName(_ t: Trade) -> String? {
        guard let r = fifteenRule(t) else { return nil }
        switch r {
        case "band55": return "Band55"
        case "late60": return "Late60"
        case "fav80": return "Fav80"
        case "early50": return "Early50"
        case "fav72": return "Fav72"
        case "hourfav": return "Hour fav"
        case "btc7380": return "BTC 73-80"
        default:
            let parts = r.split(separator: "_")
            guard parts.count == 2 else { return r }
            let coin = String(parts[0]).uppercased()
            let rest = String(parts[1])
            return coin + " " + rest.prefix(1).uppercased() + String(rest.dropFirst())
        }
    }

    /// A live rule on the Now tab: the money-maker, Hourly70, the three Bitcoin 15-minute tests, and every paper rule the bot
    /// promoted to real money (Dec 18 PM).
    struct LiveRule: Equatable, Hashable, Identifiable {
        var id: String
        var name: String
        var whenText: String
        var sizeText: String
        var isTest = true
        var promoted = false
        static let moneyMaker = LiveRule(id: "moneyMaker", name: "Money-maker", whenText: ":45 · line priced 90–95%",
                                         sizeText: "Clean up to 10% · any warning sign: no bet · half size after a losing day", isTest: false)
        static let hourly70 = LiveRule(id: "hourly70", name: "Hourly70", whenText: ":30 · line nearest 70%",
                                       sizeText: "Calm hours only, Bitcoin far from the line: 50% of the cash · otherwise no bet")
        static let band55 = LiveRule(id: "band55", name: "Band55", whenText: "15 min · side priced 55–80%, 5–10 min left",
                                     sizeText: "$1 a round while ahead, $0.25 while behind · $2 day stop")
        static let late60 = LiveRule(id: "late60", name: "Late60", whenText: "15 min · 55–70%, 1–3 min left, Bitcoin moving its way",
                                     sizeText: "$0.25 a round · $1 day stop")
        static let fav80 = LiveRule(id: "fav80", name: "Fav80", whenText: "15 min · 81–85%, 7½–10 min left, Bitcoin moving its way",
                                    sizeText: "$0.25 a round · $1 day stop")
        static let fixed: [LiveRule] = [.moneyMaker, .hourly70, .band55, .late60, .fav80]
        /// Fixed rules no longer on real money: still counted (their trades keep their rows), but not listed.
        // Dec 20, 2026 10:40 AM PT (the owner, on the Now tab listing Hourly70: "why list all of these"): real money is Hour fav and
        // HYPE Mid50 only, so Hourly70 is off the list too.
        static let offRealMoney: Set<String> = ["moneyMaker", "band55", "late60", "fav80", "hourly70"]
        /// A paper rule promoted at 3 paper wins (name and band from its paper account).
        static func promoted(_ p: PaperRule) -> LiveRule {
            LiveRule(id: p.id, name: p.name.replacingOccurrences(of: " 15-min", with: ""), whenText: "15 min · " + p.what,
                     sizeText: "Live while its paper account is $1+ ahead · $2 a round, or 10% of the free cash once that is more (grows with the account), day stop two bets · skips 66–75% buys", promoted: true)
        }
    }

    struct LiveRuleDay: Equatable, Identifiable {
        var rule: LiveRule
        var bets = 0
        var wins = 0
        var profitCents: Double = 0
        /// The 15-minute tests: every live round since the rule went live, with the win rate its prices needed after Kalshi's fee.
        var allRounds = 0
        var allWins = 0
        var allProfitCents: Double = 0
        var breakEvenPct: Double? = nil
        var since: Date? = nil
        var id: String { rule.id }
    }

    /// Today's live record for each rule (closed since midnight), plus each 15-minute test's whole record since it went live.
    /// `promoted` is the paper accounts the bot promoted (liveSince set), oldest first.
    static func liveRules(_ trades: [Trade], series: String, since start: Date, promoted: [PaperRule] = []) -> [LiveRuleDay] {
        var out = LiveRule.fixed.map { LiveRuleDay(rule: $0) }
        // Dec 20, 2026 7:35 AM PT: the app crashed on open when the server listed Fav80 and Late60 as promoted while they are
        // also fixed rules here (the same id twice). A promoted rule with a fixed rule's id is skipped, and ids never trap.
        let fixedIds = Set(out.map { $0.rule.id })
        let promos = promoted.filter { $0.liveSince != nil && !fixedIds.contains($0.id) }.sorted { $0.liveSince! < $1.liveSince! }
        // Dec 21, 2026 6:45 PM PT (the owner, on HYPE Late50's card showing -$5.12, 2 of 6): its 1:30 AM $4.79 loss was the
        // old $5 rule, before the $0.25 real test started (8:35 AM PT). The card counts from the test's start.
        out += promos.map { LiveRuleDay(rule: .promoted($0), since: $0.id == "hype_late50" ? max($0.liveSince!, late50TestSince) : $0.liveSince) }
        let index = Dictionary(out.enumerated().map { ($0.element.rule.id, $0.offset) }, uniquingKeysWith: { first, _ in first })
        var be: [Int: [Double]] = [:]
        func add(_ i: Int, _ t: Trade, fifteen: Bool) {
            if fifteen {
                if let s = out[i].since, t.openedAt < s.addingTimeInterval(-60) { return }
                out[i].allRounds += 1
                if t.won { out[i].allWins += 1 }
                out[i].allProfitCents += t.profitCents
                let p = t.boughtAtCents / 100
                be[i, default: []].append((p + 0.07 * p * (1 - p)) * 100)
            }
            guard t.closedAt >= start else { return }
            out[i].bets += 1
            if t.won { out[i].wins += 1 }
            out[i].profitCents += t.profitCents
        }
        for t in trades {
            if isMoneyMaker(t, series: series) { add(0, t, fifteen: false) }
            else if isHourly70(t, series: series) { add(1, t, fifteen: false) }
            else if let r = fifteenRule(t), let i = index[r] { add(i, t, fifteen: true) }
        }
        for (i, v) in be where !v.isEmpty { out[i].breakEvenPct = v.reduce(0, +) / Double(v.count) }
        return out
    }

    // MARK: Totals

    struct Totals: Equatable {
        var moneyMakerCents: Double = 0
        var researchCents: Double = 0
        var moneyMakerBets = 0
        var moneyMakerWins = 0
        var researchBets = 0
        var researchWins = 0
        var totalCents: Double { moneyMakerCents + researchCents }
        /// Dec 18 (the owner: "it's not accounting for all of the coins"): every live bet, all rules and coins.
        var allBets: Int { moneyMakerBets + researchBets }
        var allWins: Int { moneyMakerWins + researchWins }
    }

    /// Profit of trades closed since `start`, split into money-maker and research.
    static func totals(_ trades: [Trade], series: String, since start: Date, until end: Date = .distantFuture) -> Totals {
        var t = Totals()
        for x in trades where x.closedAt >= start && x.closedAt < end {
            if isMoneyMaker(x, series: series) {
                t.moneyMakerCents += x.profitCents
                t.moneyMakerBets += 1
                if x.won { t.moneyMakerWins += 1 }
            } else {
                t.researchCents += x.profitCents
                t.researchBets += 1
                if x.won { t.researchWins += 1 }
            }
        }
        return t
    }

    /// Midnight in Las Vegas for the day containing `now`.
    static func startOfDay(_ now: Date) -> Date { calendar.startOfDay(for: now) }

    static func today(_ trades: [Trade], series: String, now: Date) -> Totals {
        totals(trades, series: series, since: startOfDay(now))
    }

    static func profit(_ trades: [Trade], lastHours hours: Double, now: Date) -> Double {
        let start = now.addingTimeInterval(-hours * 3600)
        return trades.filter { $0.closedAt >= start && $0.closedAt <= now }.reduce(0) { $0 + $1.profitCents }
    }

    // MARK: Profit per hour / day

    struct Bucket: Equatable, Identifiable {
        var start: Date
        var profitCents: Double
        var bets: Int
        var wins: Int
        var id: Date { start }
    }

    /// The last `hours` clock hours (oldest first, the current hour last), by when each trade closed.
    static func hourly(_ trades: [Trade], now: Date, hours: Int = 24) -> [Bucket] {
        let cal = calendar
        guard let thisHour = cal.dateInterval(of: .hour, for: now)?.start else { return [] }
        var buckets: [Bucket] = (0..<hours).reversed().map { i in
            Bucket(start: thisHour.addingTimeInterval(-Double(i) * 3600), profitCents: 0, bets: 0, wins: 0)
        }
        let first = buckets.first?.start ?? thisHour
        for t in trades where t.closedAt >= first && t.closedAt < thisHour.addingTimeInterval(3600) {
            let idx = Int(t.closedAt.timeIntervalSince(first) / 3600)
            guard buckets.indices.contains(idx) else { continue }
            buckets[idx].profitCents += t.profitCents
            buckets[idx].bets += 1
            if t.won { buckets[idx].wins += 1 }
        }
        return buckets
    }

    /// The last `days` Las Vegas days (oldest first, today last).
    static func daily(_ trades: [Trade], now: Date, days: Int = 7) -> [Bucket] {
        let cal = calendar
        let today = cal.startOfDay(for: now)
        let starts: [Date] = (0..<days).reversed().compactMap { cal.date(byAdding: .day, value: -$0, to: today) }
        return starts.map { s in
            let e = cal.date(byAdding: .day, value: 1, to: s) ?? s.addingTimeInterval(86400)
            let these = trades.filter { $0.closedAt >= s && $0.closedAt < e }
            return Bucket(start: s, profitCents: these.reduce(0) { $0 + $1.profitCents }, bets: these.count, wins: these.filter(\.won).count)
        }
    }

    /// Average profit per hour over the last 24 hours.
    static func perHour(_ trades: [Trade], now: Date) -> Double { profit(trades, lastHours: 24, now: now) / 24 }

    /// Average profit per day over the full days in the window that had any trades (today excluded until it ends).
    static func perDay(_ trades: [Trade], now: Date, days: Int = 7) -> Double {
        let full = daily(trades, now: now, days: days + 1).dropLast().filter { $0.bets > 0 }
        guard !full.isEmpty else { return 0 }
        return full.reduce(0) { $0 + $1.profitCents } / Double(full.count)
    }

    // MARK: Streak and accuracy

    /// Money-maker wins in a row, newest first.
    /// Wins in a row across every live bet (all rules and coins), newest first by close.
    static func streakAll(_ trades: [Trade]) -> Int {
        var n = 0
        for t in trades.sorted(by: { $0.closedAt > $1.closedAt }) { if t.won { n += 1 } else { break } }
        return n
    }

    /// Dec 19 (the owner: "1 win in a row isn't accurate as we've had more than 1 win in a row"): the longest run of wins
    /// among today's live bets (all rules and coins), by close time, shown beside the current run.
    static func bestStreakToday(_ trades: [Trade], now: Date) -> Int {
        let start = startOfDay(now)
        var best = 0, run = 0
        for t in trades.filter({ $0.closedAt >= start && $0.closedAt <= now }).sorted(by: { $0.closedAt < $1.closedAt }) {
            run = t.won ? run + 1 : 0
            best = max(best, run)
        }
        return best
    }

    static func streak(_ trades: [Trade], series: String) -> Int {
        let mine = trades.filter { isMoneyMaker($0, series: series) }.sorted { $0.openedAt > $1.openedAt }
        var n = 0
        for t in mine { if t.won { n += 1 } else { break } }
        return n
    }

    struct Accuracy: Equatable {
        var bets: Int
        var wins: Int
        var averagePricePct: Double
        var winPct: Double { bets == 0 ? 0 : Double(wins) / Double(bets) * 100 }
    }

    static func accuracy(_ trades: [Trade], series: String, lastHours hours: Double, now: Date) -> Accuracy {
        let start = now.addingTimeInterval(-hours * 3600)
        let mine = trades.filter { isMoneyMaker($0, series: series) && $0.closedAt >= start }
        let avg = mine.isEmpty ? 0 : mine.reduce(0) { $0 + $1.boughtAtCents } / Double(mine.count)
        return Accuracy(bets: mine.count, wins: mine.filter(\.won).count, averagePricePct: avg)
    }

    // MARK: Today vs yesterday vs the week

    /// One stretch of time: profit of every trade closed in it, and the money-maker's bets, wins and average price paid.
    struct Summary: Equatable {
        var profitCents: Double = 0
        var bets: Double = 0
        var wins: Double = 0
        var priceSumPct: Double = 0
        var losses: Double { bets - wins }
        var winPct: Double? { bets > 0 ? wins / bets * 100 : nil }
        var averagePricePct: Double? { bets > 0 ? priceSumPct / bets : nil }

        /// This summary divided over `days` days (for a per-day average).
        func perDay(_ days: Double) -> Summary {
            guard days > 0 else { return self }
            return Summary(profitCents: profitCents / days, bets: bets / days, wins: wins / days, priceSumPct: priceSumPct / days)
        }
    }

    static func summary(_ trades: [Trade], series: String, from start: Date, to end: Date) -> Summary {
        var s = Summary()
        for t in trades where t.closedAt >= start && t.closedAt < end {
            s.profitCents += t.profitCents
            if isMoneyMaker(t, series: series) {
                s.bets += 1
                if t.won { s.wins += 1 }
                s.priceSumPct += t.boughtAtCents
            }
        }
        return s
    }

    struct Comparison: Equatable {
        var today: Summary
        /// Yesterday from midnight up to this time of day.
        var yesterdaySoFar: Summary
        /// All of yesterday.
        var yesterday: Summary
        /// Average day over the 7 full days before today.
        var weekAverage: Summary
    }

    static func comparison(_ trades: [Trade], series: String, now: Date) -> Comparison {
        let cal = calendar
        let today = cal.startOfDay(for: now)
        let yesterday = cal.date(byAdding: .day, value: -1, to: today) ?? today.addingTimeInterval(-86400)
        let weekStart = cal.date(byAdding: .day, value: -7, to: today) ?? today.addingTimeInterval(-7 * 86400)
        let sameTimeYesterday = cal.date(byAdding: .day, value: -1, to: now) ?? now.addingTimeInterval(-86400)
        return Comparison(
            today: summary(trades, series: series, from: today, to: now.addingTimeInterval(1)),
            yesterdaySoFar: summary(trades, series: series, from: yesterday, to: sameTimeYesterday),
            yesterday: summary(trades, series: series, from: yesterday, to: today),
            weekAverage: summary(trades, series: series, from: weekStart, to: today).perDay(7))
    }

    // MARK: Running profit (line charts)

    struct Point: Equatable, Identifiable {
        var date: Date
        var cents: Double
        var id: Date { date }
    }

    /// Profit added up trade by trade from `start` to `end`: starts at $0, one point per closed trade, and a last point at
    /// `end` so the line reaches the present. `shift` moves every point (to lay yesterday over today's clock).
    static func running(_ trades: [Trade], from start: Date, to end: Date, shift: TimeInterval = 0) -> [Point] {
        var total = 0.0
        var points = [Point(date: start.addingTimeInterval(shift), cents: 0)]
        for t in trades.filter({ $0.closedAt >= start && $0.closedAt < end }).sorted(by: { $0.closedAt < $1.closedAt }) {
            total += t.profitCents
            points.append(Point(date: t.closedAt.addingTimeInterval(shift), cents: total))
        }
        points.append(Point(date: end.addingTimeInterval(shift), cents: total))
        return points
    }

    /// Today since midnight, up to now.
    static func runningToday(_ trades: [Trade], now: Date) -> [Point] {
        running(trades, from: startOfDay(now), to: now)
    }

    /// Yesterday's whole day, moved forward a day so it lines up with today's clock.
    static func runningYesterday(_ trades: [Trade], now: Date) -> [Point] {
        let cal = calendar
        let today = cal.startOfDay(for: now)
        let yesterday = cal.date(byAdding: .day, value: -1, to: today) ?? today.addingTimeInterval(-86400)
        return running(trades, from: yesterday, to: today, shift: today.timeIntervalSince(yesterday))
    }

    /// The last `days` days added up day by day: one point per day (at the day's start) with the total so far.
    static func runningWeek(_ trades: [Trade], now: Date, days: Int = 7) -> [Point] {
        var total = 0.0
        return daily(trades, now: now, days: days).map { b in
            total += b.profitCents
            return Point(date: b.start, cents: total)
        }
    }

    /// Dec 23 (the owner, /design: replace the balance line with "a vertical bar chart of the past 24 hours ... per hour"):
    /// one bar per Las Vegas clock hour, the last one being the hour now, from every live bet that settled in it.
    struct HourBar: Equatable, Identifiable {
        var start: Date
        var bets = 0
        var wins = 0
        var profitCents = 0.0
        var id: Date { start }
    }

    static func hourBars(_ trades: [Trade], now: Date, hours: Int = 24) -> [HourBar] {
        let cur = calendar.dateInterval(of: .hour, for: now)?.start ?? now
        var out = (0..<hours).map { HourBar(start: cur.addingTimeInterval(Double($0 - hours + 1) * 3600)) }
        guard let first = out.first?.start else { return out }
        for t in trades where t.closedAt >= first {
            let i = Int(t.closedAt.timeIntervalSince(first) / 3600)
            guard out.indices.contains(i) else { continue }
            out[i].bets += 1
            if t.won { out[i].wins += 1 }
            out[i].profitCents += t.profitCents
        }
        return out
    }

    struct DayRate: Equatable, Identifiable {
        var start: Date
        var bets: Int
        var winPct: Double?
        var averagePricePct: Double?
        var id: Date { start }
    }

    /// The money-maker's % won and average price paid on each of the last `days` days.
    static func dailyRates(_ trades: [Trade], series: String, now: Date, days: Int = 7) -> [DayRate] {
        let cal = calendar
        return daily(trades, now: now, days: days).map { b in
            let end = cal.date(byAdding: .day, value: 1, to: b.start) ?? b.start.addingTimeInterval(86400)
            let s = summary(trades, series: series, from: b.start, to: end)
            return DayRate(start: b.start, bets: Int(s.bets), winPct: s.winPct, averagePricePct: s.averagePricePct)
        }
    }

    // MARK: Hour mix

    enum HourKind: String, CaseIterable, Identifiable {
        case calm, calmBest, nearCalm, band, other, none
        var id: String { rawValue }
        var title: String {
            switch self {
            case .calm: return "Still"
            case .calmBest: return "Sweet spot"
            case .nearCalm: return "Mild"
            case .band: return "Jumpy 0.7–1.2%"
            case .other: return "Wild"
            case .none: return "No bet"
            }
        }
    }

    /// Which kind of hour a ladder width makes, by the live rules: calm under calmMaxWidthPct, the jumpy band when the rules
    /// have one, otherwise other jumpy. An unreadable width counts as other jumpy (the bot treats it as jumpy).
    static func hourKind(widthPct: Double?, rules: Rules) -> HourKind {
        guard let w = widthPct else { return .other }
        if w < rules.calmMaxWidthPct {
            if let r = rules.calmRaise, w >= r.minWidthPct, w < r.maxWidthPct { return .calmBest }
            return .calm
        }
        if let n = rules.nearCalm, w >= n.minWidthPct, w < n.maxWidthPct { return .nearCalm }
        if let b = rules.jumpyBand, w >= b.minWidthPct, w < b.maxWidthPct { return .band }
        return .other
    }

    /// One hour type over the 31-day replay of the money-maker rule (Nov 1 – Dec 2, 743 clock hours, 599 bets, after fees).
    struct HourMixRow: Equatable, Identifiable {
        var kind: HourKind
        var hoursPerDay: Double
        var betShare: Double?
        var winPct: Double?
        var centsPerDollar: Double?
        var id: String { kind.rawValue }
        var dayShare: Double { hoursPerDay / 24 }
    }

    static let hourMixDays = 31
    static let hourMixBetsPerDay = 19.4
    /// Calm split by width (under 0.4%: 94 bets; 0.4-0.55%: 201) and jumpy split into near-calm (0.55-0.7%: 141 bets),
    /// band (0.7-1.2%: 139) and other (1.2%+: 20), as the Dec 6 width study counted them.
    static let hourMix: [HourMixRow] = [
        HourMixRow(kind: .calm, hoursPerDay: 3.1, betShare: 0.157, winPct: 95.7, centsPerDollar: 1.5),
        HourMixRow(kind: .calmBest, hoursPerDay: 6.5, betShare: 0.336, winPct: 98.0, centsPerDollar: 4.6),
        HourMixRow(kind: .nearCalm, hoursPerDay: 4.5, betShare: 0.235, winPct: 89.4, centsPerDollar: -4.8),
        HourMixRow(kind: .band, hoursPerDay: 4.5, betShare: 0.232, winPct: 93.5, centsPerDollar: -0.6),
        HourMixRow(kind: .other, hoursPerDay: 0.7, betShare: 0.033, winPct: 90.0, centsPerDollar: -4.1),
        HourMixRow(kind: .none, hoursPerDay: 4.7, betShare: nil, winPct: nil, centsPerDollar: nil),
    ]

    /// The live record of an hour type since Dec 9, through the last midnight PT (the server's kindRates), shown next to
    /// each type. Nil before the feed carries it.
    static func liveRate(_ k: HourKind, _ rates: KindRates?) -> KindRate? { rates?.rows.first { $0.kind == k.rawValue } }

    /// "96.0% won · 25 bets", or "No record yet" while a type has no counted bets.
    static func rateText(_ k: HourKind, _ rates: KindRates?) -> String {
        guard let r = liveRate(k, rates), let p = r.winPct else { return "No record yet" }
        return "\(Format.pct1(p)) won · \(r.bets) bet\(r.bets == 1 ? "" : "s")"
    }

    /// Dec 9 PM PT (the owner: "Organize this daily by win %"): highest live win rate first (the rates move once a day, at
    /// midnight PT); ties go to the type with more bets, then the calmer one. Types with no record yet go last, calmest first.
    static func byWinRate(_ kinds: [HourKind], _ rates: KindRates?) -> [HourKind] {
        kinds.sorted { a, b in
            let ra = liveRate(a, rates), rb = liveRate(b, rates)
            switch (ra?.winPct, rb?.winPct) {
            case let (pa?, pb?):
                if pa != pb { return pa > pb }
                if ra!.bets != rb!.bets { return ra!.bets > rb!.bets }
                return calmRank(a) < calmRank(b)
            case (.some, nil): return true
            case (nil, .some): return false
            default: return calmRank(a) < calmRank(b)
            }
        }
    }

    /// Calmer is better: Sweet spot, Still, Mild, Choppy, Wild (used for the Better / Worse tag on a type change).
    static func calmRank(_ k: HourKind) -> Int { [HourKind.calmBest, .calm, .nearCalm, .band, .other].firstIndex(of: k) ?? 5 }

    /// The hour types the app lists, in order (calm types first), for the live rules.
    static func listedKinds(_ rules: Rules?) -> [HourKind] {
        var k: [HourKind] = [.calm]
        if rules?.calmRaise != nil { k.append(.calmBest) }
        if rules?.nearCalm != nil { k.append(.nearCalm) }
        return k + [.band, .other]
    }

    /// Bets per Las Vegas clock hour (0-23, the hour the bet is placed in) over the replay's 31 days: calm, band, other.
    /// The rest of the 31 are hours with no bet. Hour 13 has none: Kalshi has no 2 PM PT close.
    static let hourMixByHour: [[Int]] = [
        [17, 4, 4], [10, 3, 7], [15, 1, 5], [22, 1, 4], [17, 3, 6], [10, 7, 13], [3, 17, 11], [4, 18, 9],
        [6, 16, 8], [10, 10, 9], [14, 6, 6], [16, 4, 6], [15, 4, 5], [0, 0, 0], [18, 2, 7], [13, 4, 10],
        [15, 7, 7], [9, 7, 10], [11, 11, 6], [16, 7, 7], [13, 3, 6], [16, 1, 6], [14, 1, 4], [11, 2, 9],
    ]

    /// The hour mix from live money-maker bets whose ladder width was logged (one bet per hourly close), over `days` days.
    struct LiveHourMix: Equatable {
        var rows: [HourMixRow]
        var byHour: [[Int]]
        var bets: Int
        var days: Int
        var betsPerDay: Double { Double(bets) / Double(max(days, 1)) }
    }

    static func liveHourMix(_ trades: [Trade], rules: Rules, now: Date, days: Int = 7) -> LiveHourMix {
        let start = now.addingTimeInterval(-Double(days) * 86400)
        var seen = Set<String>()
        var count: [HourKind: Int] = [:], wins: [HourKind: Int] = [:], profit: [HourKind: Double] = [:], cost: [HourKind: Double] = [:]
        // A sixth column counts the band hours under jumpyBand.low.maxWidthPct (Choppy's $1 low-confidence part, Dec 11:
        // the owner: "we only see 'no bet' not 'low confidence' hour to hour"); they are also in the band column.
        var byHour = Array(repeating: [0, 0, 0, 0, 0, 0], count: 24)
        let cal = calendar
        for t in trades.sorted(by: { $0.openedAt < $1.openedAt }) where isMoneyMaker(t, series: rules.series) && t.openedAt >= start {
            guard let w = t.widthPct else { continue }
            let event = t.ticker.components(separatedBy: "-T").first ?? t.ticker
            let k = hourKind(widthPct: w, rules: rules)
            profit[k, default: 0] += t.profitCents
            cost[k, default: 0] += t.costCents
            guard seen.insert(event).inserted else { continue }
            count[k, default: 0] += 1
            if t.won { wins[k, default: 0] += 1 }
            let h = cal.component(.hour, from: t.openedAt)
            // Columns: calm, band, other, near-calm, best calm (Dec 9 PM PT: best calm gets its own colour in the strip).
            if let i = [HourKind.calm, .band, .other, .nearCalm, .calmBest].firstIndex(of: k) { byHour[h][i] += 1 }
            if k == .band, let lo = rules.jumpyBand?.low, w < lo.maxWidthPct { byHour[h][5] += 1 }
        }
        let total = count.values.reduce(0, +)
        let d = Double(max(days, 1))
        var rows: [HourMixRow] = listedKinds(rules).map { k in
            let n = count[k] ?? 0
            return HourMixRow(kind: k, hoursPerDay: Double(n) / d, betShare: total > 0 ? Double(n) / Double(total) : nil,
                              winPct: n > 0 ? Double(wins[k] ?? 0) / Double(n) * 100 : nil,
                              centsPerDollar: (cost[k] ?? 0) > 0 ? (profit[k] ?? 0) / (cost[k] ?? 1) * 100 : nil)
        }
        rows.append(HourMixRow(kind: .none, hoursPerDay: max(0, 24 - Double(total) / d), betShare: nil, winPct: nil, centsPerDollar: nil))
        return LiveHourMix(rows: rows, byHour: byHour, bets: total, days: days)
    }

    /// The bet the live rules place in each kind of hour at full size (before the comeback and jumpy-chase caps).
    /// Best calm hours: the calm raise share of the balance at 93% when that is bigger (needs the balance).
    static func baseBetCents(for kind: HourKind, rules: Rules, balanceCents: Double? = nil) -> Double? {
        switch kind {
        case .calm: return rules.calmFixedCents ?? min(rules.maxCents, 5000)
        case .calmBest:
            if let s = rules.sweetSpot { return min(s.cents, 35000) }
            let normal = rules.calmFixedCents ?? min(rules.maxCents, 5000)
            guard let r = rules.calmRaise, let b = balanceCents else { return normal }
            return max(normal, min((b * r.share()).rounded(.down), 100000, b.rounded(.down)))
        case .nearCalm: return rules.nearCalm?.cents
        case .band: return rules.jumpyBand?.cents ?? rules.jumpyCents
        case .other: return rules.jumpyCents
        case .none: return nil
        }
    }

    /// What each type would bet right now, at this balance. Dec 14 (the owner: the list said Wild $50 and Choppy $350
    /// while the forecast said $100): the list showed each type's old ceiling, not the flat bet or the share of the
    /// balance that actually sets the size. The after-a-loss small bet is not applied here.
    static func betCents(for kind: HourKind, rules: Rules, balanceCents: Double? = nil, now: Date = Date()) -> Double? {
        // Dec 15 (the owner: "It's $100 but why does it then say $19? Choppy"): this week's live test is the bot's last word
        // on size (src/lib/hourly.ts liveTestCents), so the list shows it too; a typical width stands in for the hour's own.
        if kind != .none, let lt = rules.liveTest ?? Analytics.alwaysLiveTest, let b = balanceCents,
           let c = liveTestCents(lt, kind: kind, widthPct: typicalWidth(kind), comeback: false, balanceCents: b, now: now) {
            return c
        }
        guard let base = baseBetCents(for: kind, rules: rules, balanceCents: balanceCents) else { return nil }
        return shareCapped(base, kind: kind, rules: rules, balanceCents: balanceCents)
    }

    /// A width inside each type's range (Choppy inside the 0.8-1.0% live-test band).
    static func typicalWidth(_ kind: HourKind) -> Double {
        switch kind {
        case .calm: return 0.3
        case .calmBest: return 0.45
        case .nearCalm: return 0.6
        case .band: return 0.9
        default: return 1.3
        }
    }

    /// `cents` after the type's flat bet or share-of-balance cap (mirrors nextBet).
    static func shareCapped(_ cents: Double, kind: HourKind, rules: Rules, balanceCents: Double?) -> Double {
        guard let s = rules.balanceShare, let b = balanceCents else { return cents }
        if let bo = s.boost, Date() < bo.until, kind == .calmBest || kind == .other {
            if let flat = bo.cents, b >= flat { return min(flat, 35000) }
            return min((b * (kind == .calmBest ? bo.sweetSpot : bo.wild)).rounded(.down), 35000)
        }
        let share: Double
        switch kind {
        case .calmBest: share = s.sweetSpot
        case .calm: share = s.still
        case .nearCalm: share = s.mild
        case .band: share = s.choppy
        default: share = s.wild
        }
        return min(cents, (b * share).rounded(.down))
    }

    // MARK: Cash out

    struct CashOut: Equatable {
        enum Limit: Equatable { case profit, floor, nothing }
        var availableCents: Double
        var profit24hCents: Double
        var limit: Limit
    }

    /// What can be taken out now: the last 24 hours' profit (less what was already cashed out in that time), but never so
    /// much that the account drops under its floor.
    static func cashOut(balanceCents: Double, floorCents: Double, profit24hCents: Double, alreadyCashedCents: Double = 0) -> CashOut {
        let aboveFloor = max(0, balanceCents - floorCents)
        let profit = max(0, profit24hCents - max(0, alreadyCashedCents))
        let available = (min(profit, aboveFloor)).rounded(.down)
        if available <= 0 { return CashOut(availableCents: 0, profit24hCents: profit24hCents, limit: .nothing) }
        return CashOut(availableCents: available, profit24hCents: profit24hCents, limit: profit <= aboveFloor ? .profit : .floor)
    }

    // MARK: Next bet

    enum Mood: String { case calm, jumpy, comeback }

    struct NextBet: Equatable {
        var cents: Double
        var mood: Mood
        var reason: String
    }

    /// Comeback rule: walking money-maker trades since `comeback.since`, a loss switches to small bets until
    /// `wins` wins in a row. Returns wins so far in small mode, or nil when betting full.
    static func comebackWins(_ trades: [Trade], rules: Rules) -> Int? {
        guard let c = rules.comeback else { return nil }
        let mine = trades.filter { isMoneyMaker($0, series: rules.series) && $0.openedAt >= c.since }.sorted { $0.openedAt < $1.openedAt }
        var small = false
        var wins = 0
        for t in mine {
            if !small {
                if !t.won { small = true; wins = 0 }
            } else if t.won {
                wins += 1
                if wins >= c.wins { small = false; wins = 0 }
            } else {
                wins = 0
            }
        }
        return small ? wins : nil
    }

    /// The $10 jumpy test is on until the first money-maker loss opened since it started.
    static func jumpyTestActive(_ trades: [Trade], rules: Rules) -> Bool {
        guard let j = rules.jumpyTest else { return false }
        return !trades.contains { isMoneyMaker($0, series: rules.series) && $0.openedAt >= j.since && !$0.won }
    }

    /// The bet the bot would place this hour, capped at the type's share of the balance (Dec 12, src/lib/hourly.ts balanceShareOf).
    /// Dec 18 (the owner, 9:45 AM: the Now screen showed "Forecast bet $3.76", the whole balance, while the bot bet $1.87, half the cash then):
    /// the bot's last two steps (src/lib/hourly.ts allInCents, halfCashCapCents): under $25 it bets the whole balance, and
    /// every bet is capped at 20% of the cash (half until Dec 18 9:50 AM PT, 35% until 11:55 AM PT). The warning signs can lower it further at the buy.
    static func nextBet(_ trades: [Trade], rules: Rules, balanceCents: Double, widthPct: Double?, now: Date = Date()) -> NextBet {
        var b = nextBetBeforeCash(trades, rules: rules, balanceCents: balanceCents, widthPct: widthPct, now: now)
        guard balanceCents > 0 else { return b }
        if balanceCents < 2500 {
            b.cents = balanceCents.rounded(.down)
            b.reason = "Under $25: the whole balance"
        }
        // Dec 18 9:50 AM PT (the owner: "Yes lower it"): 35% of the cash; since 11:55 AM PT 20% (HALF_CASH_CAP.share 0.2).
        // Dec 19 3:45 PM PT (the owner: "$5 bets"): never more than $5 (src/lib/hourly.ts HALF_CASH_CAP.maxCents).
        let half = min(Analytics.maxBetCents, max(1, (balanceCents * 0.20).rounded(.down)))
        if b.cents > half {
            b.cents = half
            b.reason += " · at most 20% of the cash"
        }
        return b
    }

    static func nextBetBeforeCash(_ trades: [Trade], rules: Rules, balanceCents: Double, widthPct: Double?, now: Date = Date()) -> NextBet {
        var b = nextBetBeforeShare(trades, rules: rules, balanceCents: balanceCents, widthPct: widthPct)
        // Dec 14 (the owner: "for this week only raise it to where it was before"): src/lib/hourly.ts LIVE_TEST, the last word.
        if let lt = rules.liveTest ?? Analytics.alwaysLiveTest, let c = liveTestCents(lt, kind: hourKind(widthPct: widthPct, rules: rules), widthPct: widthPct,
                                 comeback: comebackWins(trades, rules: rules) != nil, balanceCents: balanceCents, now: now) {
            b.cents = c
            b.reason = "This week's live test: \(Format.stake(c)) bet"
            // Dec 16: the live test ignores the old comeback, so its colour shouldn't show either.
            if b.mood == .comeback { b.mood = .jumpy }
            return b
        }
        guard let s = rules.balanceShare else { return b }
        let share: Double
        switch hourKind(widthPct: widthPct, rules: rules) {
        case .calmBest: share = comebackWins(trades, rules: rules) != nil ? s.sweetSpotComeback : s.sweetSpot
        case .calm: share = s.still
        case .nearCalm: share = s.mild
        case .band: share = s.choppy
        default: share = s.wild
        }
        // Dec 12: the 2-day boost (src/lib/hourly.ts boostShareOf): exactly the share, hard cap $350, Wild never during the pause.
        // Sweet spot keeps the boost during the pause too (Dec 12 ~2:50 PM PT, the owner).
        if let bo = s.boost, Date() < bo.until, widthPct != nil {
            let kind = hourKind(widthPct: widthPct, rules: rules)
            let still = kind == .calm && bo.still != nil
            if kind == .calmBest || still || (kind == .other && comebackWins(trades, rules: rules) == nil) {
                let f = kind == .calmBest ? bo.sweetSpot : still ? bo.still! : bo.wild
                let name = kind == .calmBest ? "Sweet spot" : still ? "Still" : "Wild"
                // Dec 13 (the owner): a flat bet (boost.cents) while the cash covers it (src/lib/hourly.ts boostFlatCents).
                if let flat = bo.cents, balanceCents >= flat {
                    b.cents = min(flat, 35000)
                    b.reason = "\(name): flat \(Format.money(b.cents, signed: false)) bet"
                    return b
                }
                b.cents = min((balanceCents * f).rounded(.down), 35000)
                b.reason = "\(name) boost: \(Int((f * 100).rounded()))% of the balance\(bo.until.timeIntervalSinceNow < 365 * 86400 ? " until \(Format.time(bo.until))" : "")"
                return b
            }
        }
        let cap = (balanceCents * share).rounded(.down)
        if b.cents > cap {
            b.cents = cap
            b.reason += " · \(Int((share * 100).rounded()))% of the balance"
        }
        return b
    }

    /// The bet before the share-of-balance cap (mirrors src/lib/hourly.ts sizing).
    static func nextBetBeforeShare(_ trades: [Trade], rules: Rules, balanceCents: Double, widthPct: Double?) -> NextBet {
        let share = (balanceCents * rules.fraction).rounded(.down)
        let calm = widthPct.map { $0 < rules.calmMaxWidthPct } ?? false
        // Dec 10: the comeback ($1 after a loss) applies to jumpy hours; Still keeps its bet (Sweet spot: see below, Dec 12).
        if !calm, let w = comebackWins(trades, rules: rules), let c = rules.comeback {
            return NextBet(cents: min(c.smallCents, balanceCents.rounded(.down)), mood: .comeback,
                           reason: "After a loss: small bets until \(c.wins) wins in a row (\(w) of \(c.wins))")
        }
        if !calm, let n = rules.nearCalm, let w = widthPct, w >= n.minWidthPct, w < n.maxWidthPct {
            // Same hard cap as the bot (src/lib/hourly.ts nearCalmCents): $150.
            return NextBet(cents: min(n.cents, 25000, balanceCents.rounded(.down)), mood: .jumpy,
                           reason: "Mild hour (width \(Format.pct2(n.minWidthPct))–\(Format.pct2(n.maxWidthPct))): fixed \(Format.stake(n.cents)) bet")
        }
        if !calm {
            var jc = rules.jumpyCents
            var why = "Jumpy hour"
            var banded = false
            if let b = rules.jumpyBand, let w = widthPct, w >= b.minWidthPct, w < b.maxWidthPct {
                jc = b.cents
                banded = true
                why = "Choppy hour (width \(Format.pct2(b.minWidthPct))–\(Format.pct2(b.maxWidthPct)))"
                if let x = b.wide, w >= x.minWidthPct {
                    jc = x.cents
                    why = "Choppy hour from \(Format.pct2(x.minWidthPct)) width: a bit less sure"
                }
                if let h = b.high, w >= h.minWidthPct {
                    jc = h.cents
                    why = "Choppy hour from \(Format.pct2(h.minWidthPct)) width: small bet (lost money live)"
                }
                if let l = b.low, w < l.maxWidthPct {
                    jc = l.cents
                    why = "Choppy hour under \(Format.pct2(l.maxWidthPct)) width: small bet"
                }
            }
            if let j = rules.jumpyTest, jumpyTestActive(trades, rules: rules) {
                if let minW = j.minWidthPct {
                    if let w = widthPct, w >= minW { jc = j.cents; why = "Wild hour (width \(Format.pct2(minW))+): test bet" }
                    else if !banded { why = "Jumpy hour under \(Format.pct2(minW)) width" }
                } else {
                    jc = j.cents; why = "Jumpy hour: test bet"
                }
            }
            if widthPct == nil {
                // The bot keeps an unreadable hour at Wild's base bet; the raise needs a readable width.
                jc = rules.jumpyBaseCents ?? jc
                why = "Width unreadable: treated as Wild"
            }
            // Dec 10 2:30 AM PT: the bot's jumpy bets are fixed (jumpyFixed): jc even above the 25% share, hard cap $300
            // (src/lib/hourly.ts). The widget showed $125 (the share) for a $300 Choppy hour.
            return NextBet(cents: min(jc, 30000, balanceCents.rounded(.down)), mood: .jumpy, reason: why)
        }
        // Dec 12 (the owner): Sweet spot bets a fixed amount, and the smaller comeback bet after a loss until 3 wins in a row.
        if hourKind(widthPct: widthPct, rules: rules) == .calmBest, let s = rules.sweetSpot {
            if let w = comebackWins(trades, rules: rules), let c = rules.comeback {
                return NextBet(cents: min(s.comebackCents, balanceCents.rounded(.down)), mood: .comeback,
                               reason: "Sweet spot after a loss: \(Format.stake(s.comebackCents)) until \(c.wins) wins in a row (\(w) of \(c.wins))")
            }
            return NextBet(cents: min(s.cents, 35000, balanceCents.rounded(.down)), mood: .calm, reason: "Sweet spot hour: fixed \(Format.stake(s.cents)) bet")
        }
        if hourKind(widthPct: widthPct, rules: rules) == .calmBest, let r = rules.calmRaise, comebackWins(trades, rules: rules) == nil,
           let c = baseBetCents(for: .calmBest, rules: rules, balanceCents: balanceCents), c > (rules.calmFixedCents ?? 0) {
            return NextBet(cents: c, mood: .calm, reason: "Sweet spot hour: raised to about \(Int((r.share() * 100).rounded()))% of the balance (trusted \(String(format: "%.1f", r.trustedPct))% won)")
        }
        if let fixed = rules.calmFixedCents {
            return NextBet(cents: min(fixed, 35000, balanceCents.rounded(.down)), mood: .calm, reason: "Still hour: fixed \(Format.stake(fixed)) bet")
        }
        var cap = min(rules.maxCents, 5000)
        var why = "Still hour: \(Int(rules.fraction * 100))% share"
        if let b = rules.calmBand, let w = widthPct, w >= b.minWidthPct, w < b.maxWidthPct {
            cap = min(b.maxCents, 10000)
            why = "Still hour (width \(Format.pct2(b.minWidthPct))–\(Format.pct2(b.maxWidthPct))): \(Int(rules.fraction * 100))% share"
        }
        return NextBet(cents: min(share, cap), mood: .calm, reason: why)
    }
}

// MARK: New look: today by hour type, periods, next bet time

extension Analytics {
    struct KindDay: Equatable, Identifiable {
        var kind: HourKind
        var bets: Int = 0
        var wins: Int = 0
        var profitCents: Double = 0
        /// Profit of each bet, oldest first (for the little bar charts).
        var profits: [Double] = []
        var losses: Int { bets - wins }
        var id: String { kind.rawValue }
    }

    /// Today's money-maker bets (closed since midnight) split into calm, band and other hours by the width the bot saw.
    static func kindsToday(_ trades: [Trade], rules: Rules, now: Date) -> [KindDay] {
        kinds(trades, rules: rules, since: startOfDay(now))
    }

    /// Money-maker bets closed since `start`, split into calm, band and other hours by the width the bot saw.
    static func kinds(_ trades: [Trade], rules: Rules, since start: Date) -> [KindDay] {
        var out: [HourKind: KindDay] = [:]
        for k in listedKinds(rules) { out[k] = KindDay(kind: k) }
        let mine = trades.filter { isMoneyMaker($0, series: rules.series) && $0.closedAt >= start }.sorted { $0.openedAt < $1.openedAt }
        for t in mine {
            var k = hourKind(widthPct: t.widthPct, rules: rules)
            if k == .none { k = .other }
            out[k, default: KindDay(kind: k)].bets += 1
            if t.won { out[k, default: KindDay(kind: k)].wins += 1 }
            out[k, default: KindDay(kind: k)].profitCents += t.profitCents
            out[k, default: KindDay(kind: k)].profits.append(t.profitCents)
        }
        return listedKinds(rules).compactMap { out[$0] }
    }

    /// The home screen's "How it's going" picker (Dec 8, the owner: today first, then 24 hours, then a week).
    enum MixRange: String, CaseIterable, Identifiable {
        case today = "Today", day = "24 hours", week = "7 days"
        var id: String { rawValue }
    }

    struct RaiseAdvice: Equatable {
        var ok: Bool
        /// "Auto" (the bot raises by itself), "Tap" (raised only if the owner taps Raise) or "No".
        var label: String
        var reason: String
    }

    /// Dec 9 PM PT (the owner: "raise only when the math supports it"): the same answer the bot acts on. A bet at ~93% needs
    /// to win more than ~93% of the time to make money; the raise is sized on the win rate we can trust (the lower bound of
    /// the replay plus live record), so only best calm hours raise by themselves, plain calm hours only on the owner's tap,
    /// and near-calm, band and other jumpy never.
    static func raiseAdvice(_ k: HourKind, rules: Rules, rates: KindRates? = nil) -> RaiseAdvice? {
        let won = liveRate(k, rates)?.winPct.map { String(format: "%.1f%% won since Dec 9", $0) } ?? "No record yet"
        switch k {
        case .calmBest:
            guard let r = rules.calmRaise else { return nil }
            let share = r.share()
            return share > 0
                ? RaiseAdvice(ok: true, label: "Auto", reason: String(format: "Raised automatically: %d of %d won, trusted %.1f%%, so about %d%% of the balance at 93%%.", r.wins, r.bets, r.trustedPct, Int((share * 100).rounded())))
                : RaiseAdvice(ok: false, label: "No", reason: String(format: "Trusted win rate %.1f%% is too low to raise at 93%%.", r.trustedPct))
        case .calm:
            guard rules.calmRaise != nil else { return nil }
            return RaiseAdvice(ok: false, label: "Tap", reason: "\(won). Still hours raise only if you tap Raise.")
        case .nearCalm, .band, .other:
            return RaiseAdvice(ok: false, label: "No", reason: "\(won). Raise works only in Still and Sweet spot hours, so taps are ignored here.")
        case .none:
            return nil
        }
    }

    enum Period: String, CaseIterable, Identifiable {
        case today = "Today", week = "7 days", all = "All"
        var id: String { rawValue }
    }

    /// Money-maker summary for a period: today since midnight, the last 7 days including today, or everything in the feed.
    static func periodTotals(_ trades: [Trade], series: String, period: Period, now: Date) -> Totals {
        let today = startOfDay(now)
        let start: Date
        switch period {
        case .today: start = today
        case .week: start = calendar.date(byAdding: .day, value: -6, to: today) ?? today.addingTimeInterval(-6 * 86400)
        case .all: start = .distantPast
        }
        return totals(trades, series: series, since: start)
    }

    /// When the next money-maker bet goes in: 15 minutes before the current hour's close, or the hour after if that passed.
    static func nextBetTime(closeTime: Date, now: Date) -> Date {
        var t = closeTime.addingTimeInterval(-15 * 60)
        while t < now { t = t.addingTimeInterval(3600) }
        return t
    }
}

// MARK: Paper trading

/// Dec 11 (the owner: "it was supposed to be a literal simulation of what I've actually traded, it needs to be a clone"):
/// every real money-maker bet replayed at the same time, line, price and result, at the same share of the balance. A real
/// $300 bet with $500 in the account is 60%, so the paper account bets 60% of its own balance. The paper balance then
/// moves by the same % as the real one. The real balance before each bet is worked back from the balance now, less the
/// profit of every bet since (a withdrawal in that time makes the real share look a little bigger than it was).
struct PaperSettings: Codable, Equatable {
    var startCents: Double = 300_000
}

extension Analytics {
    struct PaperBet: Equatable, Identifiable {
        var closeTime: Date
        var realCents: Double
        var paperCents: Double
        var profitCents: Double
        var id: Date { closeTime }
        var won: Bool { profitCents > 0 }
    }

    struct PaperRun: Equatable {
        var startCents: Double
        var bets: [PaperBet] = []
        var endCents: Double { startCents + profitCents }
        var profitCents: Double { bets.reduce(0) { $0 + $1.profitCents } }
        var wins: Int { bets.filter(\.won).count }
        /// The paper balance after each bet, starting point first.
        func points(from start: Date) -> [Point] {
            var out = [Point(date: start, cents: startCents)]
            var b = startCents
            for x in bets { b += x.profitCents; out.append(Point(date: x.closeTime, cents: b)) }
            return out
        }
    }

    /// Dec 14 (the owner: "modify paper trading to account for all of what you've just said", with bets "up to 50% of the
    /// account"): no paper bet is more than this share of the paper balance.
    static let paperMaxShare = 0.5
    /// How much of an order fills at each price, from Kalshi's order book on favourite-priced lines (read Dec 14): about
    /// 300 contracts at the real price, the next 3,000 one cent worse, the rest two cents worse.
    static let paperDepth: [(contracts: Double, extraCents: Double)] = [(300, 0), (3000, 1)]
    static let paperDeepExtraCents = 2.0

    /// The contracts `budgetCents` buys when the real bet paid `priceCents`, walking down the book (never above 99).
    static func paperFill(budgetCents: Double, priceCents: Double) -> Double {
        var left = max(budgetCents, 0), n = 0.0
        for tier in paperDepth {
            let px = min(priceCents + tier.extraCents, 99)
            let take = min(tier.contracts, left / px)
            n += take
            left -= take * px
            if left <= 0.0001 { return n }
        }
        return n + left / min(priceCents + paperDeepExtraCents, 99)
    }

    /// Real money-maker bets closed since `start`, one per hour (all fills of an hour together), cloned at the same share
    /// of the balance up to `paperMaxShare`, with a bigger order filling at worse prices (`paperDepth`).
    /// `realNowCents` is the real balance now.
    static func paperRun(_ trades: [Trade], series: String, since start: Date, realNowCents: Double, settings s: PaperSettings) -> PaperRun {
        var byHour: [String: (close: Date, cost: Double, profit: Double, contracts: Double)] = [:]
        // Dec 19: every live bet (Hourly70 and every 15-minute rule on every coin), not only the money-maker, which has been
        // off real money since Dec 18 and left the copy with no bets.
        for t in trades where t.closedAt >= start {
            let ev = t.ticker.components(separatedBy: "-T").first ?? t.ticker
            var e = byHour[ev] ?? (close: t.closedAt, cost: 0, profit: 0, contracts: 0)
            e.close = max(e.close, t.closedAt)
            e.cost += t.costCents
            e.profit += t.profitCents
            e.contracts += t.contracts
            byHour[ev] = e
        }
        let hours = byHour.values.sorted(by: { $0.close < $1.close }).filter { $0.cost > 0 }
        // The real balance before the first bet: now, less everything those bets made.
        var real = realNowCents - hours.reduce(0) { $0 + $1.profit }
        var run = PaperRun(startCents: s.startCents)
        var paper = s.startCents
        for e in hours {
            let share = min(real > 0 ? e.cost / real : 1, paperMaxShare)
            let size = max(paper, 0) * share
            var profit = size > 0 ? e.profit * size / e.cost : 0
            if size > 0, e.profit > 0, e.contracts > 0 {
                // A win pays the real profit per contract, less what the worse fill prices cost.
                let price = e.cost / e.contracts
                let n = paperFill(budgetCents: size, priceCents: price)
                profit = n * (e.profit / e.contracts) - (size - n * price)
            }
            paper += profit
            real += e.profit
            run.bets.append(PaperBet(closeTime: e.close, realCents: e.cost, paperCents: size, profitCents: profit))
        }
        return run
    }
}

// MARK: Momentum test

/// Dec 14 (the owner: "test this out with real money and just a small bet say $1"): the bot adds $1 to an hour's bet when
/// Bitcoin moved more than 0.2% toward the side bought in the 5 minutes before the buy. Only bets with a logged move count.
struct MomentumRecord: Equatable {
    var testBets = 0
    var testWins = 0
    /// What the test money made or lost: each test bet's profit times extra / cost (a Dec 15+ $100 signal bet counts whole).
    var extraProfitCents = 0.0
    var otherBets = 0
    var otherWins = 0
}

extension Analytics {
    /// Before the test (Nov 29 - Dec 14 replay): hours with Bitcoin already moving 0.2%+ away from the line won 51 of 51.
    static let momentumReplay = (wins: 51, bets: 51)

    static func momentumRecord(_ trades: [Trade]) -> MomentumRecord {
        var r = MomentumRecord()
        for t in trades where t.momentumExtraCents != nil {
            if t.isMomentumTest {
                r.testBets += 1
                if t.won { r.testWins += 1 }
                if t.costCents > 0 { r.extraProfitCents += t.profitCents * min(1, (t.momentumExtraCents ?? 0) / t.costCents) }
            } else {
                r.otherBets += 1
                if t.won { r.otherWins += 1 }
            }
        }
        return r
    }
}

/// Dec 14 (the owner: "Show the sell-early results in the History tab"): a $100 money-maker bet is sold before the close
/// when its price falls to 70% or lower; this is what those sales made next to what holding would have made.
struct SellEarlyRecord: Equatable {
    var sold = 0
    /// Sales whose market has settled, so holding's result is known.
    var compared = 0
    var soldProfitCents = 0.0
    var heldProfitCents = 0.0
    /// Sold bets that would have lost if held (the sale saved money) and ones that would have won (the sale gave it up).
    var wouldHaveLost = 0
    var wouldHaveWon = 0
    /// What selling made over holding: positive means the rule saved money.
    var savedCents: Double { soldProfitCents - heldProfitCents }
}

extension Analytics {
    static let sellEarly = (atPct: 70, minBetDollars: 100, ends: "Dec 21, 1:45 PM")

    static func sellEarlyRecord(_ trades: [Trade]) -> SellEarlyRecord {
        var r = SellEarlyRecord()
        for t in trades where t.isSoldEarly {
            r.sold += 1
            guard let h = t.heldProfitCents else { continue }
            r.compared += 1
            r.soldProfitCents += t.profitCents
            r.heldProfitCents += h
            if h < 0 { r.wouldHaveLost += 1 } else { r.wouldHaveWon += 1 }
        }
        return r
    }
}

/// Dec 14 (the owner): one week of the Dec 11 bet sizes once the cash is $400+ (src/lib/hourly.ts LIVE_TEST and liveTestCents).
extension Analytics {
    /// The sizes when the server sends no live test (its old Dec 21 end date): they have no end (Dec 15).
    /// Tests of the older sizing set this to nil.
    /// Dec 19 (the owner: "$5 bets"): the bot's hard cap on any bet (src/lib/hourly.ts HALF_CASH_CAP.maxCents).
    static var maxBetCents = 500.0
    static var alwaysLiveTest: Rules.LiveTest? = Rules.LiveTest(until: .distantFuture, minCashCents: 30_000)

    /// Dec 16: from $100 cash a bet is at most 20% (strong) / 5% (weak) of it. Tests of the older sizing set this to false.
    static var shareCap = true

    /// The two sizes at this cash (src/lib/hourly.ts LIVE_TEST): the strong part's and the weak part's.
    static func liveTestSizes(balanceCents b: Double) -> (full: Double, part: Double) {
        let big = b >= 30_000
        // Dec 16 (src/lib/hourly.ts LIVE_TEST): from $100 cash at most 20% (strong) / 5% (weak) of it.
        let share = { (f: Double) in shareCap && b >= 10_000 ? (b * f).rounded(.down) : .infinity }
        let cap = { (c: Double, f: Double) in min(c, share(f), 50_000, b.rounded(.down)) } // Dec 16: $500 cap (was $350)
        // Dec 16 (the owner): from $100 to $1,500 cash a strong hour bets half the cash (to $500), then 20% again.
        let push = shareCap && b >= 10_000 && b < 150_000
        let full = push ? min((b * 0.5).rounded(.down), 50_000, b.rounded(.down)) : cap(big ? 30_000 : 10_000, 0.2)
        return (full, cap(big ? 15_000 : 2_500, 0.05))
    }

    static func liveTestCents(_ lt: Rules.LiveTest, kind: HourKind, widthPct: Double?, comeback: Bool, balanceCents: Double, now: Date = Date(), priceCents: Double? = nil) -> Double? {
        // Dec 15 (the owner: "no keep this indefinite"): no end date, whatever the server's `until` says.
        _ = lt; _ = now
        guard kind != .none else { return nil }
        // Dec 15 11:40 PM PT (the owner: "$300 line, $300/$150", "Yes, make them"; src/lib/hourly.ts liveTestStrong): the big
        // size only on each type's strong part. Under $300 cash $100 / $25, from $300 $300 / $150. The price is only known at
        // the buy: without one the app shows what a strong hour would bet ("up to").
        let w = widthPct
        let under93 = priceCents.map { $0 < 93 } ?? true, atLeast93 = priceCents.map { $0 >= 93 } ?? true
        let strong: Bool
        switch kind {
        case .calm: strong = true
        case .calmBest: strong = under93
        case .nearCalm: strong = (w ?? 1) < 0.62 && under93
        case .band: strong = (w ?? 0) >= 0.8 && atLeast93
        case .other: strong = (w ?? 0) >= 1.5 || under93
        default: strong = false
        }
        let sz = liveTestSizes(balanceCents: balanceCents)
        return strong ? sz.full : sz.part
    }
}

// MARK: Bets since the last loss (Dec 16)

/// Dec 16 (the owner: "when approx do these bets result in a loss ... a progress bar tied to where we are, filling up to
/// likely see a loss"): for bets with no warning signs and bets with one, the bets since that group's last loss next to its
/// average gap between losses. The record of Nov 29 - Dec 16 seeds it (bets sorted by the signs at the buy, as of the
/// 12:45 PM Dec 16 bet); bets the feed tags with a sign count from then on add to it, so the gap keeps sharpening.
extension Analytics {
    struct LossClock: Equatable {
        var label: String
        var bets: Int
        var losses: Int
        var sinceLoss: Int
        /// Bets of this group per day in the record.
        var perDay: Double
        /// Average bets between losses (bets / losses, at least 1 loss counted so a clean run isn't "never").
        var gap: Double { Double(bets) / Double(max(losses, 1)) }
        var fill: Double { min(Double(sinceLoss) / gap, 1) }
        var days: Double { gap / perDay }
    }

    /// Seeds: [bets, losses, bets since the last loss, per day] for 0 and 1 signs, through the Dec 16 12:45 PM bet.
    static let lossClockSeed: [(label: String, bets: Int, losses: Int, since: Int, perDay: Double)] = [
        ("No warning signs", 132, 2, 37, 7.8),
        ("1 warning sign", 179, 13, 1, 10.4),
    ]
    static let lossClockSince = Date(timeIntervalSince1970: 1_797_454_800) // 2026-12-16 21:00 UTC

    static func lossClocks(_ trades: [Trade], series: String) -> [LossClock] {
        // One bet per hour: a retry's trades share the hour's event.
        var byEvent: [String: (at: Date, profit: Double, signs: Int?)] = [:]
        for t in trades where t.ticker.hasPrefix(series + "-") && t.openedAt >= lossClockSince {
            let ev = t.ticker.components(separatedBy: "-T").first ?? t.ticker
            var e = byEvent[ev] ?? (t.openedAt, 0, t.signs)
            e.at = min(e.at, t.openedAt); e.profit += t.profitCents; e.signs = e.signs ?? t.signs
            byEvent[ev] = e
        }
        let live = byEvent.values.sorted { $0.at < $1.at }
        return lossClockSeed.enumerated().map { i, s in
            var c = LossClock(label: s.label, bets: s.bets, losses: s.losses, sinceLoss: s.since, perDay: s.perDay)
            for b in live where b.signs.map({ min($0, 2) }) == i {
                c.bets += 1
                if b.profit < 0 { c.losses += 1; c.sinceLoss = 0 } else { c.sinceLoss += 1 }
            }
            return c
        }
    }
}

// MARK: Skipped bets on paper

/// Dec 16 (the owner: "the bets we skip let's paper trade instead so we can assess if we should have skipped"; Dec 17:
/// "You still haven't updated paper trading"): the Paper tab's record of the skip rule (2+ warning signs). Before the rule
/// (Nov 29 - Dec 16) the bot placed these bets for real; they are replayed at a flat $25 so every hour counts the same.
/// From Dec 16 1 PM PT the bot skips them and logs the bet it would have made (the feed's skipped[].paper).
struct SkipLedger: Equatable {
    struct Entry: Equatable, Identifiable {
        var date: Date
        var priceCents: Double
        var stakeCents: Double
        /// nil while the hour is still open.
        var won: Bool?
        var profitCents: Double?
        var live: Bool
        var line: String = ""
        var id: Date { date }
    }

    static let seedStakeCents = 2500.0
    /// The 31 bets Nov 29 - Dec 16 that had 2+ warning signs (buy time UTC, price, won), from the bot's hour log, Coinbase
    /// one-minute prices and Kalshi's results.
    static let seed: [(String, Double, Bool)] = [
        ("2026-11-30T20:45:00Z", 89, true), ("2026-12-01T14:45:00Z", 90, false), ("2026-12-02T02:45:00Z", 93, false),
        ("2026-12-03T04:45:00Z", 92, true), ("2026-12-03T13:45:00Z", 73, true), ("2026-12-03T14:45:00Z", 91, true),
        ("2026-12-05T07:45:00Z", 90, true), ("2026-12-05T08:45:00Z", 91, true), ("2026-12-05T12:45:00Z", 93, true),
        ("2026-12-05T20:45:00Z", 93, true), ("2026-12-06T02:45:00Z", 92, true), ("2026-12-06T09:45:00Z", 88, false),
        ("2026-12-06T17:45:00Z", 84, true), ("2026-12-06T23:45:00Z", 91, true), ("2026-12-07T17:45:00Z", 78, true),
        ("2026-12-08T05:45:00Z", 91, true), ("2026-12-08T08:45:00Z", 93, false), ("2026-12-08T10:45:00Z", 92, true),
        ("2026-12-08T11:45:00Z", 93, true), ("2026-12-09T01:45:00Z", 91, false), ("2026-12-09T03:45:00Z", 92, false),
        ("2026-12-09T11:45:00Z", 90, true), ("2026-12-10T23:45:00Z", 93, true), ("2026-12-11T01:45:00Z", 91, true),
        ("2026-12-11T06:45:00Z", 90, true), ("2026-12-11T12:45:00Z", 91, true), ("2026-12-11T21:45:00Z", 90, true),
        ("2026-12-14T21:45:00Z", 90, true), ("2026-12-14T22:45:00Z", 93, false), ("2026-12-14T23:45:00Z", 92, true),
        ("2026-12-16T17:45:00Z", 91, true),
    ]

    var entries: [Entry] = []

    init(_ skipped: [SkippedHour]) {
        for (t, p, w) in Self.seed {
            guard let d = FeedDecoding.parseDate(t) else { continue }
            let s = Self.seedStakeCents
            entries.append(Entry(date: d, priceCents: p, stakeCents: s, won: w, profitCents: w ? s * (100 - p) / p : -s, live: false))
        }
        for h in skipped {
            guard let p = h.paper else { continue }
            let line = (p.side == "above" ? "Above" : "Below") + (p.ticker.components(separatedBy: "-T").last.flatMap(Double.init).map { " " + Format.dollars0($0.rounded()) } ?? "")
            entries.append(Entry(date: h.closeTime.addingTimeInterval(-15 * 60), priceCents: p.priceCents, stakeCents: p.stakeCents,
                                 won: p.result.map { $0 == "won" }, profitCents: p.profitCents, live: true, line: line))
        }
        entries.sort { $0.date < $1.date }
    }

    struct Tally: Equatable { var bets = 0, won = 0, lost = 0, open = 0; var netCents = 0.0 }
    func tally(live: Bool?) -> Tally {
        var t = Tally()
        for e in entries where live == nil || e.live == live! {
            guard let w = e.won, let c = e.profitCents else { t.open += 1; continue }
            t.bets += 1; t.netCents += c
            if w { t.won += 1 } else { t.lost += 1 }
        }
        return t
    }
    /// What skipping has saved (+) or cost (-): the opposite of what the skipped bets made.
    var savedCents: Double { -tally(live: nil).netCents }
    /// Running total saved, settled bets only.
    var points: [Analytics.Point] {
        var total = 0.0, out: [Analytics.Point] = []
        for e in entries { guard let c = e.profitCents else { continue }; total -= c; out.append(.init(date: e.date, cents: total)) }
        return out
    }
    /// The skip rule is worth keeping while the skipped bets win less often than their price says they should.
    var averagePrice: Double {
        let s = entries.filter { $0.won != nil }
        return s.isEmpty ? 0 : s.reduce(0) { $0 + $1.priceCents } / Double(s.count)
    }
}
