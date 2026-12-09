import ActivityKit
import Foundation

/// The hourly decision clock, shared by the app, its widgets and its Live Activity.
/// The money-maker buys at :45. A one-tap size from the app reaches the bot until :44 (the server refuses later taps).
enum BetClock {
    static let deadlineMinute = 44
    static let betMinute = 45
    static let alertMinutes = [30, 40, 44]

    /// The next :45 buy (this hour until :45, then next hour).
    static func betTime(after now: Date, calendar: Calendar = .current) -> Date {
        var c = calendar.dateComponents([.year, .month, .day, .hour], from: now)
        c.minute = betMinute
        let t = calendar.date(from: c) ?? now
        return t > now ? t : t.addingTimeInterval(3600)
    }

    /// The decision deadline (:44) for the next buy.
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
    /// The owner's one-tap size for this buy, if set.
    var overrideCents: Double? = nil
    /// A short line after a tap ("Set: $200 this hour", "Wrong PIN").
    var note: String? = nil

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
        var snap = BetSnapshot(betCents: next.cents, kind: name, canRaise: k != .band, widthPct: width, deadline: dl, betTime: bet,
                               streak: Analytics.streak(f.trades, series: f.rules.series))
        if let o = f.override, abs(o.closeTime.timeIntervalSince(bet.addingTimeInterval(15 * 60))) < 60 { snap.overrideCents = o.cents }
        return snap
    }

    /// The size that will go through: the one-tap size if set, else the rules' size.
    var effectiveCents: Double? { overrideCents ?? betCents }

    /// One-tap choices shown on the Live Activity and widget: bigger sizes than the rules' bet.
    var raiseChoices: [Int] {
        let base = Int(betCents ?? 0)
        return [5000, 12500, 20000].filter { $0 > base }.suffix(2).map { $0 }
    }

    var betText: String { effectiveCents.map { Format.stake($0) } ?? "—" }

    /// The one-tap deadline: the server takes changes until :44.
    var tapDeadline: Date { betTime.addingTimeInterval(-60) }
}

/// The Live Activity's data: the countdown to :40 for the next :45 buy.
struct BetActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var snapshot: BetSnapshot
    }
    var name: String = "Next bet"
}
