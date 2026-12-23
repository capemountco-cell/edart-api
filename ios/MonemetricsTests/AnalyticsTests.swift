import XCTest
@testable import Monemetrics

final class AnalyticsTests: XCTestCase {
    // Most tests here check the older sizing; the always-on split is tested on its own.
    override func setUp() { super.setUp(); Analytics.maxBetCents = .infinity; Analytics.alwaysLiveTest = nil
        Analytics.shareCap = false }
    override func tearDown() { Analytics.maxBetCents = 500; Analytics.alwaysLiveTest = Rules.LiveTest(until: .distantFuture, minCashCents: 30_000); Analytics.shareCap = true; super.tearDown() }
    private func d(_ s: String) -> Date { FeedDecoding.parseDate(s)! }

    private func trade(_ opened: String, _ profit: Double, ticker: String = "KXBTCD-26DEC0616-T46999.99", price: Double = 92, closed: String? = nil) -> Trade {
        let o = d(opened)
        return Trade(ticker: ticker, side: "down", contracts: 1, boughtAtCents: price, costCents: 100, profitCents: profit,
                     openedAt: o, closedAt: closed.map(d) ?? o.addingTimeInterval(16 * 60), how: profit > 0 ? "settled-won" : "settled-lost")
    }

    private var rules: Rules {
        Rules(series: "KXBTCD", calmMaxWidthPct: 0.55, fraction: 0.25, maxCents: 5000, jumpyCents: 100,
              comeback: .init(since: d("2026-12-06T09:00:00Z"), wins: 3, smallCents: 100),
              jumpyTest: .init(since: d("2026-12-06T19:55:00Z"), cents: 1000, minWidthPct: 0.9),
              calmBand: .init(minWidthPct: 0.4, maxWidthPct: 0.55, maxCents: 10000), safetyStopPct: 0.4)
    }

    // MARK: Decoding

    func testParsesMicrosecondAndPlainTimestamps() {
        let a = FeedDecoding.parseDate("2026-12-06T18:45:42.986054Z")!
        XCTAssertEqual(a.timeIntervalSince1970, d("2026-12-06T18:45:42Z").timeIntervalSince1970 + 0.986, accuracy: 0.001)
        XCTAssertNotNil(FeedDecoding.parseDate("2026-12-06T18:45:42Z"))
        XCTAssertNotNil(FeedDecoding.parseDate("2026-12-06T18:45:42.1Z"))
        XCTAssertNil(FeedDecoding.parseDate("not a date"))
    }

    func testDecodesFeedJSON() throws {
        let json = """
        {"generatedAt":"2026-12-06T21:47:53.189Z","balanceCents":6000,"floorCents":500,"openPositions":0,
         "trades":[{"ticker":"KXBTCD-26DEC0616-T46999.99","side":"down","contracts":10.98,"boughtAtCents":91,"costCents":1005.48,
         "profitCents":92.52,"openedAt":"2026-12-06T20:45:04.603907Z","closedAt":"2026-12-06T21:02:10.1Z","how":"settled-won"}],
         "rules":{"series":"KXBTCD","calmMaxWidthPct":0.55,"fraction":0.25,"maxCents":5000,"jumpyCents":100,
         "comeback":{"since":"2026-12-06T09:00:00Z","wins":3,"smallCents":100},
         "jumpyTest":{"since":"2026-12-06T19:55:00Z","cents":1000,"minWidthPct":0.9},
         "calmBand":{"minWidthPct":0.4,"maxWidthPct":0.55,"maxCents":10000},"safetyStopPct":0.4},
         "hour":{"eventTicker":"KXBTCD-26DEC0617","closeTime":"2026-12-06T22:00:00Z","widthPct":0.95},"problems":[]}
        """
        let f = try FeedDecoding.decoder().decode(Feed.self, from: Data(json.utf8))
        XCTAssertEqual(f.trades.count, 1)
        XCTAssertEqual(f.trades[0].strike, 47000)
        XCTAssertEqual(f.trades[0].direction, "Below")
        XCTAssertEqual(f.hour?.widthPct, 0.95)
        XCTAssertEqual(f.rules.calmBand?.maxCents, 10000)
        // Round-trips through the on-device cache.
        let again = try FeedDecoding.decoder().decode(Feed.self, from: FeedDecoding.encoder().encode(f))
        XCTAssertEqual(again.trades[0].profitCents, 92.52)
        XCTAssertEqual(again.rules, f.rules)
    }

    func testOpenBetsDecodeAndNameTheirRule() throws {
        // Dec 22, 2026 2 AM PT: Hour fav's HYPE Up bet at 86%, 9 min before the 2:00 AM round closed (10:00Z).
        let json = """
        {"generatedAt":"2026-12-22T09:58:00Z","balanceCents":0,"floorCents":500,"openPositions":1,"trades":[],
         "rules":{"series":"KXBTCD","calmMaxWidthPct":0.55,"fraction":0.25,"maxCents":5000,"jumpyCents":100},
         "openBets":[{"ticker":"KXHYPE15M-26DEC220500-00","side":"yes","contracts":17.44,"costCents":1500,"priceCents":86,
                      "openedAt":"2026-12-22T09:50:37Z","closeTime":"2026-12-22T10:00:00Z","winNowPct":91},
                     {"ticker":"bad"}]}
        """
        let f = try FeedDecoding.decoder().decode(Feed.self, from: Data(json.utf8))
        XCTAssertEqual(f.openBets?.count, 1)
        let b = try XCTUnwrap(f.openBets?.first)
        XCTAssertEqual(b.winNowPct, 91)
        XCTAssertEqual(Analytics.fifteenName(b.asTrade(now: d("2026-12-22T09:58:00Z"))), "Hour fav")
    }

    func testDecodesFeedWithoutOptionalRules() throws {
        let json = """
        {"generatedAt":"2026-12-06T21:47:53Z","balanceCents":0,"floorCents":500,"openPositions":0,"trades":[],
         "rules":{"series":"KXBTCD","calmMaxWidthPct":0.55,"fraction":0.25,"maxCents":5000,"jumpyCents":100,
         "comeback":null,"jumpyTest":null,"calmBand":null,"safetyStopPct":null},"hour":null}
        """
        let f = try FeedDecoding.decoder().decode(Feed.self, from: Data(json.utf8))
        XCTAssertNil(f.rules.comeback)
        XCTAssertNil(f.hour)
    }

    func testDecodesHourChangesAndNamesTypes() throws {
        let json = """
        {"generatedAt":"2026-12-09T21:00:00Z","balanceCents":50062,"floorCents":500,"openPositions":0,"trades":[],
         "rules":{"series":"KXBTCD","calmMaxWidthPct":0.55,"fraction":0.25,"maxCents":5000,"jumpyCents":5000},
         "hourChanges":[{"closeTime":"2026-12-09T21:00:00Z","forecastWidthPct":2.01,"betWidthPct":1.26,"near":false},
                        {"closeTime":"2026-12-09T20:00:00Z","forecastWidthPct":null,"betWidthPct":1.74,"near":false}],
         "hour":{"eventTicker":"KXBTCD-26DEC0917","closeTime":"2026-12-10T01:00:00Z","widthPct":0.79},
         "liveHour":{"eventTicker":"KXBTCD-26DEC0916","closeTime":"2026-12-10T00:00:00Z","widthPct":0.45},
         "problems":[]}
        """
        let f = try FeedDecoding.decoder().decode(Feed.self, from: Data(json.utf8))
        XCTAssertEqual(f.hourChanges?.count, 2)
        XCTAssertEqual(f.hourChanges?.first?.forecastWidthPct, 2.01)
        XCTAssertNil(f.hourChanges?.last?.forecastWidthPct)
        XCTAssertEqual(Analytics.HourKind.calmBest.name, "Sweet spot")
        XCTAssertEqual(Analytics.HourKind.none.name, "Wild")
        let old = try FeedDecoding.decoder().decode(Feed.self, from: Data(json.replacingOccurrences(of: "\"hourChanges\"", with: "\"x\"").utf8))
        XCTAssertNil(old.hourChanges)
        // After the :45 buy, `hour` is the next bet's hour; the in-play hour's narrowing reading comes as liveHour.
        XCTAssertEqual(f.hour?.widthPct, 0.79)
        XCTAssertEqual(f.liveHour?.widthPct, 0.45)
    }

    /// Dec 16 (the owner: "all should say the same thing"): outside Still, every screen shows both live-test sizes until :45.
    func testForecastShowsBothSizesUntilTheBuy() throws {
        Analytics.alwaysLiveTest = Rules.LiveTest(until: .distantFuture, minCashCents: 30_000)
        func snap(_ w: Double) throws -> BetSnapshot {
            let json = """
            {"generatedAt":"2026-12-16T18:30:00Z","balanceCents":20000,"floorCents":500,"openPositions":0,"trades":[],
             "rules":{"series":"KXBTCD","calmMaxWidthPct":0.4,"fraction":0.25,"maxCents":5000,"jumpyCents":5000},
             "hour":{"eventTicker":"KXBTCD-26DEC1611","closeTime":"2026-12-16T19:00:00Z","widthPct":\(w)},"problems":[]}
            """
            return BetSnapshot.make(feed: try FeedDecoding.decoder().decode(Feed.self, from: Data(json.utf8)), now: d("2026-12-16T18:30:00Z"))
        }
        // $200 of cash: the $100 size is capped at 20% of the cash ($40) since Dec 18 11:55 AM PT.
        XCTAssertEqual(try snap(0.75).betText, "$25–$40")
        XCTAssertEqual(try snap(0.80).betText, "$25–$40")
        XCTAssertEqual(try snap(0.30).betText, "$40")
    }

