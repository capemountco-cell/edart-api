import ActivityKit
import Foundation

/// The hourly decision clock, shared by the app, its widgets and its Live Activity.
/// The money-maker buys at :45; changes can't go live from :44 to :47 and take about 3-4 minutes to make and publish,
/// so :40 is the last safe moment to ask for a bigger (or smaller) bet.
enum BetClock {
    static let deadlineMinute = 40
    static let betMinute = 45
    static let alertMinutes = [30, 38, 40]

    /// The next :45 buy (this hour until :45, then next hour).
    static func betTime(after now: Date, calendar: Calendar = .current) -> Date {
        var c = calendar.dateComponents([.year, .month, .day, .hour], from: now)
        c.minute = betMinute
        let t = calendar.date(from: c) ?? now
        return t > now ? t : t.addingTimeInterval(3600)
    }

    /// The decision deadline (:40) for the next buy.
    static func deadline(after now: Date, calendar: Calendar = .current) -> Date {
        betTime(after: now, calendar: calendar).addingTimeInterval(-Double(betMinute - deadlineMinute) * 60)
    }

    /// True between the deadline and the buy: too late to change this hour's bet.
    static func isLocked(_ now: Date, calendar: Calendar = .current) -> Bool {
        let d = deadline(after: now, calendar: calendar)
        return now >= d
    }
}

/// What the widgets and the Live Activity show about the next bet.
struct BetSnapshot: Codable, Hashable {
    var betCents: Double?
    var kind: String
    var canRaise: Bool?
    var widthPct: Double?
    var deadline: Date
    var betTime: Date
    var streak: Int?

    static func make(feed: Feed?, now: Date) -> BetSnapshot {
        let bet = BetClock.betTime(after: now)
        let dl = BetClock.deadline(after: now)
        guard let f = feed else { return BetSnapshot(betCents: nil, kind: "—", canRaise: nil, widthPct: nil, deadline: dl, betTime: bet, streak: nil) }
        let width = f.hour?.widthPct
        let k = Analytics.hourKind(widthPct: width, rules: f.rules)
        let next = Analytics.nextBet(f.trades, rules: f.rules, balanceCents: f.balanceCents, widthPct: width)
        let name: String
        switch k {
        case .calm: name = "Calm"
        case .nearCalm: name = "Near-calm"
        case .band: name = "Band"
        case .other: name = "Other jumpy"
        case .none: name = "No bet"
        }
        return BetSnapshot(betCents: next.cents, kind: name, canRaise: k != .band, widthPct: width, deadline: dl, betTime: bet,
                           streak: Analytics.streak(f.trades, series: f.rules.series))
    }

    var betText: String { betCents.map { Format.stake($0) } ?? "—" }
}

/// The Live Activity's data: the countdown to :40 for the next :45 buy.
struct BetActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var snapshot: BetSnapshot
    }
    var name: String = "Next bet"
}
