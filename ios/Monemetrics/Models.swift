import Foundation

/// The feed served by the Supabase edge function `monemetrics-app` (ios/server/monemetrics-app/index.ts).
struct Feed: Codable, Equatable {
    var generatedAt: Date
    var balanceCents: Double
    var floorCents: Double
    var openPositions: Int
    var trades: [Trade]
    var rules: Rules
    var hour: Hour?
    /// The owner's one-tap size for the next buy, if set (monemetrics.bet_override).
    var override: BetOverride?
    /// The money-maker bet bought at :45 and waiting for the top-of-hour result, if any.
    var inPlay: InPlay?
    /// True once the MONEMETRICS_PIN secret is set on the server.
    var oneTapReady: Bool?
    var problems: [String]?
    /// Each hour's ladder width at the :30 forecast and at the :45 buy, newest first (last 24 hours, from the server).
    var hourChanges: [HourChange]? = nil
    /// The in-play hour's reading after the :45 buy (it narrows toward the close; it never decides a bet). `hour` is
    /// always the hour of the NEXT bet.
    var liveHour: Hour? = nil
    /// Live win record per hour type since Dec 9, through the last midnight PT (updated once a day, from the server).
    var kindRates: KindRates? = nil
    /// Dec 11: when the bot last answered and whether the backup path is running (bot-watch.sql).
    var bot: BotStatus? = nil
    /// Every hour of the last 8 days with no trade, newest first, with the bot's reason (Dec 13, History's Skipped filter).
    var skipped: [SkippedHour]? = nil
    /// Dec 17 (the owner: "update the paper trading app side ... it needs to operate like live trading"): each paper rule's
    /// own $3 account, its open bet and its bets, newest first (from the server, settled on Kalshi's results).
    var paperRules: [PaperRule]? = nil
    /// Dec 22, 2026 (the owner, 2 AM, Hour fav's bets riding: "why can't I see the bets"): every real bet still open at
    /// Kalshi, any rule, so History lists it before it settles (from the server).
    var openBets: [OpenBet]? = nil
}

/// A real bet still open at Kalshi (no result yet): the side held, what it cost, and our side's price right now.
struct OpenBet: Codable, Equatable, Hashable, Identifiable {
    var ticker: String
    /// "yes" (up) or "no" (down).
    var side: String
    var contracts: Double
    var costCents: Double
    var priceCents: Double?
    var openedAt: Date?
    var closeTime: Date?
    /// The market's price for our side right now (%): its chance of winning.
    var winNowPct: Double?
    var id: String { ticker }

    /// The bet as a trade with no result yet, so History names its rule the same way as a settled bet.
    func asTrade(now: Date) -> Trade {
        Trade(ticker: ticker, side: side == "yes" ? "up" : "down", contracts: contracts, boughtAtCents: priceCents ?? 0,
              costCents: costCents, profitCents: 0, openedAt: openedAt ?? now, closedAt: closeTime ?? now, how: "open")
    }
}

/// One paper rule's account: $1 bets (or what's left under $1), settled on Kalshi's results. Paper only: nothing is sent.
struct PaperRule: Codable, Equatable, Hashable, Identifiable {
    struct Bet: Codable, Equatable, Hashable, Identifiable {
        var ticker: String
        var side: String
        var label: String
        var priceCents: Double
        var stakeCents: Double
        var placedAt: Date
        var closeTime: Date
        var result: String?
        var profitCents: Double?
        var id: String { ticker + "|" + side }
    }
    var id: String
    var name: String
    var what: String
    var startCents: Double
    var startedAt: Date
    var balanceCents: Double
    var wins: Int
    var losses: Int
    var bust: Bool
    var open: Bet?
    var bets: [Bet]
    /// Dec 18 PM: when the bot promoted this rule to real money (3+ paper wins while ahead); nil while it is paper only.
    var liveSince: Date? = nil
    /// Dec 19, 2026: whether the bot can put this rule live (nil from an older server: LiveSim.promotableIDs decides).
    var promotable: Bool? = nil
    /// Dec 24, 2026 (the owner: "how far along is paper from going live"): a rule's standing on the bot's stricter paper
    /// test, from the monemetrics-strict function. Real money ($0.25) only while it has needBets+ settled paper bets in 7
    /// days and both its last needBets (lastNet) and its whole week (weekNet) are ahead, per $1 bet, each price + 2c with
    /// Kalshi's fee counted.
    struct Strict: Codable, Equatable, Hashable {
        var ok: Bool
        var bets: Int
        var needBets: Int
        var lastNet: Double
        var weekNet: Double
    }
}