    /// Dec 16 (the owner: "show each hour's warning-sign count"): the signs settle the size on every screen.
    func testPaperSummaryJudgesTheSkips() {
        let won = SkippedHour.Paper(side: "below", ticker: "A", priceCents: 93, stakeCents: 2500, result: "won", profitCents: 188)
        let lost = SkippedHour.Paper(side: "above", ticker: "B", priceCents: 92, stakeCents: 2500, result: "lost", profitCents: -2500)
        let open = SkippedHour.Paper(side: "above", ticker: "C", priceCents: 92, stakeCents: 2500, result: nil, profitCents: nil)
        let p = PaperSummary([SkippedHour(closeTime: Date(), paper: won), SkippedHour(closeTime: Date(), paper: lost), SkippedHour(closeTime: Date(), paper: open), SkippedHour(closeTime: Date())])!
        XCTAssertEqual(p.settled, 2); XCTAssertEqual(p.won, 1); XCTAssertEqual(p.lost, 1); XCTAssertEqual(p.open, 1)
        XCTAssertEqual(p.verdict, "Skipping saved $23.12 so far.")
        XCTAssertNil(PaperSummary([SkippedHour(closeTime: Date())]))
    }

    func testLossClocksStartFromTheRecordAndCountNewBets() {
        var c = Analytics.lossClocks([], series: "KXBTCD")
        XCTAssertEqual(c[0].sinceLoss, 37)
        XCTAssertEqual(Int(c[0].gap.rounded()), 66)
        XCTAssertEqual(c[1].sinceLoss, 1)
        var win = trade("2026-12-16T21:45:00Z", 200, ticker: "KXBTCD-26DEC1614-T43000"); win.signs = 0
        var loss = trade("2026-12-16T22:45:00Z", -2500, ticker: "KXBTCD-26DEC1615-T43000"); loss.signs = 1
        var old = trade("2026-12-16T18:45:00Z", -10000, ticker: "KXBTCD-26DEC1611-T43000"); old.signs = 1 // already in the record
        c = Analytics.lossClocks([win, loss, old], series: "KXBTCD")
        XCTAssertEqual(c[0].sinceLoss, 38)
        XCTAssertEqual(c[0].bets, 133)
        XCTAssertEqual(c[1].sinceLoss, 0)
        XCTAssertEqual(c[1].losses, 14)
    }

    func testLowerTapCutsTheBetToAQuarter() {
        var s = BetSnapshot(betCents: 2760, kind: "Choppy", canRaise: false, widthPct: 0.89, deadline: Date(), betTime: Date(), streak: 0)
        XCTAssertEqual(s.lowerButtonText, "Lower to $6.90")
        s.overrideCents = BetSnapshot.lowerMarker
        XCTAssertTrue(s.lowerTapped)
        XCTAssertFalse(s.raiseTapped)
        XCTAssertEqual(s.betText, "$6.90")
        XCTAssertEqual(BetSnapshot.lowered(300), 100)
        XCTAssertEqual(BetSnapshot.lowered(50), 50)
        s.signs = ["weak hour", "line close for the width"]
        XCTAssertNil(s.lowerButtonText)
        XCTAssertEqual(RiskCard.level(0), "Low risk · no warning signs")
        XCTAssertEqual(s.riskShort, "2 signs · skip")
        XCTAssertEqual(s.riskMark, "⚠︎2")
        s.signs = []
        XCTAssertEqual(s.riskShort, "No warning signs")
        XCTAssertEqual(s.riskMark, "✓")
        XCTAssertEqual(RiskCard.record.reduce(0) { $0 + $1.bets }, 336)
    }

