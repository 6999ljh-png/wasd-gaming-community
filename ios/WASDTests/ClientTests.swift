import XCTest
@testable import WASD

final class ClientTests: XCTestCase {
    func testCatalogueAndShareLinks() throws {
        let games = Game.catalogue
        XCTAssertEqual(games.count, 24)
        XCTAssertEqual(Set(games.map(\.id)).count, games.count)
        for game in games {
            let parts = try XCTUnwrap(URLComponents(url: game.invite, resolvingAgainstBaseURL: false))
            XCTAssertEqual(parts.host, "wasd.6999ljh.workers.dev")
            XCTAssertEqual(parts.scheme, "https")
            XCTAssertEqual(parts.queryItems, [URLQueryItem(name: "game", value: game.id), URLQueryItem(name: "mode", value: "casual")])
        }
    }

    @MainActor func testRequestScope() async throws {
        let api = API(configuration: .ephemeral)
        for path in ["https://example.com", "//example.com", "/../", "/foo#bar"] {
            XCTAssertThrowsError(try api.request(path, method: "GET", body: nil))
        }
        let request = try api.request("/match/night", method: "POST", body: ["game": "lol", "starts": 12])
        XCTAssertEqual(request.url?.absoluteString, "https://wasd.6999ljh.workers.dev/api/1/match/night")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Origin"), API.origin.absoluteString)
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
        let query = try api.request("/match/status?ticketId=test", method: "GET", body: nil)
        XCTAssertEqual(query.url?.query, "ticketId=test")
        XCTAssertNil(query.httpBody)
    }
}
