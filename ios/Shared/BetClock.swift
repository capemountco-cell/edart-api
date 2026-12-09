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
    /// The bet bought at :45 that is waiting for its top-of-hour result (from the feed), if any.
    var placed: InPlay? = nil
    /// The last money-maker result, when it closed in the last 20 minutes.
    var lastResultCents: Double? = nil

    /// When the card stops being true as is: the :44 lock while deciding, the open bet's close while in play.
    var staleDate: Date { placed?.closeTime ?? deadline }

    /// When the bet for this hour settles: the open bet's close, else 15 minutes after the :45 buy.
    var resultTime: Date { placed?.closeTime ?? betTime.addingTimeInterval(15 * 60) }

    /// "Won $7.48" / "Lost $125.00" for the last result, if recent.
    var lastResultText: String? {
        lastResultCents.map { $0 >= 0 ? "Last bet won \(Format.stake($0))" : "Last bet lost \(Format.stake(-$0))" }
    }

    /// "$125 on above $47,300 at 94%" for the open bet.
    var placedText: String? {
        guard let p = placed else { return nil }
        let strike = p.strike.map { " $" + Int($0).formatted() } ?? ""
        let price = p.priceCents.map { " at \(Int($0))%" } ?? ""
        return "\(p.side)\(strike)\(price)"
    }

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
        if let p = f.inPlay, p.closeTime > now { snap.placed = p }
        if let t = f.trades.filter({ $0.ticker.hasPrefix(f.rules.series + "-") }).max(by: { $0.closedAt < $1.closedAt }),
           now.timeIntervalSince(t.closedAt) < 20 * 60 { snap.lastResultCents = t.profitCents }
        return snap
    }

    /// True when the owner's one-tap sets (or set) this hour's size instead of the hour-type rules.
    var isOneTap: Bool { placed.map { $0.oneTapCents != nil } ?? (overrideCents != nil) }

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

/// The four steps of an hour, shared by the widgets and the Live Activity so they always agree.
enum BetPhase {
    case deciding  // before :44: countdown and one-tap sizes
    case locked    // :44 until the app or widget fetches the bet that went in
    case inPlay    // the bet the bot bought, counting down to the result
    case settled   // past the close: the result is in

    init(_ s: BetSnapshot, stale: Bool) {
        if s.placed != nil { self = stale ? .settled : .inPlay } else { self = stale ? .locked : .deciding }
    }

    func tag(_ s: BetSnapshot) -> String {
        let hour = Format.hourLabel(s.resultTime.addingTimeInterval(-15 * 60))
        switch self {
        case .deciding: return "THIS HOUR · \(hour)"
        case .locked: return "LOCKED · \(hour)"
        case .inPlay: return "IN PLAY · \(hour)"
        case .settled: return "RESULT · \(hour)"
        }
    }

    func timerEnd(_ s: BetSnapshot) -> Date? {
        switch self {
        case .deciding: return s.deadline
        case .inPlay: return s.resultTime
        case .locked, .settled: return nil
        }
    }

    var timerLabel: String {
        switch self {
        case .deciding: return "left to change"
        case .inPlay: return "to the result"
        case .locked: return "result at the hour"
        case .settled: return "open for the result"
        }
    }

    func sizeText(_ s: BetSnapshot) -> String {
        switch self {
        case .inPlay, .settled: return s.placed.map { Format.stake(($0.costCents / 100).rounded() * 100) } ?? "—"
        case .deciding: return s.betText
        case .locked: return "Set"
        }
    }

    func detail(_ s: BetSnapshot) -> String {
        switch self {
        case .deciding: return s.overrideCents != nil ? "One-tap" : s.kind
        case .inPlay, .settled: return s.placed?.oneTapCents != nil ? "One-tap · " + (s.placedText ?? "") : (s.placedText ?? "")
        case .locked: return "at \(Format.time(s.betTime))"
        }
    }
}