/// An hour the bot placed no trade in, and why (from its buy-window log).
struct SkippedHour: Codable, Equatable, Hashable, Identifiable {
    var closeTime: Date
    var why: String? = nil
    /// Dec 16 (the owner: "the bets we skip let's paper trade instead"): the bet a warning-sign skip would have made, settled
    /// on paper from Kalshi's result (profit before fees; nil result while the hour is open).
    struct Paper: Codable, Equatable, Hashable { var side: String; var ticker: String; var priceCents: Double; var stakeCents: Double; var result: String?; var profitCents: Double? }
    var paper: Paper? = nil
    var id: Date { closeTime }
}

/// Dec 11 (the owner: "Add an alert if the bot goes quiet for more than 10 minutes"): the server's watch on the bot.
struct BotStatus: Codable, Equatable {
    var lastOkAt: Date?
    var quietMinutes: Int?
    var backupRunning: Bool?
    var lastFail: String?

    /// Minutes quiet as the server saw them when it made the feed. Dec 12 8:45 AM PT: the phone couldn't refresh after
    /// 8:42, and counting on from the bot's last answer in that old feed read "hasn't answered for 22 min" while the bot
    /// answered ~30 times a minute (and placed the 8:45 bet). A stale feed says nothing about the bot: see Store.offlineNote.
    func quiet(generatedAt: Date) -> Int {
        if let ok = lastOkAt { return max(0, Int(generatedAt.timeIntervalSince(ok) / 60)) }
        return quietMinutes ?? 0
    }

    /// Kalshi closes its crypto markets for a weekly break (its app: they resume at 2 AM PT); it stops listing them on Thursday nights (Dec 3, 10 and 17, about 11:58 PM to 2:01 AM PT) and
    /// refuses the bot's calls meanwhile; nothing can be bet until it's back.
    static let kalshiPaused = "Kalshi's crypto markets are closed for their weekly break (Thursday nights, midnight to 2 AM). The bot bets again when they reopen."

    /// The warning shown from 10 quiet minutes, or nil.
    static func warning(quiet: Int, backupRunning: Bool) -> String? {
        guard quiet >= 10 else { return nil }
        let t = quiet >= 120 ? "\(quiet / 60) h \(quiet % 60) min" : "\(quiet) min"
        return "The bot hasn't answered for \(t). " + (backupRunning ? "The backup is trying to reach it." : "Bets may be missed.")
    }
}

/// Dec 9 4:30 PM PT (the owner: "start from today & every 24 hours this gets updated"): real bets only, no replay.
struct KindRates: Codable, Equatable {
    var since: Date
    var through: Date
    var rows: [KindRate]
}

struct KindRate: Codable, Equatable {
    var kind: String
    var wins: Int
    var bets: Int
    var profitCents: Double
    var costCents: Double
    var winPct: Double? { bets > 0 ? Double(wins) / Double(bets) * 100 : nil }
}

/// One hour's type at the :30 forecast and at the :45 buy (widths; the app names the types).
struct HourChange: Codable, Equatable, Hashable, Identifiable {
    var closeTime: Date
    var forecastWidthPct: Double?
    var betWidthPct: Double?
    var near: Bool?
    /// The bot logged a buy for this hour (one with no trade did not go through).
    var decided: Bool? = nil
    /// The bet size's reason in plain words, from the bot's own log.
    var why: String? = nil
    /// What the bot spent on the buy (contracts x price, from its log), so a bet still settling shows its size.
    var betCents: Double? = nil
    /// Why no trade happened this hour, in plain words, from the bot's buy-window log (Dec 11 PM).
    var skip: String? = nil
    var id: Date { closeTime }
}

