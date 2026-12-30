import XCTest
@testable import WASD

final class LoginTests: XCTestCase {
    private let registration = LoginFields(
        username: "  Player_8  ", nickname: "  小星  ", password: " Abcd1234 ", confirmation: " Abcd1234 ", remember: false
    )

    func testRegistrationPayloadUsesWorkerKeysAndExactPassword() throws {
        XCTAssertNil(registration.validationError(for: .signup))
        let body = try XCTUnwrap(registration.payload(for: .signup, challengeRequested: false, token: "example"))
        XCTAssertEqual(body["email"] as? String, "Player_8")
        XCTAssertEqual(body["name"] as? String, "小星")
        XCTAssertEqual(body["password"] as? String, " Abcd1234 ")
        XCTAssertEqual(body["remember"] as? Bool, false)
        XCTAssertEqual(body["turnstile"] as? String, "example")
        XCTAssertNil(body["confirmation"])
    }

    func testChallengeIsMandatoryForSignupAndAfterLoginChallenge() {
        XCTAssertNotNil(registration.payload(for: .login, challengeRequested: false, token: nil))
        XCTAssertNil(registration.payload(for: .signup, challengeRequested: false, token: nil))
        XCTAssertNil(registration.payload(for: .login, challengeRequested: true, token: ""))
        XCTAssertNil(registration.payload(for: .login, challengeRequested: true, token: String(repeating: "x", count: 2049)))
        XCTAssertNotNil(registration.payload(for: .login, challengeRequested: true, token: "example"))
    }

    func testNewUserValidationAndLegacyLogin() {
        var fields = registration
        fields.username = "existing@example.test"
        XCTAssertNil(fields.validationError(for: .login))
        XCTAssertNotNil(fields.validationError(for: .signup))
        fields.username = "WASD_player"
        fields.nickname = "   "
        XCTAssertNotNil(fields.validationError(for: .signup))
        fields.nickname = "小星"
        fields.confirmation = "Malformed"
        XCTAssertNotNil(fields.validationError(for: .signup))
        fields.password = "short"
        XCTAssertNotNil(fields.validationError(for: .login))
    }

    func testSecondStepAcceptsAuthenticatorOrRecoveryCodeAndSendsNoPassword() throws {
        var fields = registration
        fields.code = "012345"
        XCTAssertNil(fields.validationError(for: .second))
        fields.code = "12345a"
        XCTAssertNotNil(fields.validationError(for: .second))
        fields.recovery = true
        fields.code = "ABC123-456789-123456-789DEF"
        XCTAssertNil(fields.validationError(for: .second))
        let body = try XCTUnwrap(fields.payload(for: .second, challengeRequested: true, token: nil))
        XCTAssertEqual(body.keys.sorted(), ["code"])
        XCTAssertEqual(body["code"] as? String, "ABC123456789123456789DEF")
        fields.code = "012345"
        XCTAssertNotNil(fields.validationError(for: .second))
    }
}