    func testWarningSignsSetTheForecast() throws {
        Analytics.alwaysLiveTest = Rules.LiveTest(until: .distantFuture, minCashCents: 30_000)
        func snap(_ warn: String) throws -> BetSnapshot {
            let json = """
            {"generatedAt":"2026-12-16T18:30:00Z","balanceCents":20000,"floorCents":500,"openPositions":0,"trades":[],
             "rules":{"series":"KXBTCD","calmMaxWidthPct":0.4,"fraction":0.25,"maxCents":5000,"jumpyCents":5000},
             "hour":{"eventTicker":"KXBTCD-26DEC1611","closeTime":"2026-12-16T19:00:00Z","widthPct":0.9\(warn)},"problems":[]}
            """
            return BetSnapshot.make(feed: try FeedDecoding.decoder().decode(Feed.self, from: Data(json.utf8)), now: d("2026-12-16T18:30:00Z"))
        }
        XCTAssertNil(try snap("").signs)
        let two = try snap(#","warn":{"signs":["weak hour","Bitcoin jumped toward the line"],"side":"below","strike":43200,"priceCents":93}"#)
        XCTAssertEqual(two.betText, "Skip")
        XCTAssertEqual(two.signsText, "Skip · 2 warning signs: weak hour, Bitcoin jumped toward the line · no bet this hour")
        let one = try snap(#","warn":{"signs":["weak hour"],"side":"below","strike":43200,"priceCents":93}"#)
        XCTAssertEqual(one.betText, "Skip")
        XCTAssertEqual(one.signsText, "Skip · 1 warning sign: weak hour · no bet this hour")
        XCTAssertEqual(try snap(#","warn":{"signs":[],"side":"below","strike":43200,"priceCents":93}"#).signsText, "Clean · no warning signs · up to 20% of the cash")
    }

    func testBetGradesSplitMoneyMakerBetsBySigns() {
        var clean = trade("2026-12-18T10:45:00Z", 8); clean.signs = 0
        var caution = trade("2026-12-18T11:45:00Z", -90); caution.signs = 1
        var skipLogged = trade("2026-12-18T12:45:00Z", 5); skipLogged.signs = 2
        var h70 = trade("2026-12-18T13:30:00Z", 30, price: 70); h70.signs = 0
        let unlogged = trade("2026-12-18T14:45:00Z", 7)
        XCTAssertFalse(Analytics.isMoneyMaker(h70, series: "KXBTCD"))
        let g = Analytics.grades([clean, caution, skipLogged, h70, unlogged], series: "KXBTCD", since: d("2026-12-18T08:00:00Z"))
        XCTAssertEqual(g.map(\.grade), [.clean, .caution, .skip])
        XCTAssertEqual(g.map(\.bets), [1, 1, 1])
        XCTAssertEqual(g.map(\.wins), [1, 0, 1])
        XCTAssertEqual(g[1].profitCents, -90)
        XCTAssertEqual(Analytics.Grade.caution.sizeText, "no bet since Dec 18 (was at most 10%)")
    }

    func testMoneyMakersSplitLiveRules() {
        let mm = trade("2026-12-18T14:45:00Z", 7, ticker: "KXBTCD-26DEC1810-T44399.99", price: 92)
        let h70 = trade("2026-12-18T14:30:00Z", 8, ticker: "KXBTCD-26DEC1810-T43999.99", price: 73)
        let b1 = trade("2026-12-18T14:35:00Z", 9, ticker: "KXBTC15M-26DEC180945-45", price: 73)
        let b2 = trade("2026-12-18T14:52:00Z", -25, ticker: "KXBTC15M-26DEC181000-00", price: 78)
        let oldLoose = trade("2026-12-17T22:20:00Z", 5, ticker: "KXBTC15M-26DEC171730-30", price: 70)
        let r = Analytics.liveRules([mm, h70, b1, b2, oldLoose], series: "KXBTCD", since: d("2026-12-18T08:00:00Z"))
        XCTAssertEqual(r.map(\.rule), [.moneyMaker, .hourly70, .band55, .late60, .fav80])
        XCTAssertEqual(r.map(\.bets), [1, 1, 2, 0, 0])
        XCTAssertEqual(r[2].allRounds, 2)
        XCTAssertEqual(r[2].allWins, 1)
        XCTAssertEqual(r[2].profitCents, -16)
        XCTAssertEqual(r[2].breakEvenPct!, (73 + 7 * 0.73 * 0.27 + 78 + 7 * 0.78 * 0.22) / 2, accuracy: 0.001)
    }

    func testFifteenMinuteRulesSplitLikeTheBot() {
        // KXBTC15M-26DEC181515-15 closes 20:15Z (3:15 PM New York).
        XCTAssertEqual(Analytics.closeOfTicker("KXBTC15M-26DEC181515-15"), d("2026-12-18T20:15:00Z"))
        let band = trade("2026-12-18T20:07:00Z", 30, ticker: "KXBTC15M-26DEC181515-15", price: 70)
        let late = trade("2026-12-18T20:13:00Z", -25, ticker: "KXBTC15M-26DEC181515-15", price: 62)
        let fav = trade("2026-12-18T20:06:00Z", 4, ticker: "KXBTC15M-26DEC181515-15", price: 83)
        let early = trade("2026-12-18T20:03:00Z", 20, ticker: "KXBTC15M-26DEC181515-15", price: 55)
        let eth = trade("2026-12-18T20:09:00Z", 10, ticker: "KXETH15M-26DEC181515-15", price: 67)
        XCTAssertEqual([band, late, fav, early, eth].map { Analytics.fifteenRule($0) }, ["band55", "late60", "fav80", "early50", "eth_mid65"])
        XCTAssertEqual(Analytics.fifteenName(eth), "ETH Mid65")
        // Dec 20, 2026: Bitcoin 72-79% at about 9 min left is Fav72 (it read Band55). KXBTC15M-26DEC200445-45 closes 09:45Z.
        let fav72 = trade("2026-12-20T09:36:00Z", 5, ticker: "KXBTC15M-26DEC200445-45", price: 75)
        XCTAssertEqual(Analytics.fifteenRule(fav72), "fav72")
        XCTAssertEqual(Analytics.fifteenName(fav72), "Fav72")
        // Dec 21, 2026: Hour fav's 4:15 PM PT round (closes 00:15Z) read as ETH Fav55; a 66% fill is Hour fav's too.
        let hf = trade("2026-12-22T00:05:24Z", 299, ticker: "KXETH15M-26DEC211915-15", price: 76)
        let hfCheap = trade("2026-12-22T00:05:24Z", 300, ticker: "KXXRP15M-26DEC211915-15", price: 66)
        XCTAssertEqual([hf, hfCheap].map { Analytics.fifteenRule($0) }, ["hourfav", "hourfav"])
        XCTAssertEqual(Analytics.fifteenName(hf), "Hour fav")
        // BTC 73-80 (from Dec 21, 2026 9:50 PM PT): the 11:15 PM PT round (closes 07:15Z), 7 min left at 77%.
        let b73 = trade("2026-12-22T07:08:00Z", 23, ticker: "KXBTC15M-26DEC220215-15", price: 77)
        XCTAssertEqual(Analytics.fifteenRule(b73), "btc7380")
        XCTAssertEqual(Analytics.fifteenName(b73), "BTC 73-80")
        // Outside its hours it is not Hour fav (3:45 PM PT round, closes 23:45Z).
        XCTAssertNotEqual(Analytics.fifteenRule(trade("2026-12-21T23:38:00Z", 10, ticker: "KXETH15M-26DEC211845-45", price: 76)), "hourfav")
        let promoted = [PaperRule(id: "early50", name: "Early50 15-min", what: "50–60%, 10–14 min left, Bitcoin moving its way", startCents: 300,
                                  startedAt: d("2026-12-18T19:30:00Z"), balanceCents: 330, wins: 3, losses: 1, bust: false, open: nil, bets: [],
                                  liveSince: d("2026-12-18T19:55:00Z")),
                        PaperRule(id: "eth_mid65", name: "ETH Mid65", what: "ETH 65–70%", startCents: 300, startedAt: d("2026-12-18T21:00:00Z"),
                                  balanceCents: 300, wins: 0, losses: 0, bust: false, open: nil, bets: [])]
        let r = Analytics.liveRules([band, late, fav, early, eth], series: "KXBTCD", since: d("2026-12-18T08:00:00Z"), promoted: promoted)
        XCTAssertEqual(r.map(\.rule.id), ["moneyMaker", "hourly70", "band55", "late60", "fav80", "early50"])
        XCTAssertEqual(r.map(\.bets), [0, 0, 1, 1, 1, 1])
        XCTAssertEqual(r[3].profitCents, -25)
        XCTAssertEqual(r[5].rule.name, "Early50")
        XCTAssertTrue(r[5].rule.promoted)
        XCTAssertEqual(r[5].allRounds, 1)
        // Dec 21, 2026: HYPE Late50's card counted the old $5 rule's 1:30 AM PT loss; it counts from the $0.25 test (8:35 AM PT).
        let oldLoss = trade("2026-12-21T09:26:32Z", -479, ticker: "KXHYPE15M-26DEC210430-30", price: 49)
        let testWin = trade("2026-12-22T01:25:21Z", 19, ticker: "KXHYPE15M-26DEC212030-30", price: 55)
        XCTAssertEqual([oldLoss, testWin].map { Analytics.fifteenRule($0) }, ["hype_late50", "hype_late50"])
        let l50 = PaperRule(id: "hype_late50", name: "HYPE Late50", what: "HYPE 50–55%", startCents: 300, startedAt: d("2026-12-19T00:00:00Z"),
                            balanceCents: 1786, wins: 0, losses: 0, bust: false, open: nil, bets: [], liveSince: d("2026-12-20T00:00:00Z"))
        let card = Analytics.liveRules([oldLoss, testWin], series: "KXBTCD", since: d("2026-12-21T08:00:00Z"), promoted: [l50]).first { $0.rule.id == "hype_late50" }
        XCTAssertEqual(card?.bets, 1)
        XCTAssertEqual(card?.profitCents, 19)
    }

    func testDecodesOneTapOnTradesAndInPlay() throws {
        let json = """
        {"generatedAt":"2026-12-09T15:50:00Z","balanceCents":60000,"floorCents":500,"openPositions":1,
         "trades":[{"ticker":"KXBTCD-26DEC0908-T49099.99","side":"yes","contracts":215.05,"boughtAtCents":93,"costCents":20098,
         "profitCents":1407,"openedAt":"2026-12-09T12:45:14Z","closedAt":"2026-12-09T13:00:05Z","how":"settled-won","widthPct":1.13,"oneTapCents":20000},
         {"ticker":"KXBTCD-26DEC0909-T49399.99","side":"yes","contracts":1.08,"boughtAtCents":92,"costCents":100,
         "profitCents":8,"openedAt":"2026-12-09T13:45:15Z","closedAt":"2026-12-09T14:00:05Z","how":"settled-won","widthPct":1.05,"oneTapCents":null}],
         "rules":{"series":"KXBTCD","calmMaxWidthPct":0.55,"fraction":0.25,"maxCents":5000,"jumpyCents":5000},
         "inPlay":{"ticker":"KXBTCD-26DEC0911-T50999.99","side":"below","strike":51000,"contracts":134.4,"costCents":12552,
         "priceCents":93,"closeTime":"2026-12-09T16:00:00Z","oneTapCents":12500},"problems":[]}
        """
        let f = try FeedDecoding.decoder().decode(Feed.self, from: Data(json.utf8))
        XCTAssertTrue(f.trades[0].isOneTap)
        XCTAssertEqual(f.trades[0].oneTapCents, 20000)
        XCTAssertFalse(f.trades[1].isOneTap)
        XCTAssertEqual(f.inPlay?.oneTapCents, 12500)
        var snap = BetSnapshot.make(feed: f, now: d("2026-12-09T15:50:00Z"))
        XCTAssertTrue(snap.isOneTap)
        XCTAssertTrue(BetPhase(snap, stale: false).detail(snap).hasPrefix("Raised by tap"))
        snap.placed?.oneTapCents = nil
        XCTAssertFalse(snap.isOneTap)
    }

    // MARK: Totals and buckets

    func testTodayStartsAtLasVegasMidnight() {
        let now = d("2026-12-06T21:30:00Z") // 1:30 PM PT
        let ts = [
            trade("2026-12-06T07:40:00Z", 500, closed: "2026-12-06T07:59:00Z"), // 11:59 PM PT Dec 5: not today
            trade("2026-12-06T07:45:00Z", 120, closed: "2026-12-06T08:01:00Z"), // 12:01 AM PT: today
            trade("2026-12-06T09:45:00Z", -1430),
            trade("2026-12-06T10:00:00Z", 3, ticker: "KXETH15M-26DEC060215-15"),
        ]
        let t = Analytics.today(ts, series: "KXBTCD", now: now)
        XCTAssertEqual(t.moneyMakerCents, 120 - 1430)
        XCTAssertEqual(t.moneyMakerBets, 2)
        XCTAssertEqual(t.moneyMakerWins, 1)
        XCTAssertEqual(t.researchCents, 3)
        XCTAssertEqual(t.totalCents, 120 - 1430 + 3)
    }

    func testHourlyBucketsCoverLast24HoursOldestFirst() {
        let now = d("2026-12-06T21:30:00Z")
        let ts = [trade("2026-12-06T20:45:00Z", 93, closed: "2026-12-06T21:02:00Z"),
                  trade("2026-12-06T19:45:00Z", 9, closed: "2026-12-06T20:01:00Z"),
                  trade("2026-12-05T19:45:00Z", 50, closed: "2026-12-05T20:01:00Z")] // 25 h ago: outside
        let b = Analytics.hourly(ts, now: now)
        XCTAssertEqual(b.count, 24)
        XCTAssertEqual(b.last?.start, d("2026-12-06T21:00:00Z"))
        XCTAssertEqual(b.last?.profitCents, 93)
        XCTAssertEqual(b[22].profitCents, 9)
        XCTAssertEqual(b.reduce(0) { $0 + $1.profitCents }, 102)
    }

    func testDailyAndPerDayAverage() {
        let now = d("2026-12-06T21:30:00Z")
        let ts = [trade("2026-12-05T18:45:00Z", 1000), trade("2026-12-04T18:45:00Z", -400), trade("2026-12-06T18:45:00Z", 77)]
        let days = Analytics.daily(ts, now: now)
        XCTAssertEqual(days.count, 7)
        XCTAssertEqual(days.last?.profitCents, 77)
        XCTAssertEqual(days[5].profitCents, 1000)
        XCTAssertEqual(Analytics.perDay(ts, now: now), 300) // (1000 - 400) / 2 full days with trades
        XCTAssertEqual(Analytics.perHour(ts, now: now), 77.0 / 24, accuracy: 0.001) // the Dec 5 trade closed over 24 h ago
    }

    func testStreakAndAccuracy() {
        let now = d("2026-12-06T21:30:00Z")
        let ts = [trade("2026-12-06T09:45:00Z", -1430, price: 88), trade("2026-12-06T10:45:00Z", 9, price: 91),
                  trade("2026-12-06T11:45:00Z", 9, price: 91), trade("2026-12-06T12:45:00Z", 4, ticker: "KXETH15M-X", price: 70)]
        XCTAssertEqual(Analytics.streak(ts, series: "KXBTCD"), 2)
        let a = Analytics.accuracy(ts, series: "KXBTCD", lastHours: 24, now: now)
        XCTAssertEqual(a.bets, 3)
        XCTAssertEqual(a.wins, 2)
        XCTAssertEqual(a.averagePricePct, 90, accuracy: 0.001)
    }

    // MARK: Cash out

    func testCashOutIsLast24hProfitAboveFloor() {
        var c = Analytics.cashOut(balanceCents: 6000, floorCents: 500, profit24hCents: 1234.7)
        XCTAssertEqual(c.availableCents, 1234)
        XCTAssertEqual(c.limit, .profit)
        c = Analytics.cashOut(balanceCents: 900, floorCents: 500, profit24hCents: 1234)
        XCTAssertEqual(c.availableCents, 400)
        XCTAssertEqual(c.limit, .floor)
        c = Analytics.cashOut(balanceCents: 6000, floorCents: 500, profit24hCents: -144)
        XCTAssertEqual(c.availableCents, 0)
        XCTAssertEqual(c.limit, .nothing)
        c = Analytics.cashOut(balanceCents: 400, floorCents: 500, profit24hCents: 300)
        XCTAssertEqual(c.availableCents, 0)
        c = Analytics.cashOut(balanceCents: 6000, floorCents: 500, profit24hCents: 1000, alreadyCashedCents: 600)
        XCTAssertEqual(c.availableCents, 400)
    }

    // MARK: Next bet (mirrors the bot's sizing)

    func testComebackAfterLossUntilThreeWins() {
        let loss = trade("2026-12-06T09:45:00Z", -1430)
        XCTAssertEqual(Analytics.comebackWins([loss], rules: rules), 0)
        let two = [loss, trade("2026-12-06T10:45:00Z", 9), trade("2026-12-06T11:45:00Z", 9)]
        XCTAssertEqual(Analytics.comebackWins(two, rules: rules), 2)
        XCTAssertNil(Analytics.comebackWins(two + [trade("2026-12-06T12:45:00Z", 9)], rules: rules))
        XCTAssertNil(Analytics.comebackWins([trade("2026-12-06T08:45:00Z", -1430)], rules: rules)) // before `since`
        let nb = Analytics.nextBet(two, rules: rules, balanceCents: 6000, widthPct: 0.95)
        XCTAssertEqual(nb.mood, .comeback)
        XCTAssertEqual(nb.cents, 100)
        // Dec 10: a calm hour keeps its calm bet during the comeback.
        XCTAssertEqual(Analytics.nextBet(two, rules: rules, balanceCents: 6000, widthPct: 0.45).mood, .calm)
    }

    func testChoppyLowWidthBetsSmall() {
        var r = rules
        r.jumpyCents = 5000
        r.jumpyBand = .init(minWidthPct: 0.7, maxWidthPct: 1.2, cents: 5000, low: .init(maxWidthPct: 0.8, cents: 100))
        r.nearCalm = .init(minWidthPct: 0.55, maxWidthPct: 0.7, cents: 2500)
        r.jumpyTest = nil
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 60000, widthPct: 0.75).cents, 100)
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 60000, widthPct: 0.85).cents, 5000)
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 60000, widthPct: 1.5).cents, 5000)
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 60000, widthPct: 0.6).cents, 2500)
    }

    func testBuyClosesAtTheNextTopOfTheHour() {
        let opened = d("2026-12-10T14:45:46Z")
        XCTAssertEqual(NowView.closeOf(opened), d("2026-12-10T15:00:00Z"))
    }

    func testNextBetCardLines() {
        var r = rules
        r.jumpyCents = 15000
        r.jumpyBand = .init(minWidthPct: 0.7, maxWidthPct: 1.2, cents: 30000, low: .init(maxWidthPct: 0.8, cents: 100), wide: .init(minWidthPct: 1.0, cents: 25000))
        XCTAssertEqual(WhenStrip.betLine(kinds: [.other, .band], rules: r, balanceCents: nil),
                       "If Wild, the bot bets $150. If Choppy, $1 to $300, set by how wide the hour is.")
        XCTAssertEqual(WhenStrip.betLine(kinds: [.other, .none], rules: r, balanceCents: nil), "If Wild, the bot bets $150. If it skips, no bet.")
        // Dec 16: with the cash known, the strong/weak sizes (no $1).
        XCTAssertEqual(WhenStrip.betLine(kinds: [.band, .calm, .none], rules: r, balanceCents: 12_000),
                       "If Choppy, the bot bets $25 or $100, set by how wide the hour is and its price. If Still, $100. If it skips, no bet.")
        XCTAssertEqual(WhenStrip.betLine(kinds: [.other], rules: r, balanceCents: 40_000),
                       "If Wild, the bot bets $150 or $300, set by how wide the hour is and its price.")
        let now = d("2026-12-10T15:26:00Z")
        XCTAssertEqual(WhenStrip.countdown(to: d("2026-12-10T16:00:00Z"), now: now), "in 34 min")
        XCTAssertEqual(WhenStrip.countdown(to: d("2026-12-10T16:31:00Z"), now: now), "in 1 h 5 min")
        XCTAssertEqual(WhenStrip.countdown(to: now, now: now), "now")
        var byHour = Array(repeating: [0, 0, 0, 0, 0], count: 24)
        byHour[8] = [0, 3, 4, 0, 0]
        let mix = WhenStrip.mix(rows: WhenStrip.rows(byHour: byHour, days: 7), hour: 8)
        XCTAssertEqual(mix.map(\.label), ["Wild", "Choppy"])
        XCTAssertEqual(mix.map(\.count), [4, 3])
    }

    func testChoppyRangeNearAStep() {
        var r = rules
        r.jumpyBand = .init(minWidthPct: 0.7, maxWidthPct: 1.2, cents: 30000, low: .init(maxWidthPct: 0.8, cents: 100), wide: .init(minWidthPct: 1.0, cents: 25000))
        XCTAssertEqual(BetSnapshot.bandRange(widthPct: 1.03, cents: 25000, rules: r), "$250–$300")
        XCTAssertEqual(BetSnapshot.bandRange(widthPct: 0.95, cents: 30000, rules: r), "$250–$300")
        XCTAssertEqual(BetSnapshot.bandRange(widthPct: 0.83, cents: 30000, rules: r), "$1–$300")
        XCTAssertNil(BetSnapshot.bandRange(widthPct: 0.9, cents: 30000, rules: r))      // not near a step
        XCTAssertNil(BetSnapshot.bandRange(widthPct: 1.03, cents: 1000, rules: r))      // a $10 cap set the size
        XCTAssertNil(BetSnapshot.bandRange(widthPct: 1.15, cents: 25000, rules: r))     // the band's top edge is Wild, not a Choppy step
    }

    func testHeatmapSquareReadout() {
        let r = WhenStrip.readout(kind: .other, label: "Wild", hour: 6, n: 5, days: 7)
        XCTAssertEqual(r.title, "Wild at 6 AM")
        XCTAssertEqual(r.line, "That hour was Wild on 5 of the last 7 days.")
        XCTAssertEqual(WhenStrip.readout(kind: .band, label: "Choppy", hour: 13, n: 0, days: 7).line, "That hour was never Choppy in the last 7 days.")
        XCTAssertEqual(WhenStrip.readout(kind: .none, label: "No bet", hour: 0, n: 2, days: 7).line, "That hour was a no-bet hour on 2 of the last 7 days.")
    }

    func testWhenHeatmapRows() {
        var byHour = Array(repeating: [0, 0, 0, 0, 0], count: 24)
        byHour[17] = [0, 6, 0, 0, 0]   // Choppy 6 of 7 at 5 PM
        byHour[6] = [0, 0, 7, 0, 0]    // Wild every day at 6 AM
        let rows = WhenStrip.rows(byHour: byHour, days: 7)
        XCTAssertEqual(rows.map(\.kind), [.band, .other, .none])
        XCTAssertEqual(rows[0].peak(days: 7), "Most at 5 PM · 6 of 7")
        XCTAssertEqual(rows[2].counts[0], 7)
        XCTAssertEqual(rows[2].counts[17], 1)
        XCTAssertEqual(rows[2].counts[6], 0)
        let n = WhenStrip.nextLine(rows: rows, hour: 17, days: 7)
        XCTAssertEqual(n?.kind, .band)
        XCTAssertEqual(n?.main, "Expect Choppy")
        XCTAssertEqual(n?.detail, "At 5 PM it was Choppy on 6 of the last 7 days. Other days: No bet 1.")
        XCTAssertEqual(WhenStrip.nextLine(rows: rows, hour: 6, days: 7)?.detail, "At 6 AM it was Wild on 7 of the last 7 days, every day.")
        XCTAssertEqual(WhenStrip.hourName(0), "12 AM")
        XCTAssertEqual(WhenStrip.hourName(12), "12 PM")
    }

    func testFixedJumpyBetsIgnoreTheShare() {
        // Dec 10 2:30 AM PT: the widget showed $125 (25% of ~$500) for a $300 Choppy hour; the bot bets the fixed amount.
        var r = rules
        r.jumpyCents = 5000
        r.jumpyBand = .init(minWidthPct: 0.7, maxWidthPct: 1.2, cents: 30000, low: .init(maxWidthPct: 0.8, cents: 100), wide: .init(minWidthPct: 1.0, cents: 25000))
        r.nearCalm = .init(minWidthPct: 0.55, maxWidthPct: 0.7, cents: 15000)
        r.jumpyTest = nil
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 50000, widthPct: 0.89).cents, 10000) // 20% of the cash
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 50000, widthPct: 1.05).cents, 10000)
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 50000, widthPct: 0.75).cents, 100)
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 50000, widthPct: 0.6).cents, 10000)
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 50000, widthPct: 1.5).cents, 5000)
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 20000, widthPct: 0.89).cents, 4000) // never above 20% of the cash
    }

    func testNextBetUnder25IsHalfTheCash() {
        // Dec 18 9:45 AM: $3.76 of cash; the bot bets the whole balance under $25, capped at 20% of the cash since 11:55 AM ($0.75; 35% $1.31 from 9:50 AM, half $1.88 before).
        let nb = Analytics.nextBet([], rules: rules, balanceCents: 376, widthPct: 0.87)
        XCTAssertEqual(nb.cents, 75)
        XCTAssertTrue(nb.reason.contains("20% of the cash"))
    }

    func testCalmBetsUseShareWithBandCaps() {
        // 25% of $600 = $150: capped at $100 in the 0.4-0.55% band, $50 under 0.4%.
        XCTAssertEqual(Analytics.nextBet([], rules: rules, balanceCents: 60000, widthPct: 0.45).cents, 10000)
        XCTAssertEqual(Analytics.nextBet([], rules: rules, balanceCents: 60000, widthPct: 0.3).cents, 5000)
        // Small account: the 20%-of-the-cash cap (Dec 18 11:55 AM) is the limit.
        let nb = Analytics.nextBet([], rules: rules, balanceCents: 6000, widthPct: 0.45)
        XCTAssertEqual(nb.cents, 1200)
        XCTAssertEqual(nb.mood, .calm)
    }

    func testJumpyBetsTestOnlyAtWideWidthUntilALoss() {
        XCTAssertEqual(Analytics.nextBet([], rules: rules, balanceCents: 6000, widthPct: 0.95).cents, 1000)
        XCTAssertEqual(Analytics.nextBet([], rules: rules, balanceCents: 6000, widthPct: 0.7).cents, 100)
        XCTAssertEqual(Analytics.nextBet([], rules: rules, balanceCents: 6000, widthPct: nil).cents, 100)
        // A loss since the test started ends it (and also starts the comeback, which is $1 too).
        let lost = [trade("2026-12-06T20:45:00Z", -1000)]
        XCTAssertFalse(Analytics.jumpyTestActive(lost, rules: rules))
        XCTAssertEqual(Analytics.nextBet(lost, rules: rules, balanceCents: 6000, widthPct: 0.95).cents, 100)
        // A loss before the test started doesn't count.
        XCTAssertTrue(Analytics.jumpyTestActive([trade("2026-12-06T09:45:00Z", -1430)], rules: rules))
    }

    // MARK: Formatting

    // MARK: Today vs yesterday, running profit, daily win rate

    func testComparisonTodayYesterdaySoFarAndWeekAverage() {
        // Now: Mon Dec 7, 10:10 AM Las Vegas (18:10Z). Las Vegas midnight = 08:00Z.
        let now = d("2026-12-07T18:10:00Z")
        let trades = [
            trade("2026-12-07T09:45:00Z", 10),                    // today, won
            trade("2026-12-07T16:45:00Z", 20, price: 90),         // today, won
            trade("2026-12-06T09:45:00Z", 30),                    // yesterday before 10:10 AM, won
            trade("2026-12-07T00:45:00Z", -5000),                 // yesterday 4:45 PM, lost (after this time of day)
            trade("2026-12-01T12:00:00Z", 700),                   // within the 7 days before today
            trade("2026-11-29T12:00:00Z", 99999),                 // older than 7 days: left out
            trade("2026-12-07T10:00:00Z", 1, ticker: "KXETH15M-26DEC07-B"), // research: profit only
        ]
        let c = Analytics.comparison(trades, series: "KXBTCD", now: now)
        XCTAssertEqual(c.today.profitCents, 31)
        XCTAssertEqual(c.today.bets, 2)
        XCTAssertEqual(c.today.winPct, 100)
        XCTAssertEqual(c.today.averagePricePct, 91)
        XCTAssertEqual(c.yesterdaySoFar.profitCents, 30)
        XCTAssertEqual(c.yesterdaySoFar.bets, 1)
        XCTAssertEqual(c.yesterday.profitCents, -4970)
        XCTAssertEqual(c.yesterday.losses, 1)
        XCTAssertEqual(c.yesterday.winPct, 50)
        XCTAssertEqual(c.weekAverage.profitCents, (30 - 5000 + 700) / 7.0, accuracy: 0.001)
        XCTAssertEqual(c.weekAverage.bets, 3 / 7.0, accuracy: 0.001)
        XCTAssertNil(Analytics.Summary().winPct)
    }

    func testRunningTodayStartsAtZeroAndEndsNow() {
        let now = d("2026-12-07T18:10:00Z")
        let trades = [trade("2026-12-07T16:45:00Z", 20), trade("2026-12-07T09:45:00Z", 10), trade("2026-12-06T20:00:00Z", 500)]
        let r = Analytics.runningToday(trades, now: now)
        XCTAssertEqual(r.map(\.cents), [0, 10, 30, 30])
        XCTAssertEqual(r.first?.date, d("2026-12-07T08:00:00Z"))
        XCTAssertEqual(r.last?.date, now)
    }

    func testRunningYesterdayLinesUpWithTodaysClock() {
        let now = d("2026-12-07T18:10:00Z")
        let r = Analytics.runningYesterday([trade("2026-12-06T09:45:00Z", 30), trade("2026-12-07T00:45:00Z", -5000)], now: now)
        XCTAssertEqual(r.map(\.cents), [0, 30, -4970, -4970])
        XCTAssertEqual(r.first?.date, d("2026-12-07T08:00:00Z"))
        XCTAssertEqual(r[1].date, d("2026-12-07T10:01:00Z"))   // 9:45 + 16 min close, a day later
        XCTAssertEqual(r.last?.date, d("2026-12-08T08:00:00Z"))
    }

    func testRunningWeekAddsUpDays() {
        let now = d("2026-12-07T18:10:00Z")
        let r = Analytics.runningWeek([trade("2026-12-05T20:00:00Z", 1159), trade("2026-12-07T00:45:00Z", -6134), trade("2026-12-07T16:00:00Z", 229)], now: now)
        XCTAssertEqual(r.count, 7)
        XCTAssertEqual(r.map(\.cents), [0, 0, 0, 0, 1159, -4975, -4746] as [Double])
    }

    func testDailyRatesWinPctAndPricePaid() {
        let now = d("2026-12-07T18:10:00Z")
        let rates = Analytics.dailyRates([trade("2026-12-06T20:00:00Z", 50, price: 90), trade("2026-12-06T21:00:00Z", -100, price: 94)], series: "KXBTCD", now: now)
        XCTAssertEqual(rates.count, 7)
        XCTAssertEqual(rates[5].winPct, 50)
        XCTAssertEqual(rates[5].averagePricePct, 92)
        XCTAssertNil(rates[6].winPct)
    }

    func testJumpyBandBetsFiveDollarsInsideTheBand() {
        var r = rules
        r.jumpyTest = nil
        r.jumpyBand = .init(minWidthPct: 0.7, maxWidthPct: 1.2, cents: 500)
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 60000, widthPct: 1.04).cents, 500)
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 60000, widthPct: 0.7).cents, 500)
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 60000, widthPct: 0.69).cents, 100)
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 60000, widthPct: 1.2).cents, 100)
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 60000, widthPct: 2.19).cents, 100)
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 60000, widthPct: nil).cents, 100)
    }

    // MARK: Hour mix

    func testHourKindUsesLiveCutoffs() {
        var r = rules
        r.jumpyBand = .init(minWidthPct: 0.7, maxWidthPct: 1.2, cents: 500)
        XCTAssertEqual(Analytics.hourKind(widthPct: 0.4, rules: r), .calm)
        XCTAssertEqual(Analytics.hourKind(widthPct: 0.55, rules: r), .other)
        XCTAssertEqual(Analytics.hourKind(widthPct: 0.7, rules: r), .band)
        XCTAssertEqual(Analytics.hourKind(widthPct: 1.2, rules: r), .other)
        XCTAssertEqual(Analytics.hourKind(widthPct: nil, rules: r), .other)
        r.jumpyBand = nil
        XCTAssertEqual(Analytics.hourKind(widthPct: 1.0, rules: r), .other)
    }

    func testReplayHourMixAddsUpToADay() {
        XCTAssertEqual(Analytics.hourMix.reduce(0) { $0 + $1.hoursPerDay }, 24, accuracy: 0.05)
        XCTAssertEqual(Analytics.hourMixByHour.count, 24)
        XCTAssertEqual(Analytics.hourMixByHour.flatMap { $0 }.reduce(0, +), 599)
    }

    func testLiveHourMixCountsOneBetPerHour() {
        var r = rules
        r.jumpyBand = .init(minWidthPct: 0.7, maxWidthPct: 1.2, cents: 500)
        let now = d("2026-12-08T00:30:00Z")
        func t(_ opened: String, _ profit: Double, _ w: Double?, ticker: String) -> Trade {
            var x = trade(opened, profit, ticker: ticker); x.widthPct = w; return x
        }
        let trades = [
            t("2026-12-07T23:45:00Z", 35, 1.00, ticker: "KXBTCD-26DEC0719-T47899.99"),
            t("2026-12-07T22:45:00Z", 100, 0.45, ticker: "KXBTCD-26DEC0718-T48099.99"),
            t("2026-12-07T22:45:10Z", -100, 0.45, ticker: "KXBTCD-26DEC0718-T48099.99"), // retry, same hour
            t("2026-12-07T21:45:00Z", -100, 1.40, ticker: "KXBTCD-26DEC0717-T47249.99"),
            t("2026-12-07T20:45:00Z", 30, nil, ticker: "KXBTCD-26DEC0716-T47899.99"),    // width not logged
            t("2026-11-25T20:45:00Z", 30, 0.30, ticker: "KXBTCD-26NOV2516-T47899.99"),   // too old
        ]
        let m = Analytics.liveHourMix(trades, rules: r, now: now)
        XCTAssertEqual(m.bets, 3)
        XCTAssertEqual(m.rows.first { $0.kind == .calm }?.hoursPerDay ?? 0, 1 / 7, accuracy: 0.001)
        XCTAssertEqual(m.rows.first { $0.kind == .band }?.winPct, 100)
        XCTAssertEqual(m.rows.first { $0.kind == .other }?.winPct, 0)
        XCTAssertEqual(m.rows.first { $0.kind == .none }?.hoursPerDay ?? 0, 24 - 3 / 7.0, accuracy: 0.001)
        XCTAssertEqual(m.byHour.flatMap { $0 }.reduce(0, +), 3)
        // Las Vegas hour of the 3:45 PM bet (23:45Z) is 15.
        XCTAssertEqual(m.byHour[15][1], 1)
    }

    func testCalmFixedBetsTheFixedAmount() {
        var r = rules
        r.calmFixedCents = 10000
        // Capped at 20% of the cash ($60 of $300) since Dec 18 11:55 AM.
        XCTAssertEqual(Analytics.nextBet([], rules: r, balanceCents: 30000, widthPct: 0.3).cents, 6000)
        XCTAssertEqual(Analytics.betCents(for: .calm, rules: r), 10000)
        XCTAssertEqual(Analytics.betCents(for: .other, rules: r), 100)
    }

    func testMoneyFormatting() {
        XCTAssertEqual(Format.money(92.52), "+$0.93")
        XCTAssertEqual(Format.money(-1053.54), "−$10.54")
        XCTAssertEqual(Format.money(0), "$0.00")
        XCTAssertEqual(Format.money(1234, signed: false), "$12.34")
        XCTAssertEqual(Format.stake(1000), "$10")
        XCTAssertEqual(Format.stake(1430), "$14")
        XCTAssertEqual(Format.stake(3002), "$30")
        XCTAssertEqual(Format.stake(690), "$6.90")
        XCTAssertEqual(Format.pct2(0.55), "0.55%")
        XCTAssertEqual(Format.pct2(0.9), "0.9%")
    }

    func testTimesAreLasVegas() {
        XCTAssertEqual(Format.time(d("2026-12-06T20:45:00Z")), "12:45 PM")
        XCTAssertEqual(Format.time(d("2026-12-06T09:45:00Z")), "1:45 AM")
    }

    // MARK: New look

    private func widthTrade(_ opened: String, _ profit: Double, width: Double?) -> Trade {
        var t = trade(opened, profit)
        t.widthPct = width
        return t
    }

    func testKindsTodaySplitsByWidthAndSkipsYesterday() {
        var r = rules
        r.jumpyBand = .init(minWidthPct: 0.7, maxWidthPct: 1.2, cents: 500)
        let now = d("2026-12-08T03:30:00Z") // 7:30 PM Dec 7 in Las Vegas
        let ts = [
            widthTrade("2026-12-07T07:30:00Z", 10, width: 0.4),   // closes 11:46 PM Dec 6: yesterday
            widthTrade("2026-12-07T08:45:00Z", 5, width: 1.04),   // band
            widthTrade("2026-12-07T09:45:00Z", 9, width: 1.9),    // other
            widthTrade("2026-12-07T10:45:00Z", -100, width: 0.9), // band, lost
            widthTrade("2026-12-07T11:45:00Z", 30, width: 0.5),   // calm
            widthTrade("2026-12-07T12:45:00Z", 4, width: nil),    // unknown -> other
            trade("2026-12-07T13:45:00Z", 7, ticker: "KXETH15M-26DEC071345-45"), // research: left out
        ]
        let k = Analytics.kindsToday(ts, rules: r, now: now)
        XCTAssertEqual(k.map(\.kind), [.calm, .band, .other])
        XCTAssertEqual(k[0].bets, 1); XCTAssertEqual(k[0].profitCents, 30)
        XCTAssertEqual(k[1].bets, 2); XCTAssertEqual(k[1].wins, 1); XCTAssertEqual(k[1].losses, 1)
        XCTAssertEqual(k[1].profits, [5, -100])
        XCTAssertEqual(k[2].bets, 2); XCTAssertEqual(k[2].profitCents, 13)
    }

    func testKindsTodayEmptyStillListsAllThree() {
        let k = Analytics.kindsToday([], rules: rules, now: d("2026-12-08T03:30:00Z"))
        XCTAssertEqual(k.map(\.bets), [0, 0, 0])
    }

    func testPeriodTotalsCountOnlyMoneyMaker() {
        let now = d("2026-12-08T03:30:00Z")
        let ts = [
            trade("2026-12-07T09:45:00Z", 20),
            trade("2026-12-07T10:45:00Z", 7, ticker: "KXETH15M-26DEC071045-45"),
            trade("2026-12-03T10:45:00Z", 50),  // 4 days ago: in 7 days
            trade("2026-11-25T10:45:00Z", -40), // 12 days ago: only in All
        ]
        XCTAssertEqual(Analytics.periodTotals(ts, series: "KXBTCD", period: .today, now: now).moneyMakerCents, 20)
        XCTAssertEqual(Analytics.periodTotals(ts, series: "KXBTCD", period: .week, now: now).moneyMakerCents, 70)
        XCTAssertEqual(Analytics.periodTotals(ts, series: "KXBTCD", period: .all, now: now).moneyMakerCents, 30)
        XCTAssertEqual(Analytics.periodTotals(ts, series: "KXBTCD", period: .all, now: now).moneyMakerBets, 3)
    }

    func testNextBetTimeRollsToNextHourOncePassed() {
        let close = d("2026-12-08T04:00:00Z")
        XCTAssertEqual(Analytics.nextBetTime(closeTime: close, now: d("2026-12-08T03:30:00Z")), d("2026-12-08T03:45:00Z"))
        XCTAssertEqual(Analytics.nextBetTime(closeTime: close, now: d("2026-12-08T03:50:00Z")), d("2026-12-08T04:45:00Z"))
    }

    /// Dec 9 PM PT: raise advice follows the math the bot uses: best calm raises automatically, plain calm only on a tap,
    /// near-calm, band and other jumpy never (whatever this week's live record says).
    func testWidthIsCutNotRounded() {
        XCTAssertEqual(Format.width(0.797), "0.79%")
        XCTAssertEqual(Format.width(0.8), "0.80%")
        XCTAssertEqual(Format.width(0.93), "0.93%")
    }

    func testRaiseAdviceFollowsTheMath() {
        var r = rules
        r.calmRaise = Rules.CalmRaise(minWidthPct: 0.4, maxWidthPct: 0.55, wins: 197, bets: 201, liveWins: 0, liveBets: 0,
                                      trustedPct: 96.3, shareAt: ["92": 0.5, "93": 0.471, "94": 0.38, "95": 0.26])
        XCTAssertEqual(Analytics.raiseAdvice(.calmBest, rules: r)?.label, "Auto")
        XCTAssertEqual(Analytics.raiseAdvice(.calm, rules: r)?.label, "Tap")
        XCTAssertEqual(Analytics.raiseAdvice(.nearCalm, rules: r)?.label, "No")
        XCTAssertEqual(Analytics.raiseAdvice(.band, rules: r)?.label, "No")
        XCTAssertEqual(Analytics.raiseAdvice(.other, rules: r)?.label, "No")
        // Win rates come from live bets only (Dec 9 PM PT, owner), never the replay.
        let rates = KindRates(since: Date(timeIntervalSince1970: 0), through: Date(timeIntervalSince1970: 86400),
                              rows: [KindRate(kind: "band", wins: 24, bets: 25, profitCents: 100, costCents: 2000)])
        XCTAssertEqual(Analytics.rateText(.band, rates), "96.0% won · 25 bets")
        XCTAssertEqual(Analytics.rateText(.other, rates), "No record yet")
        XCTAssertEqual(Analytics.rateText(.band, nil), "No record yet")
        XCTAssertTrue(Analytics.calmRank(.calmBest) < Analytics.calmRank(.other))
        let daily = KindRates(since: Date(timeIntervalSince1970: 0), through: Date(timeIntervalSince1970: 86400), rows: [
            KindRate(kind: "band", wins: 12, bets: 12, profitCents: 2231, costCents: 60000),
            KindRate(kind: "other", wins: 4, bets: 4, profitCents: 1355, costCents: 20000),
            KindRate(kind: "nearCalm", wins: 9, bets: 10, profitCents: -100, costCents: 25000)])
        XCTAssertEqual(Analytics.byWinRate([.calm, .calmBest, .nearCalm, .band, .other], daily), [.band, .other, .nearCalm, .calmBest, .calm])
        XCTAssertEqual(Analytics.hourKind(widthPct: 0.45, rules: r), .calmBest)
        XCTAssertEqual(Analytics.hourKind(widthPct: 0.3, rules: r), .calm)
        XCTAssertEqual(Analytics.hourKind(widthPct: 0.55, rules: r), .other)
        // Best calm bets the share of the balance when it beats the normal calm bet.
        r.calmFixedCents = 20000
        XCTAssertEqual(Analytics.betCents(for: .calmBest, rules: r, balanceCents: 50000), 23550)
        XCTAssertEqual(Analytics.betCents(for: .calmBest, rules: r, balanceCents: 30000), 20000)
        XCTAssertEqual(Analytics.listedKinds(r).first, .calm)
        XCTAssertEqual(Analytics.listedKinds(r)[1], .calmBest)
    }

    func testBotQuietWarning() {
        XCTAssertNil(BotStatus.warning(quiet: 9, backupRunning: false))
        XCTAssertEqual(BotStatus.warning(quiet: 12, backupRunning: false), "The bot hasn't answered for 12 min. Bets may be missed.")
        XCTAssertEqual(BotStatus.warning(quiet: 125, backupRunning: true), "The bot hasn't answered for 2 h 5 min. The backup is trying to reach it.")
        // Dec 17: no Bitcoin hour listed 5+ minutes after the hour is Kalshi's pause; from :45 to :00 it is normal.
        let bet = Date(timeIntervalSince1970: 1_797_500_700) // a :45 buy
        XCTAssertTrue(BetSnapshot.noMarket(hourListed: false, betTime: bet, now: bet.addingTimeInterval(-30 * 60)))
        XCTAssertFalse(BetSnapshot.noMarket(hourListed: false, betTime: bet, now: bet.addingTimeInterval(-50 * 60)))
        XCTAssertFalse(BetSnapshot.noMarket(hourListed: true, betTime: bet, now: bet.addingTimeInterval(-30 * 60)))
        let made = Date(timeIntervalSince1970: 1_000_000)
        let b = BotStatus(lastOkAt: made.addingTimeInterval(-660), quietMinutes: 11, backupRunning: false, lastFail: nil)
        XCTAssertEqual(b.quiet(generatedAt: made), 11)
        // Dec 12: a feed from 8:42 that the phone couldn't replace by 9:04 is not 22 quiet minutes: the bot had answered
        // 2 seconds before the feed was made, so the feed says 0, however old it gets.
        let fresh = BotStatus(lastOkAt: made.addingTimeInterval(-2), quietMinutes: 0, backupRunning: false, lastFail: nil)
        XCTAssertEqual(fresh.quiet(generatedAt: made), 0)
        XCTAssertNil(BotStatus.warning(quiet: fresh.quiet(generatedAt: made), backupRunning: false))
    }

    func testLowConfidenceGetsItsOwnHeatmapRow() {
        var byHour = Array(repeating: [0, 0, 0, 0, 0, 0], count: 24)
        byHour[21] = [0, 5, 1, 0, 0, 3]   // 9 PM: band 5 of 7 (3 of them low confidence), Wild 1
        let rows = WhenStrip.rows(byHour: byHour, days: 7)
        XCTAssertEqual(rows.map(\.label), ["Choppy", "Low confidence", "Wild", "No bet"])
        XCTAssertEqual(rows[0].counts[21], 2)
        XCTAssertEqual(rows[1].counts[21], 3)
        XCTAssertEqual(rows[3].counts[21], 1)   // 7 days - 5 band - 1 Wild (low is inside band)
        let mix = WhenStrip.mix(rows: rows, hour: 21)
        XCTAssertEqual(mix.map(\.label), ["Low confidence", "Choppy", "Wild", "No bet"])
        var r = rules
        r.jumpyCents = 15000
        r.jumpyBand = .init(minWidthPct: 0.7, maxWidthPct: 1.2, cents: 35000, low: .init(maxWidthPct: 0.8, cents: 100), wide: .init(minWidthPct: 1.0, cents: 25000))
        XCTAssertEqual(WhenStrip.betLine(mix: mix, rules: r, balanceCents: nil),
                       "If low confidence, the bot bets $1. If Choppy, $250 to $350, set by how wide the hour is. If Wild, $150. If it skips, no bet.")
        XCTAssertEqual(WhenStrip.readout(kind: .band, label: "Low confidence", hour: 21, n: 3, days: 7).line, "That hour was a low-confidence hour on 3 of the last 7 days.")
        XCTAssertEqual(WhenStrip.nextLine(rows: rows, hour: 21, days: 7)?.key, "Low confidence")
    }

    // MARK: Paper trading (Dec 11)

    func testPaperTradingClonesRealBetsAtTheSameShare() {
        func bet(_ hour: String, _ cost: Double, _ profit: Double, part: String = "T46999.99") -> Trade {
            let o = d("2026-12-11T\(hour):45:10Z")
            return Trade(ticker: "KXBTCD-26DEC11\(hour)-\(part)", side: "down", contracts: cost / 93, boughtAtCents: 93, costCents: cost,
                         profitCents: profit, openedAt: o, closedAt: o.addingTimeInterval(16 * 60), how: profit > 0 ? "settled-won" : "settled-lost")
        }
        let trades = [
            bet("16", 35_000, 2_400),
            bet("17", 12_500, 900),
            bet("17", 12_500, 900, part: "T47099.99"),
            bet("18", 1_000, -1_000),
            Trade(ticker: "KXETHD-26DEC1118-T3000", side: "up", contracts: 1, boughtAtCents: 50, costCents: 50, profitCents: 50,
                  openedAt: d("2026-12-11T18:00:00Z"), closedAt: d("2026-12-11T18:10:00Z"), how: "settled-won"),
        ]
        // Real: $500 before the first bet, $532.50 now. Paper starts at $3,000. Dec 14: a paper bet is the real share of the
        // balance but never over 50%, and a bigger order fills at worse prices (300 contracts at 93, 3,000 at 94, rest at 95).
        let run = Analytics.paperRun(trades, series: "KXBTCD", since: d("2026-12-11T08:00:00Z"), realNowCents: 53_250, settings: PaperSettings())
        // Dec 19: every live bet is copied, other coins included (the ETH bet is the 4th).
        XCTAssertEqual(run.bets.count, 4)
        XCTAssertEqual(run.bets[0].paperCents, 150_000, accuracy: 0.01)   // $350 of $500 = 70%, held to 50% of $3,000
        XCTAssertEqual(run.bets[0].profitCents, 8_897.71, accuracy: 0.5)  // 6.86% at the real price would be $102.86; slippage leaves $88.98
        XCTAssertEqual(run.bets[1].paperCents, 147_374.86, accuracy: 0.5) // the two $125 fills are one $250 bet: 47.7% of $524
        XCTAssertEqual(run.bets[1].profitCents, 9_248.47, accuracy: 0.5)
        XCTAssertEqual(run.bets[2].paperCents, 293.49, accuracy: 0.5)   // the ETH bet (closes 18:10): $0.50 of $542 = 0.092% of $3,181.46
        XCTAssertEqual(run.bets[2].profitCents, 293.49, accuracy: 0.5)
        XCTAssertEqual(run.bets[3].paperCents, 5_869.86, accuracy: 0.5)
        XCTAssertEqual(run.bets[3].profitCents, -5_869.86, accuracy: 0.5)  // a loss loses the whole bet
        XCTAssertEqual(run.wins, 3)
        // Real grew 6.5%; paper grows less: $3,000 -> $3,125.70.
        XCTAssertEqual(run.endCents, 312_569.81, accuracy: 1)
        // A small order fills at the real price: 100 contracts for $93.
        XCTAssertEqual(Analytics.paperFill(budgetCents: 9_300, priceCents: 93), 100, accuracy: 0.0001)
        XCTAssertEqual(run.points(from: d("2026-12-11T08:00:00Z")).count, 5)
    }

    // MARK: Hour types, today only (Dec 11 PM)

    func testHourTypesOrderNextBetFirstThenTodaysWinPercent() {
        let today = [
            Analytics.KindDay(kind: .nearCalm, bets: 8, wins: 8),
            Analytics.KindDay(kind: .band, bets: 5, wins: 4),
            Analytics.KindDay(kind: .other, bets: 2, wins: 1),
            Analytics.KindDay(kind: .calmBest, bets: 3, wins: 3),
        ]
        let all: [Analytics.HourKind] = [.calm, .calmBest, .nearCalm, .band, .other]
        XCTAssertEqual(HourTypesSection.order(all, today: today, next: .band), [.band, .nearCalm, .calmBest, .other, .calm])
        XCTAssertEqual(HourTypesSection.order(all, today: [], next: nil), all)
    }

    func testMomentumRecordCountsTestBetsAndTheExtraDollar() {
        var a = trade("2026-12-14T19:45:00Z", 250), b = trade("2026-12-14T20:45:00Z", -2_600), c = trade("2026-12-14T21:45:00Z", 200), d = trade("2026-12-14T22:45:00Z", 100)
        a.costCents = 2_600; a.momentumPct = 0.25; a.momentumExtraCents = 100
        b.costCents = 2_600; b.momentumPct = 0.31; b.momentumExtraCents = 100
        c.momentumPct = 0.05; c.momentumExtraCents = 0
        // d has no logged move (before the test): not counted.
        let r = Analytics.momentumRecord([a, b, c, d])
        XCTAssertEqual(r.testBets, 2)
        XCTAssertEqual(r.testWins, 1)
        XCTAssertEqual(r.extraProfitCents, (250.0 - 2_600.0) * 100 / 2_600, accuracy: 0.001)
        XCTAssertEqual(r.otherBets, 1)
        XCTAssertEqual(r.otherWins, 1)
        XCTAssertTrue(a.isMomentumTest)
        XCTAssertFalse(c.isMomentumTest)
        // Dec 15+: a $100 signal bet logs its whole size; its whole profit is test money.
        var e = trade("2026-12-15T13:45:00Z", 600); e.costCents = 9_990; e.momentumPct = 0.27; e.momentumExtraCents = 10_000
        XCTAssertEqual(Analytics.momentumRecord([e]).extraProfitCents, 600, accuracy: 0.001)
        XCTAssertTrue(e.isMomentumTest)
        // A signal hour the live test capped at $25 is not a test bet.
        var f = trade("2026-12-16T03:45:00Z", 176); f.costCents = 2_512; f.momentumPct = 0.22; f.momentumExtraCents = 10_000
        XCTAssertFalse(f.isMomentumTest)
    }

    func testSellEarlyRecordComparesSalesWithHolding() {
        var a = trade("2026-12-15T19:45:00Z", -4_000), b = trade("2026-12-15T20:45:00Z", -3_000), c = trade("2026-12-15T21:45:00Z", -3_500), d = trade("2026-12-15T22:45:00Z", 500)
        a.ticker = "KXBTCD-26DEC1512-T46000"; a.how = "sold"; a.soldAtCents = 55; a.heldProfitCents = -9_900  // saved $59
        b.ticker = "KXBTCD-26DEC1513-T46000"; b.how = "sold"; b.soldAtCents = 65; b.heldProfitCents = 600     // gave up $36
        c.ticker = "KXBTCD-26DEC1514-T46000"; c.how = "sold"                                                 // still settling
        d.ticker = "KXBTCD-26DEC1515-T46000"; d.how = "settled-won"                                          // held: not counted
        let r = Analytics.sellEarlyRecord([a, b, c, d])
        XCTAssertEqual(r.sold, 3)
        XCTAssertEqual(r.compared, 2)
        XCTAssertEqual(r.savedCents, (-4_000 - 3_000) - (-9_900 + 600), accuracy: 0.001)
        XCTAssertEqual(r.wouldHaveLost, 1)
        XCTAssertEqual(r.wouldHaveWon, 1)
        XCTAssertTrue(a.isSoldEarly)
        XCTAssertFalse(d.isSoldEarly)
    }

    /// Dec 16 (the owner: "Add this when the balance is past $100"): from $100 cash, at most 20% / 5% of it.
    func testSharesOfTheCashFrom100() {
        Analytics.shareCap = true
        defer { Analytics.shareCap = false }
        XCTAssertEqual(Analytics.liveTestSizes(balanceCents: 2_776).full, 2_776)
        XCTAssertEqual(Analytics.liveTestSizes(balanceCents: 9_000).part, 2_500)
        XCTAssertEqual(Analytics.liveTestSizes(balanceCents: 10_000).full, 5_000)
        XCTAssertEqual(Analytics.liveTestSizes(balanceCents: 10_000).part, 500)
        XCTAssertEqual(Analytics.liveTestSizes(balanceCents: 50_000).full, 25_000)
        XCTAssertEqual(Analytics.liveTestSizes(balanceCents: 100_000).full, 50_000)
        XCTAssertEqual(Analytics.liveTestSizes(balanceCents: 150_000).full, 30_000)
        XCTAssertEqual(Analytics.liveTestSizes(balanceCents: 50_000).part, 2_500)
    }

    func testLiveTestBetsBigOnlyOnTheStrongPartOfEachHourType() {
        let now = d("2026-12-16T08:45:00Z"), lt = Rules.LiveTest(until: d("2026-12-21T21:45:00Z"), minCashCents: 40_000)
        func c(_ k: Analytics.HourKind, _ w: Double?, _ b: Double, _ p: Double? = nil) -> Double? {
            Analytics.liveTestCents(lt, kind: k, widthPct: w, comeback: false, balanceCents: b, now: now, priceCents: p)
        }
        XCTAssertEqual(c(.calm, 0.3, 13_000, 95), 10_000)
        XCTAssertEqual(c(.calmBest, 0.45, 13_000, 92), 10_000)
        XCTAssertEqual(c(.calmBest, 0.45, 29_999, 94), 2_500)
        XCTAssertEqual(c(.nearCalm, 0.6, 13_000, 92), 10_000)
        XCTAssertEqual(c(.nearCalm, 0.6, 13_000, 94), 2_500)
        XCTAssertEqual(c(.nearCalm, 0.66, 13_000), 2_500)
        XCTAssertEqual(c(.band, 0.9, 13_000, 93), 10_000)
        XCTAssertEqual(c(.band, 0.75, 13_000, 95), 2_500)
        XCTAssertEqual(c(.other, 1.6, 13_000, 95), 10_000)
        XCTAssertEqual(c(.other, 1.3, 13_000, 94), 2_500)
        XCTAssertEqual(c(.other, 1.3, 13_000, 91), 10_000)
        XCTAssertEqual(c(.band, 0.9, 2_000, 93), 2_000)
        // From $300 cash: $300 / $150.
        XCTAssertEqual(c(.calm, 0.3, 30_000, 95), 30_000)
        XCTAssertEqual(c(.band, 0.75, 50_000, 95), 15_000)
        XCTAssertEqual(Analytics.liveTestCents(lt, kind: .calmBest, widthPct: 0.45, comeback: false, balanceCents: 50_000, now: d("2027-01-22T00:00:00Z"), priceCents: 91), 30_000)
        Analytics.alwaysLiveTest = Rules.LiveTest(until: .distantFuture, minCashCents: 30_000)
        var noTest = rules; noTest.liveTest = nil
        XCTAssertEqual(Analytics.betCents(for: .band, rules: noTest, balanceCents: 13_300, now: now), 10_000)
        // The Hour types list shows the same sizes (Dec 15: Choppy read $19.96 while the forecast said $100).
        var r = rules; r.liveTest = lt
        XCTAssertEqual(Analytics.betCents(for: .band, rules: r, balanceCents: 13_300, now: now), 10_000)
        XCTAssertEqual(Analytics.betCents(for: .other, rules: r, balanceCents: 13_300, now: now), 10_000)
        XCTAssertEqual(Analytics.betCents(for: .calmBest, rules: r, balanceCents: 50_000, now: now), 30_000)
    }

    func testSkipLedgerSeedAndLiveSkips() {
        let none = SkipLedger([])
        let t = none.tally(live: false)
        XCTAssertEqual(t.bets, 31); XCTAssertEqual(t.won, 24); XCTAssertEqual(t.lost, 7)
        XCTAssertEqual(none.savedCents, 10_343, accuracy: 50)
        let live = [SkippedHour(closeTime: d("2026-12-17T03:00:00Z"), why: "x",
                                paper: .init(side: "below", ticker: "KXBTCD-26DEC1619-T44599.99", priceCents: 92, stakeCents: 2500, result: "won", profitCents: 217)),
                    SkippedHour(closeTime: d("2026-12-17T04:00:00Z"), why: "y",
                                paper: .init(side: "above", ticker: "KXBTCD-26DEC1620-T44000", priceCents: 91, stakeCents: 2500, result: nil, profitCents: nil))]
        let l = SkipLedger(live)
        XCTAssertEqual(l.tally(live: true).won, 1); XCTAssertEqual(l.tally(live: true).open, 1)
        XCTAssertEqual(l.entries.last?.line, "Above $44,000")
        XCTAssertEqual(l.savedCents, none.savedCents - 217, accuracy: 0.01)
    }

    /// Dec 19: a paper rule's win rate against the win rate its prices need to break even.
    func testPaperEdgeBreakEven() {
        let t0 = Date(timeIntervalSince1970: 1_797_700_000)
        func bet(_ i: Int, _ won: Bool) -> PaperRule.Bet {
            PaperRule.Bet(ticker: "KXBNB15M-\(i)", side: "yes", label: "Up at 87%", priceCents: 87, stakeCents: 100,
                          placedAt: t0, closeTime: t0, result: won ? "won" : "lost", profitCents: won ? 13.82 : -99.18)
        }
        let r = PaperRule(id: "bnb_fav85", name: "BNB Fav85", what: "BNB 85–90%", startCents: 300, startedAt: t0, balanceCents: 315,
                          wins: 9, losses: 1, bust: false, open: nil, bets: (0..<9).map { bet($0, true) } + [bet(9, false)])
        let e = PaperEdge(r)!
        XCTAssertEqual(e.winPct, 90, accuracy: 0.01)
        XCTAssertEqual(e.breakEvenPct, 0.9918 / (0.1382 + 0.9918) * 100, accuracy: 0.01)
        XCTAssertEqual(e.settled, 10)
        let none = PaperRule(id: "x", name: "X", what: "", startCents: 300, startedAt: t0, balanceCents: 300, wins: 0, losses: 0, bust: false, open: nil, bets: [])
        XCTAssertNil(PaperEdge(none))
    }

    /// The live setup (Dec 21): only Hour fav (in its windows, $10) and HYPE Late50 ($0.25, last 15 paper bets ahead) count.
    func testLiveSimRealSetup() {
        // 2026-12-22 00:00 UTC is in Hour fav's 4 PM PT window; 02:00 UTC is not.
        let t0 = Date(timeIntervalSince1970: 1_797_897_600)
        func bet(_ coin: String, close: Date, _ won: Bool, price: Double = 50) -> PaperRule.Bet {
            PaperRule.Bet(ticker: "KX\(coin)15M-R\(Int(close.timeIntervalSince1970))-00", side: "yes", label: "Up at \(Int(price))%", priceCents: price, stakeCents: 100,
                          placedAt: close.addingTimeInterval(-200), closeTime: close, result: won ? "won" : "lost", profitCents: won ? 100 - price : -price)
        }
        func rule(_ id: String, _ bets: [PaperRule.Bet]) -> PaperRule {
            PaperRule(id: id, name: id, what: "", startCents: 300, startedAt: t0, balanceCents: 300, wins: 0, losses: 0, bust: false, open: nil, bets: bets.reversed())
        }
        let hf = rule("hourfav", [bet("BTC", close: t0, true, price: 80), bet("ETH", close: t0.addingTimeInterval(7200), true, price: 80)])
        // 15 earlier HYPE Late50 paper bets, 10 won at 50%: ahead, so the 16th counts.
        let early = (0..<15).map { bet("HYPE", close: t0.addingTimeInterval(Double(-900 * (16 - $0))), $0 < 10) }
        let l50 = rule("hype_late50", early + [bet("HYPE", close: t0.addingTimeInterval(900), true)])
        let other = rule("fav72", [bet("SOL", close: t0, true, price: 75)])
        let run = LiveSim.run([hf, l50, other], since: t0.addingTimeInterval(-1000), startCents: 20_000, now: t0.addingTimeInterval(9000))
        // Hour fav at 00:00 UTC ($15: 18.75 contracts at 80c + 21c fee), not the 02:00 round; HYPE Late50 $0.25 (0.5 at 50c + 1c fee); no Fav72.
        XCTAssertEqual(run.bets.map(\.rule).sorted(), ["hourfav", "hype_late50"])
        XCTAssertEqual(run.bets.first { $0.rule == "hourfav" }?.profitCents ?? 0, 1875 - 1521, accuracy: 0.001)
        XCTAssertEqual(run.bets.first { $0.rule == "hype_late50" }?.profitCents ?? 0, 50 - 26, accuracy: 0.001)
        // HYPE Late50 behind on its last 15: no real bet.
        let behind = rule("hype_late50", (0..<15).map { bet("HYPE", close: t0.addingTimeInterval(Double(-900 * (16 - $0))), $0 < 5) } + [bet("HYPE", close: t0.addingTimeInterval(900), true)])
        XCTAssertEqual(LiveSim.run([behind], since: t0.addingTimeInterval(-1000), startCents: 20_000, now: t0.addingTimeInterval(9000)).bets.count, 0)
    }
}