struct InPlay: Codable, Equatable, Hashable {
    var ticker: String
    var side: String
    var strike: Double?
    var contracts: Double
    var costCents: Double
    var priceCents: Double?
    var closeTime: Date
    /// The owner's one-tap size (cents) when the one-tap set this bet, from the bot's own log; nil when the rules sized it.
    var oneTapCents: Double? = nil
    /// The calm raise size (cents) when the bot raised this bet, and who raised it: "auto" (the math) or "tap" (the owner).
    var raiseCents: Double? = nil
    var raiseBy: String? = nil
    /// The market's price for our side right now (%): its chance of winning, read when the feed was built.
    var winNowPct: Double? = nil
}

struct BetOverride: Codable, Equatable {
    var closeTime: Date
    var cents: Double
}

struct Trade: Codable, Equatable, Hashable, Identifiable {
    var ticker: String
    var side: String
    var contracts: Double
    var boughtAtCents: Double
    var costCents: Double
    var profitCents: Double
    var openedAt: Date
    var closedAt: Date
    var how: String
    /// Ladder width % the bot saw when it bet this hour (money-maker trades logged in Supabase hourly_log), if known.
    var widthPct: Double? = nil
    /// The owner's one-tap size (cents) when the one-tap set this bet, from the bot's own log; nil when the rules sized it.
    var oneTapCents: Double? = nil
    /// The calm raise size (cents) when the bot raised this bet, and who raised it: "auto" (the math) or "tap" (the owner).
    var raiseCents: Double? = nil
    var raiseBy: String? = nil
    /// Bitcoin's move (%) toward the side bought over the 5 minutes before the buy, from the bot's log (Dec 14 on), and the
    /// momentum test's extra cents on this bet (0 when the move was too small; nil when the bot didn't log a move).
    var momentumPct: Double? = nil
    var momentumExtraCents: Double? = nil
    /// Dec 14 sell-early test: what the bot sold at (cents per contract) when it sold before the close, and what holding to
    /// the close would have made or lost instead (from how Kalshi settled the market; nil while unknown).
    var soldAtCents: Double? = nil
    var heldProfitCents: Double? = nil
    /// Dec 16: the bet's warning-sign count from the bot's log (nil before the bot logged it).
    var signs: Int? = nil

    var isOneTap: Bool { oneTapCents != nil }
    var isRaised: Bool { raiseCents != nil }
    /// Dec 15 (the owner, a $25.12 Mild bet tagged "$100 TEST"): a bet the live test capped below the test's $100 was not a test
    /// bet, so the log's "+100 dollar" only counts when the bet really cost about that much (a +$1 extra always counts).
    var isMomentumTest: Bool {
        let extra = momentumExtraCents ?? 0
        return extra > 0 && (extra <= 100 || costCents >= extra * 0.9)
    }
    /// A money-maker bet the bot sold before the close (the sell-early test, Dec 14 on); other money-maker bets are held.
    var isSoldEarly: Bool { how == "sold" && ticker.hasPrefix("KXBTCD") }

    /// Dec 16 (the owner: "build it into the app label as \"15 min\""): a bet on a 15-minute Bitcoin market (the live test).
    var isFifteenMin: Bool { ticker.hasPrefix("KXBTC15M-") }

    var id: String { "\(ticker)|\(openedAt.timeIntervalSince1970)" }
    var won: Bool { profitCents > 0 }

    /// "Above" for a YES / up position, "Below" for NO / down.
    var direction: String { (side == "up" || side == "yes") ? "Above" : "Below" }

    /// The strike in the ticker (e.g. `KXBTCD-26DEC0616-T46999.99` -> 47000), rounded to the nearest dollar.
    var strike: Double? {
        guard let r = ticker.range(of: "-T", options: .backwards) else { return nil }
        guard let v = Double(ticker[r.upperBound...]) else { return nil }
        return v.rounded()
    }
}

