import Foundation
import Observation
import UIKit

enum AppConfig {
    /// Supabase edge function that serves the bot's data. The anon key is Supabase's public client key (safe to ship);
    /// all private keys (Kalshi, the bot's diagnostics token) stay on the server.
    static let feedURL = URL(string: "https://owmjaetntlnugtaelvkr.supabase.co/functions/v1/monemetrics-app")!
    static let anonKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im93bWphZXRudGxudWd0YWVsdmtyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ0MDEyMjcsImV4cCI6MjEwOTk3NzIyN30.kTSvV_Y8KbizdTVPid5mQhkbblzNGY6CpcIDwduZkrI"
    /// Kalshi doesn't let apps withdraw on your behalf, so Cash out opens Kalshi with the amount copied.
    static let kalshiWithdrawURL = URL(string: "https://kalshi.com/portfolio")!
    static let refreshSeconds: UInt64 = 60
}

struct FeedClient {
    var session: URLSession = .shared

    struct ServerError: LocalizedError {
        var message: String
        var errorDescription: String? { message }
    }

    func fetch() async throws -> Feed {
        var req = URLRequest(url: AppConfig.feedURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 45)
        req.setValue("Bearer \(AppConfig.anonKey)", forHTTPHeaderField: "Authorization")
        req.setValue(AppConfig.anonKey, forHTTPHeaderField: "apikey")
        let (data, resp) = try await session.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard code == 200 else {
            let msg = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            throw ServerError(message: msg ?? "Server answered \(code)")
        }
        return try FeedDecoding.decoder().decode(Feed.self, from: data)
    }
}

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
        } catch {
            lastError = error.localizedDescription
        }
        now = Date()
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
    var accuracy24h: Analytics.Accuracy { Analytics.accuracy(trades, series: series, lastHours: 24, now: now) }
    var accuracy7d: Analytics.Accuracy { Analytics.accuracy(trades, series: series, lastHours: 24 * 7, now: now) }
    var comparison: Analytics.Comparison { Analytics.comparison(trades, series: series, now: now) }
    var runningToday: [Analytics.Point] { Analytics.runningToday(trades, now: now) }
    var runningYesterday: [Analytics.Point] { Analytics.runningYesterday(trades, now: now) }
    var runningWeek: [Analytics.Point] { Analytics.runningWeek(trades, now: now) }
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
        return Analytics.raiseAdvice(betCents: Analytics.betCents(for: k, rules: f.rules),
                                     row: liveHourMix?.rows.first(where: { $0.kind == k }), balanceCents: f.balanceCents)
    }
    func periodTotals(_ p: Analytics.Period) -> Analytics.Totals { Analytics.periodTotals(trades, series: series, period: p, now: now) }
    var nextBetTime: Date? {
        guard let h = feed?.hour else { return nil }
        return Analytics.nextBetTime(closeTime: h.closeTime, now: now)
    }
    var comebackWins: Int? {
        guard let f = feed else { return nil }
        return Analytics.comebackWins(f.trades, rules: f.rules)
    }
}