extension AnalyticsTests {
    /// Dec 19 (the owner: "$5 bets"): the app never shows more than the bot's $5 cap.
    func testFiveDollarCap() {
        Analytics.maxBetCents = 500
        XCTAssertEqual(min(Analytics.maxBetCents, max(1, (25_934 * 0.20).rounded(.down))), 500)
        XCTAssertEqual(min(Analytics.maxBetCents, max(1, (300 * 0.20).rounded(.down))), 60)
    }

    func testHourlyBarsBucketByClockHourEndingNow() {
        let now = d("2026-12-23T18:20:00Z")
        let trades = [trade("2026-12-23T17:00:00Z", 67, closed: "2026-12-23T17:15:00Z"),
                      trade("2026-12-23T17:20:00Z", -254, closed: "2026-12-23T17:45:00Z"),
                      trade("2026-12-23T18:00:00Z", 20, closed: "2026-12-23T18:15:00Z"),
                      trade("2026-12-22T17:00:00Z", 99, closed: "2026-12-22T17:30:00Z")]
        let h = Analytics.hourBars(trades, now: now)
        XCTAssertEqual(h.count, 24)
        XCTAssertEqual(h.last?.start, d("2026-12-23T18:00:00Z"))
        XCTAssertEqual(h.last?.bets, 1)
        XCTAssertEqual(h[22].bets, 2)
        XCTAssertEqual(h[22].wins, 1)
        XCTAssertEqual(h[22].profitCents, -187, accuracy: 0.01)
        XCTAssertEqual(h.reduce(0) { $0 + $1.bets }, 3)
        XCTAssertEqual(HourlyBars.barHeight(h[0], top: 2.54), 0)
        XCTAssertEqual(HourlyBars.barHeight(h[23], top: 2.54), 0.2, accuracy: 0.001)
    }
}
