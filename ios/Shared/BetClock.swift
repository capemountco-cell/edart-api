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
    /// Set when the owner tapped Raise for this buy (the stored value is only a marker since Dec 9 PM PT, not a size).
    var overrideCents: Double? = nil
    /// What a Raise tap would bet if the hour is plain Calm at :45 (balance x the calm raise share at 93%), when the bot has
    /// a calm raise. Best calm hours are raised without a tap; near-calm, band and other jumpy hours ignore the tap.
    var raiseCents: Double? = nil
    /// A short line after a tap ("Set: $200 this hour", "Wrong PIN").
    var note: String? = nil
    /// The bet bought at :45 that is waiting for its top-of-hour result (from the feed), if any.
    var placed: InPlay? = nil
    /// The last money-maker result, when it closed in the last 20 minutes.
    var lastResultCents: Double? = nil
    /// Dec 10 (the owner: "$250, then $300?"): when a Choppy hour sits within 0.1 points of a size step, the two sizes it can
    /// land on at :45, low to high ("$250–$300"). nil when the size is not near a step or a cap (comeback, big move) set it.
    var rangeText: String? = nil
    /// Dec 16: the warning signs for this hour's likely line (nil until a line is priced 90-95%), and the 1-sign cap (10% of the cash since Dec 18).
    var signs: [String]? = nil
    var signCapCents: Double? = nil
    /// Dec 17 (the owner, a 12:54 AM card showing "Wild $25–$37" while Kalshi listed no Bitcoin hour): true when Kalshi
    /// hasn't listed this hour's market 5+ minutes after the hour, so there is nothing to bet on yet.
    var noMarket: Bool? = nil
    /// Dec 20, 2026 (the owner's lock screen showed "$5, goes through 7:45 AM" after the hourly bet moved to paper): true
    /// while the hourly money-maker bets on paper only, so nothing goes through at :45.
    var paperOnly: Bool? = nil

    /// When the card stops being true as is: the :44 lock while deciding, the open bet's close while in play.
    var staleDate: Date { placed?.closeTime ?? deadline }

    /// When the bet for this hour settles: the open bet's close, else 15 minutes after the :45 buy.
    var resultTime: Date { placed?.closeTime ?? betTime.addingTimeInterval(15 * 60) }

    /// "Won $7.48" / "Lost $125.00" for the last result, if recent.
    var lastResultText: String? {
        lastResultCents.map { $0 >= 0 ? "Last bet won \(Format.money($0, signed: false))" : "Last bet lost \(Format.money(-$0, signed: false))" }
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
        case .calm: name = "Still"
        case .calmBest: name = "Sweet spot"
        case .nearCalm: name = "Mild"
        case .band: name = "Choppy"
        case .other: name = "Wild"
        case .none: name = "No bet"
        }
        var snap = BetSnapshot(betCents: next.cents, kind: name, canRaise: k == .calm || k == .calmBest, widthPct: width, deadline: dl, betTime: bet,
                               streak: Analytics.streak(f.trades, series: f.rules.series))
        if let o = f.override, abs(o.closeTime.timeIntervalSince(bet.addingTimeInterval(15 * 60))) < 60 { snap.overrideCents = o.cents }
        if let r = f.rules.calmRaise, r.share() > 0, next.mood != .comeback {
            let normal = f.rules.calmFixedCents ?? 0
            let c = min((f.balanceCents * r.share()).rounded(.down), 100000, f.balanceCents.rounded(.down))
            if min(c, Analytics.maxBetCents) > normal { snap.raiseCents = min(c, Analytics.maxBetCents) }
        }
        // Dec 16 (the owner: "all should say the same thing"): outside Still, the live-test size is set at :45 by the width
        // and the price then, so a single number flips between screens read a minute apart. Every screen shows both sizes.
        // Dec 18: both sizes within the bot's cash cap (20% of the cash since Dec 18 11:55 AM PT, Analytics.nextBet), like the bet itself.
        let raw = Analytics.liveTestSizes(balanceCents: f.balanceCents)
        let cashCap = min(Analytics.maxBetCents, max(1, (f.balanceCents * 0.20).rounded(.down)))
        let sz = (part: min(raw.part, cashCap), full: min(raw.full, cashCap))
        if k != .calm, k != .none, (f.rules.liveTest ?? Analytics.alwaysLiveTest) != nil, sz.part < sz.full,
           next.cents == sz.full || next.cents == sz.part {
            snap.rangeText = "\(Format.stake(sz.part))–\(Format.stake(sz.full))"
        } else if k == .band, let w = width { snap.rangeText = Self.bandRange(widthPct: w, cents: next.cents, rules: f.rules) }
        if let w = f.hour?.warn { snap.signs = w.signs; snap.signCapCents = min(Analytics.maxBetCents, max(1, (f.balanceCents * 0.10).rounded(.down))) }
        if Self.noMarket(hourListed: f.hour != nil, betTime: bet, now: now) {
            snap.noMarket = true; snap.kind = "No market"; snap.betCents = nil; snap.rangeText = nil; snap.signs = nil
        }
        if f.rules.moneyMakerLive == false {
            snap.paperOnly = true; snap.kind = "Paper only"; snap.betCents = nil; snap.rangeText = nil; snap.signs = nil; snap.canRaise = false
        }
        if let p = f.inPlay, p.closeTime > now { snap.placed = p }
        if let t = f.trades.filter({ $0.ticker.hasPrefix(f.rules.series + "-") }).max(by: { $0.closedAt < $1.closedAt }),
           now.timeIntervalSince(t.closedAt) < 20 * 60 { snap.lastResultCents = t.profitCents }
        return snap
    }

    /// Kalshi opens the next hour's market around the top of the hour; with none 5+ minutes later (more than 40 minutes
    /// before the :45 buy) it hasn't listed this hour, as on Thursday nights about midnight to 2 AM PT (Dec 3, 10 and 17).
    static func noMarket(hourListed: Bool, betTime: Date, now: Date) -> Bool {
        !hourListed && betTime.timeIntervalSince(now) <= 40 * 60 && betTime > now
    }

    /// Choppy's sizes step with the width (e.g. $1 under 0.80%, $300 to 1.00%, $250 to 1.20%). Near a step, the width at :45
    /// can land on either side, so give both sizes. Only when `cents` is the step's own size (no cap took over).
    static func bandRange(widthPct w: Double, cents: Double, rules: Rules, near: Double = 0.1) -> String? {
        guard let jb = rules.jumpyBand else { return nil }
        var steps: [(lo: Double, hi: Double, cents: Double)] = []
        let lowTop = jb.low.map { max(jb.minWidthPct, $0.maxWidthPct) } ?? jb.minWidthPct
        if let l = jb.low, lowTop > jb.minWidthPct { steps.append((jb.minWidthPct, lowTop, l.cents)) }
        let wideFrom = jb.wide.map { min(max($0.minWidthPct, lowTop), jb.maxWidthPct) } ?? jb.maxWidthPct
        if wideFrom > lowTop { steps.append((lowTop, wideFrom, jb.cents)) }
        if let wd = jb.wide, jb.maxWidthPct > wideFrom { steps.append((wideFrom, jb.maxWidthPct, wd.cents)) }
        guard let i = steps.firstIndex(where: { w >= $0.lo && w < $0.hi }), steps[i].cents == cents else { return nil }
        var other: Double?
        if i > 0, w - steps[i].lo < near - 1e-9 { other = steps[i - 1].cents }
        if i + 1 < steps.count, steps[i].hi - w < near - 1e-9 { other = steps[i + 1].cents }
        guard let o = other, o != cents else { return nil }
        return "\(Format.stake(min(o, cents)))–\(Format.stake(max(o, cents)))"
    }

    /// True when the owner tapped Raise for this hour (or the bet in play was raised by the owner's tap).
    var isOneTap: Bool { placed.map { $0.raiseBy == "tap" || ($0.oneTapCents != nil && $0.raiseBy == nil) } ?? raiseTapped }

    /// True when the owner tapped Raise for the next buy (an older app's tap; the Lower tap stores 200).
    var raiseTapped: Bool { overrideCents != nil && overrideCents != Self.lowerMarker }

    /// Dec 16 (the owner: "if it's risky we want to be able to one tap lower a bet"): the Lower tap, stored as cents 200
    /// (src/lib/hourly.ts LOWER_TAP). The bot then bets a quarter of what it would bet, at least $1.
    static let lowerMarker = 200.0
    var lowerTapped: Bool { overrideCents == Self.lowerMarker }
    static func lowered(_ c: Double) -> Double { min(c, max(100, (c * 0.25).rounded(.down))) }

    /// The single size the bot is heading for before a Lower tap (the top of a range), nil when it skips.
    var plannedCents: Double? {
        // Dec 18 11:55 AM PT: any warning sign skips the hour (Clean hours only).
        if let n = signs?.count, n >= 1 { return nil }
        return effectiveCents
    }

    /// The Lower button: what the bet becomes ("Lower to $6.90"); nil when there is nothing to lower (the bot skips).
    var lowerButtonText: String? { plannedCents.map { "Lower to \(Format.stake(Self.lowered($0)))" } }

    /// Dec 16 (the owner: "update the widgets to utilize the warning update"): short risk words for small spaces.
    /// "No warning signs" / "1 warning sign" / "2 signs · skip"; nil until a line is priced 90-95%.
    var riskShort: String? {
        guard let n = signs?.count else { return nil }
        return n == 0 ? "No warning signs" : n == 1 ? "1 warning sign" : "\(n) signs · skip"
    }
    /// The tightest form, for the lock screen and the Dynamic Island: "✓", "⚠︎1", "⚠︎2".
    var riskMark: String? { signs.map { $0.isEmpty ? "✓" : "⚠︎\($0.count)" } }

    /// The line under a tapped Lower.
    var lowerSetText: String { "Lowered for this hour: a quarter of the bet" }

    /// The size expected to go through: the Raise size when tapped and the hour looks plain Calm now, else the rules' size
    /// (which already includes the automatic raise in best calm hours). The bot decides at :45 from the hour as it is then.
    var effectiveCents: Double? { raiseTapped && kind == "Still" ? (raiseCents ?? betCents) : betCents }

    /// The Raise button's text: what it would bet if the hour is Still at :45.
    var raiseButtonText: String { raiseCents.map { "Raise if Still · \(Format.stake($0))" } ?? "Raise if Still" }

    /// The line under a tapped Raise.
    var raiseSetText: String { "Raise set: only if the hour is Still at :45" }

    /// The forecast size: both sizes while :45 can still land on either, else the one size.
    var betText: String {
        if paperOnly == true { return "Paper" }
        // Dec 16: the warning signs settle the size once the line is known: 2+ skip, 1 at most 10% of the cash (25% until Dec 18).
        if let n = signs?.count, n >= 1 { return "Skip" }
        if lowerTapped, let c = plannedCents { return Format.stake(Self.lowered(c)) }
        if let r = rangeText, !(raiseTapped && kind == "Still") { return r }
        return effectiveCents.map { Format.stake($0) } ?? "—"
    }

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
        case .deciding: return (s.lowerTapped ? "Lowered · " : s.raiseTapped ? "Raise set · " : "") + s.kind + (s.widthPct.map { " " + Format.width($0) } ?? "")
        case .inPlay, .settled:
            let tag = s.isOneTap ? "Raised by tap · " : (s.placed?.raiseBy == "auto" ? "Auto raise · " : "")
            return tag + (s.placedText ?? "")
        case .locked: return "at \(Format.time(s.betTime))"
        }
    }
}

extension BetSnapshot {
    /// "Clean · no warning signs · up to 20% of the cash", "Skip · 1 warning sign: weak hour · no bet this hour", "Skip · 2 warning signs: ... · no bet this hour".
    var signsText: String? {
        guard let s = signs else { return nil }
        switch s.count {
        case 0: return "Clean · no warning signs · up to 20% of the cash"
        case 1: return "Skip · 1 warning sign: \(s[0]) · no bet this hour"
        default: return "Skip · \(s.count) warning signs: \(s.joined(separator: ", ")) · no bet this hour"
        }
    }
}