struct Rules: Codable, Equatable {
    struct Comeback: Codable, Equatable { var since: Date; var wins: Int; var smallCents: Double }
    struct JumpyTest: Codable, Equatable { var since: Date; var cents: Double; var minWidthPct: Double? }
    struct CalmBand: Codable, Equatable { var minWidthPct: Double; var maxWidthPct: Double; var maxCents: Double }
    struct JumpyBand: Codable, Equatable {
        var minWidthPct: Double; var maxWidthPct: Double; var cents: Double
        /// Dec 10: band hours under `low.maxWidthPct` bet `low.cents` instead.
        var low: Low? = nil
        /// Dec 10 1:45 AM PT: while Choppy's $300 runs (until its first loss), band hours from `wide.minWidthPct` bet `wide.cents`.
        var wide: Wide? = nil
        /// Dec 12: band hours from `high.minWidthPct` bet `high.cents`, test or not.
        var high: Wide? = nil
        struct Low: Codable, Equatable { var maxWidthPct: Double; var cents: Double }
        struct Wide: Codable, Equatable { var minWidthPct: Double; var cents: Double }
    }
    struct NearCalm: Codable, Equatable { var minWidthPct: Double; var maxWidthPct: Double; var cents: Double }
    /// The bot's calm raise (Dec 9 PM PT): calm hours with a width in [minWidthPct, maxWidthPct) bet the Kelly share on the
    /// trusted win rate (31-day replay + live bets); `shareAt` is that share of the balance at buy prices 92-95%.
    struct CalmRaise: Codable, Equatable {
        var minWidthPct: Double
        var maxWidthPct: Double
        var wins: Int
        var bets: Int
        var liveWins: Int
        var liveBets: Int
        var trustedPct: Double
        var shareAt: [String: Double]
        /// The share of the balance at a buy price (the bets usually cost 92-95%; 93% when unknown).
        func share(atPrice p: Int = 93) -> Double { shareAt[String(min(max(p, 92), 95))] ?? 0 }
    }

    var series: String
    var calmMaxWidthPct: Double
    var fraction: Double
    var maxCents: Double
    var jumpyCents: Double
    /// Wild's base bet when the until-loss raise doesn't apply (an unreadable width bets this; Dec 10: $50).
    var jumpyBaseCents: Double? = nil
    var comeback: Comeback?
    var jumpyTest: JumpyTest?
    var calmBand: CalmBand?
    var safetyStopPct: Double?
    /// Jumpy hours with a width in this band bet `cents` instead of `jumpyCents`.
    var jumpyBand: JumpyBand? = nil
    /// Calm hours bet this fixed amount (cents) while set (the bot's calmFixed rule, still active).
    var calmFixedCents: Double? = nil
    /// Dec 20, 2026: false while the hourly money-maker bets on paper only (nil from an older server: live).
    var moneyMakerLive: Bool? = nil
    /// Jumpy hours just above the calm cutoff bet this fixed amount (the bot's nearCalm rule, Dec 8).
    var nearCalm: NearCalm? = nil
    /// The calm raise, when the bot has one.
    var calmRaise: CalmRaise? = nil
    /// Dec 12: Sweet spot hours bet a fixed amount, and comebackCents after a loss until the comeback's wins.
    var sweetSpot: SweetSpot? = nil
    /// Dec 14 (the owner): this week's live test of the Dec 11 sizes, from the feed while it runs (src/lib/hourly.ts LIVE_TEST).
    var liveTest: LiveTest? = nil
    struct LiveTest: Codable, Equatable { var until: Date; var minCashCents: Double }
    /// Dec 12: no bet costs more than this share of the cash, by hour type (the bot's balanceShare).
    var balanceShare: BalanceShare? = nil
}

struct BalanceShare: Codable, Equatable {
    var sweetSpot: Double
    var sweetSpotComeback: Double
    var still: Double
    var mild: Double
    var choppy: Double
    var wild: Double
    /// Dec 12: until `until`, Sweet spot and Wild hours bet exactly this share (no after-a-loss pause running).
    var boost: Boost? = nil
    struct Boost: Codable, Equatable { var until: Date; var sweetSpot: Double; var wild: Double; /// Dec 13: a flat bet in cents while the cash covers it.
        var cents: Double? = nil
        /// Dec 14 (the owner): Still hours get the flat bet too (this share when the cash is short of it).
        var still: Double? = nil }
}

struct SweetSpot: Codable, Equatable {
    var cents: Double
    var comebackCents: Double
}

