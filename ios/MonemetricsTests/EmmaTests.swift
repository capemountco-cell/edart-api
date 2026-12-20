import XCTest
@testable import Monemetrics

final class EmmaTests: XCTestCase {
    func testMorpheusIsHeardHoweverItIsTranscribed() {
        XCTAssertEqual(EmmaCommand.find(in: "Emma Morpheus"), .morpheus)
        XCTAssertEqual(EmmaCommand.find(in: "emma, morpheus."), .morpheus)
        XCTAssertEqual(EmmaCommand.find(in: "Okay Emma Morpheus now"), .morpheus)
        XCTAssertEqual(EmmaCommand.find(in: "MORPHEUS!"), .morpheus)
    }

    func testResumeNeedsHerName() {
        XCTAssertEqual(EmmaCommand.find(in: "Emma, resume."), .resume)
        XCTAssertEqual(EmmaCommand.find(in: "emma resume"), .resume)
        XCTAssertNil(EmmaCommand.find(in: "resume the bot"))
        XCTAssertNil(EmmaCommand.find(in: "How's the 3 AM bet looking?"))
    }

    func testOutputSampleRate() {
        XCTAssertEqual(EmmaCall.sampleRate("pcm_16000"), 16000)
        XCTAssertEqual(EmmaCall.sampleRate("pcm_24000"), 24000)
        XCTAssertNil(EmmaCall.sampleRate("ulaw_8000"))
        XCTAssertNil(EmmaCall.sampleRate(nil))
    }

    func testContextWithoutData() {
        XCTAssertEqual(EmmaContext.make(feed: nil, today: .init(), liveRules: [], now: Date()), "The app has no data yet.")
    }
}
