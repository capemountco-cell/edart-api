import XCTest
@testable import Monemetrics

final class GoingLiveTests: XCTestCase {
    func testLiveFirstThenClosest() {
        let s: [String: PaperRule.Strict] = [
            "far": .init(ok: false, bets: 200, needBets: 100, lastNet: -8, weekNet: -20),
            "live": .init(ok: true, bets: 150, needBets: 100, lastNet: 2, weekNet: 9),
            "near": .init(ok: false, bets: 140, needBets: 100, lastNet: -1, weekNet: 9),
            "young": .init(ok: false, bets: 37, needBets: 100, lastNet: 0.9, weekNet: 0.9),
        ]
        let rows = GoingLiveCard.rows(s, names: ["live": "HYPE Mid50"])
        XCTAssertEqual(rows.map(\.id), ["live", "near", "young", "far"])
        XCTAssertEqual(rows[0].name, "HYPE Mid50")
        XCTAssertEqual(rows[0].progress, 1)
        XCTAssertEqual(rows[1].toGo, 1, accuracy: 0.001) // $1 per $1 bet still to win back
        XCTAssertEqual(rows[2].betsShort, 63)
        XCTAssertEqual(rows[2].toGo, 0)
        XCTAssertEqual(rows[3].toGo, 20, accuracy: 0.001)
    }
}
