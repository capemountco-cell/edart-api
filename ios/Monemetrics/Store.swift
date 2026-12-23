import Foundation
import Observation
import UIKit

/// Small JSON file store in Application Support.
struct DiskStore {
    var directory: URL

    static var standard: DiskStore {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Monemetrics", isDirectory: true)
        try? FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        return DiskStore(directory: base)
    }

    func load<T: Decodable>(_ type: T.Type, _ name: String) -> T? {
        guard let data = try? Data(contentsOf: directory.appendingPathComponent(name)) else { return nil }
        return try? FeedDecoding.decoder().decode(type, from: data)
    }

    func save<T: Encodable>(_ value: T, _ name: String) {
        guard let data = try? FeedDecoding.encoder().encode(value) else { return }
        try? data.write(to: directory.appendingPathComponent(name), options: .atomic)
    }
}

@Observable
@MainActor
final class AppModel {
    var feed: Feed?
    var lastError: String?
    var isLoading = false
    var cashOuts: [CashOutEntry] = []
    var now = Date()

    private let client: FeedClient
    private let disk: DiskStore

    init(client: FeedClient = FeedClient(), disk: DiskStore = .standard) {
        self.client = client
        self.disk = disk
        feed = disk.load(Feed.self, "feed.json")
        cashOuts = disk.load([CashOutEntry].self, "cashouts.json") ?? []
    }

    var series: String { feed?.rules.series ?? "KXBTCD" }
    var trades: [Trade] { feed?.trades ?? [] }

    func refresh() async {
        guard !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            let f = try await client.fetch()
            feed = f
            lastError = nil
            disk.save(f, "feed.json")
            BetAlerts.shared.update(feed: f)
        } catch {
            lastError = error.localizedDescription
        }
        now = Date()
        if let w = botWarning { BetAlerts.shared.botQuiet(w, since: feed?.bot?.lastOkAt) }
    }

    /// Dec 11: the bot-quiet warning (10+ minutes without an answer), or nil.
    var botWarning: String? {
        if let e = lastError, e.hasPrefix("The bot hasn't answered") { return e }
        guard let f = feed, let b = f.bot else { return nil }
        let q = b.quiet(generatedAt: f.generatedAt)
        // Dec 17 (the owner: "what's up with kalshi?"): with no Bitcoin hour listed, the quiet bot is Kalshi's pause, not ours.
        if q >= 10, f.hour == nil { return BotStatus.kalshiPaused }
        return BotStatus.warning(quiet: q, backupRunning: b.backupRunning ?? false)
    }

    /// Dec 12: the phone hasn't reached the server for 3+ minutes. That is not the bot going quiet (the bot runs on the
    /// server whether or not the phone is online), so it is said as such, and never as a "Bot is quiet" notification.
    var offlineNote: String? {
        guard lastError != nil, botWarning == nil, let f = feed, now.timeIntervalSince(f.generatedAt) >= 180 else { return nil }
        return "This phone hasn't reached the server since \(Format.time(f.generatedAt)). The bot keeps betting on its own; this only means the app can't see it."
    }

    func autoRefresh() async {
        while !Task.isCancelled {
            await refresh()
            try? await Task.sleep(nanoseconds: AppConfig.refreshSeconds * 1_000_000_000)
        }
    }

    // MARK: Derived numbers

    var today: Analytics.Totals { Analytics.today(trades, series: series, now: now) }
    var profit24h: Double { Analytics.profit(trades, lastHours: 24, now: now) }
    var perHour: Double { Analytics.perHour(trades, now: now) }
    var perDay: Double { Analytics.perDay(trades, now: now) }
    var hourly: [Analytics.Bucket] { Analytics.hourly(trades, now: now) }
    var daily: [Analytics.Bucket] { Analytics.daily(trades, now: now) }
    var streak: Int { Analytics.streak(trades, series: series) }
    var streakAll: Int { Analytics.streakAll(trades) }
    var bestStreakToday: Int { Analytics.bestStreakToday(trades, now: now) }
    var accuracy24h: Analytics.Accuracy { Analytics.accuracy(trades, series: series, lastHours: 24, now: now) }
    var accuracy7d: Analytics.Accuracy { Analytics.accuracy(trades, series: series, lastHours: 24 * 7, now: now) }
    var comparison: Analytics.Comparison { Analytics.comparison(trades, series: series, now: now) }
    var runningToday: [Analytics.Point] { Analytics.runningToday(trades, now: now) }
    var runningYesterday: [Analytics.Point] { Analytics.runningYesterday(trades, now: now) }
    var runningWeek: [Analytics.Point] { Analytics.runningWeek(trades, now: now) }
    var hourBars: [Analytics.HourBar] { Analytics.hourBars(trades, now: now) }
    var dailyRates: [Analytics.DayRate] { Analytics.dailyRates(trades, series: series, now: now) }
    var liveHourMix: Analytics.LiveHourMix? {
        guard let f = feed else { return nil }
        return Analytics.liveHourMix(f.trades, rules: f.rules, now: now)
    }
    var hourKindNow: Analytics.HourKind? {
        guard let f = feed, let h = f.hour else { return nil }
        return Analytics.hourKind(widthPct: h.widthPct, rules: f.rules)
    }

    var cashOut: Analytics.CashOut {
        guard let f = feed else { return Analytics.CashOut(availableCents: 0, profit24hCents: 0, limit: .nothing) }
        return Analytics.cashOut(balanceCents: f.balanceCents, floorCents: f.floorCents, profit24hCents: profit24h, alreadyCashedCents: cashedOut24h)
    }

    var nextBet: Analytics.NextBet? {
        guard let f = feed else { return nil }
        return Analytics.nextBet(f.trades, rules: f.rules, balanceCents: f.balanceCents, widthPct: f.hour?.widthPct)
    }

    var jumpyTestActive: Bool {
        guard let f = feed else { return false }
        return Analytics.jumpyTestActive(f.trades, rules: f.rules)
    }

    // MARK: Cash out

    /// Records the cash-out, copies the amount and opens Kalshi to withdraw it.
    func cashOutNow() {
        let c = cashOut
        guard c.availableCents > 0 else { return }
        let entry = CashOutEntry(id: UUID(), date: Date(), amountCents: c.availableCents, profit24hCents: c.profit24hCents)
        cashOuts.insert(entry, at: 0)
        disk.save(cashOuts, "cashouts.json")
        UIPasteboard.general.string = String(format: "%.2f", c.availableCents / 100)
        UIApplication.shared.open(AppConfig.kalshiWithdrawURL)
    }

    /// Cash taken out in the last 24 hours (from this app's log).
    var cashedOut24h: Double {
        let start = now.addingTimeInterval(-86400)
        return cashOuts.filter { $0.date >= start }.reduce(0) { $0 + $1.amountCents }
    }
}

