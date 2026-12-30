import XCTest
@testable import WASD

final class MatchTests: XCTestCase {
    private func decode(_ value: String) throws -> MatchSnapshot {
        try JSONDecoder().decode(MatchSnapshot.self, from: Data(value.utf8))
    }

    func testTagRequiresBothReadyEvenIfServerReturnsItEarly() throws {
        for mine in [true, false] {
            for theirs in [true, false] {
                let state = try decode("""
                {"status":"found","ticketId":"seat","matchId":"room","game":"lol","ready":\(mine),
                 "opponent":{"id":"peer","name":"Player","mic":true,"ready":\(theirs),"gameTag":" Game#15 "}}
                """)
                XCTAssertEqual(state.sharedID, mine && theirs ? "Game#15" : nil)
                XCTAssertTrue(state.belongs(to: "seat"))
                XCTAssertFalse(state.belongs(to: "previous-seat"))
            }
        }
    }

    func testOptionalTagAndClosedRoomNeverExposeAnID() throws {
        let found = try decode("""
        {"status":"found","ticketId":"seat","matchId":"room","game":"lol","ready":true,
         "opponent":{"id":"peer","name":"Player","mic":false,"ready":true,"gameTag":""}}
        """)
        XCTAssertTrue(found.bothReady)
        XCTAssertNil(found.sharedID)
        let closed = try decode(#"{"status":"idle","completed":true}"#)
        XCTAssertFalse(closed.belongs(to: "seat"))
        XCTAssertFalse(closed.bothReady)
        XCTAssertNil(closed.sharedID)
        let incomplete = try decode(#"{"status":"found","ticketId":"seat","game":"lol"}"#)
        XCTAssertFalse(incomplete.belongs(to: "seat"))
    }

    func testTimerUsesServerTimeForWaitingAndConfirmation() throws {
        let state = try decode("""
        {"status":"searching","ticketId":"seat","game":"lol","serverTime":90000,
         "startedAt":"1970-01-01T00:01:00.000Z","readyUntil":"1970-01-01T00:02:05.000Z"}
        """)
        let local = Date(timeIntervalSince1970: 1_800_000_000)
        XCTAssertTrue(state.belongs(to: "seat"))
        XCTAssertEqual(state.localDate(state.startedAt, receivedAt: local), local.addingTimeInterval(-30))
        XCTAssertEqual(state.localDate(state.readyUntil, receivedAt: local), local.addingTimeInterval(35))
        XCTAssertNil(state.localDate(nil, receivedAt: local))
    }
}