struct Hour: Codable, Equatable {
    var eventTicker: String
    var closeTime: Date
    var widthPct: Double?
    /// Dec 16: the bot's warning signs for the line it would buy now (server hourSigns); nil before a line is priced 90-95%.
    var warn: HourWarn? = nil
}

/// Dec 16 (the owner: "show each hour's warning-sign count"): 0 signs full size, 1 at most 10% of the cash (25% until Dec 18), 2+ the bot skips.
struct HourWarn: Codable, Equatable, Hashable {
    var signs: [String]
    var side: String
    var strike: Double
    var priceCents: Double
}

/// One tap of "Cash out", kept on the device.
struct CashOutEntry: Codable, Equatable, Identifiable {
    var id: UUID
    var date: Date
    var amountCents: Double
    var profit24hCents: Double
}

enum FeedDecoding {
    /// Kalshi and Postgres timestamps carry 0-6 fractional digits ("2026-12-06T18:45:42.986054Z"); trim to milliseconds.
    static func parseDate(_ raw: String) -> Date? {
        var s = raw.trimmingCharacters(in: .whitespaces)
        if let dot = s.firstIndex(of: ".") {
            var end = s.index(after: dot)
            while end < s.endIndex, s[end].isNumber { end = s.index(after: end) }
            let digits = String(s[s.index(after: dot)..<end])
            let ms = String((digits + "000").prefix(3))
            s = String(s[..<dot]) + "." + ms + String(s[end...])
        }
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = withFraction.date(from: s) { return d }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: s)
    }

    static func decoder() -> JSONDecoder {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .custom { dec in
            let c = try dec.singleValueContainer()
            let s = try c.decode(String.self)
            guard let date = parseDate(s) else {
                throw DecodingError.dataCorruptedError(in: c, debugDescription: "Bad date \(s)")
            }
            return date
        }
        return d
    }

    static func encoder() -> JSONEncoder {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .iso8601
        return e
    }
}

/// One bad trade or optional block in the feed no longer blanks the whole app: it is skipped (Dec 8 5:09 PM PT,
/// "The data couldn't be read because it isn't in the correct format" during a deploy).
private struct Lossy<T: Decodable>: Decodable {
    let value: T?
    init(from decoder: Decoder) throws { value = try? T(from: decoder) }
}

extension Feed {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        generatedAt = try c.decode(Date.self, forKey: .generatedAt)
        balanceCents = try c.decode(Double.self, forKey: .balanceCents)
        floorCents = (try? c.decode(Double.self, forKey: .floorCents)) ?? 500
        openPositions = (try? c.decode(Int.self, forKey: .openPositions)) ?? 0
        trades = ((try? c.decode([Lossy<Trade>].self, forKey: .trades)) ?? []).compactMap(\.value)
        rules = try c.decode(Rules.self, forKey: .rules)
        hour = try? c.decodeIfPresent(Hour.self, forKey: .hour)
        override = try? c.decodeIfPresent(BetOverride.self, forKey: .override)
        inPlay = try? c.decodeIfPresent(InPlay.self, forKey: .inPlay)
        oneTapReady = try? c.decodeIfPresent(Bool.self, forKey: .oneTapReady)
        problems = try? c.decodeIfPresent([String].self, forKey: .problems)
        hourChanges = (try? c.decodeIfPresent([Lossy<HourChange>].self, forKey: .hourChanges))?.compactMap(\.value)
        liveHour = try? c.decodeIfPresent(Hour.self, forKey: .liveHour)
        kindRates = try? c.decodeIfPresent(KindRates.self, forKey: .kindRates)
        bot = try? c.decodeIfPresent(BotStatus.self, forKey: .bot)
        skipped = (try? c.decodeIfPresent([Lossy<SkippedHour>].self, forKey: .skipped))?.compactMap(\.value)
        paperRules = (try? c.decodeIfPresent([Lossy<PaperRule>].self, forKey: .paperRules))?.compactMap(\.value)
        openBets = (try? c.decodeIfPresent([Lossy<OpenBet>].self, forKey: .openBets))?.compactMap(\.value)
    }
}