extension AppModel {
    /// Every rule that bet real money today, the ones now on paper included (for the day's total).
    var liveRulesAllToday: [Analytics.LiveRuleDay] {
        guard let f = feed else { return [] }
        return Analytics.liveRules(f.trades, series: f.rules.series, since: Analytics.startOfDay(now), promoted: f.paperRules ?? [])
    }
    /// Dec 18 9:00 PM PT (the owner: "Everything listed is supposed to be tied to real $"): only rules betting real money now.
    /// The money-maker, Band55 and Late60 went to paper on Dec 18; promoted rules show only while live.
    var liveRulesToday: [Analytics.LiveRuleDay] {
        liveRulesAllToday.filter { !Analytics.LiveRule.offRealMoney.contains($0.rule.id) }
    }
    var gradesToday: [Analytics.GradeDay] {
        guard let f = feed else { return [] }
        return Analytics.grades(f.trades, series: f.rules.series, since: Analytics.startOfDay(now))
    }
    /// The next bet's grade from the bot's warning signs for the line it would buy now (nil before a line is priced 90-95%).
    var gradeNow: Analytics.Grade? { feed?.hour?.warn.map { Analytics.Grade(signs: $0.signs.count) } }
    var kindsToday: [Analytics.KindDay] {
        guard let f = feed else { return [] }
        return Analytics.kindsToday(f.trades, rules: f.rules, now: now)
    }
    func kinds(_ r: Analytics.MixRange) -> [Analytics.KindDay] {
        guard let f = feed else { return [] }
        let start: Date
        switch r {
        case .today: start = Analytics.startOfDay(now)
        case .day: start = now.addingTimeInterval(-86400)
        case .week: start = now.addingTimeInterval(-7 * 86400)
        }
        return Analytics.kinds(f.trades, rules: f.rules, since: start)
    }
    func raiseAdvice(_ k: Analytics.HourKind) -> Analytics.RaiseAdvice? {
        guard let f = feed else { return nil }
        return Analytics.raiseAdvice(k, rules: f.rules, rates: f.kindRates)
    }
    func periodTotals(_ p: Analytics.Period) -> Analytics.Totals { Analytics.periodTotals(trades, series: series, period: p, now: now) }
    var nextBetTime: Date? {
        // From :45 to :00 Kalshi may not have opened the next hour yet (no reading): the next bet is still at the next :45.
        guard let h = feed?.hour else { return feed == nil ? nil : BetClock.betTime(after: now) }
        return Analytics.nextBetTime(closeTime: h.closeTime, now: now)
    }
    var comebackWins: Int? {
        guard let f = feed else { return nil }
        return Analytics.comebackWins(f.trades, rules: f.rules)
    }
}
