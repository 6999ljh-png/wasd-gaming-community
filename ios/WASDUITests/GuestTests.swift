import XCTest

final class GuestTests: XCTestCase {
    // Exercise the public screens only. Never create a production account, enter
    // matchmaking, reserve a slot, or post content from an automated run.
    @MainActor func testGuestNavigation() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(zh-Hant)", "-AppleLocale", "zh_HK"]
        app.launch()
        func snapshot(_ title: String) {
            let image = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            image.name = title
            image.lifetime = .keepAlways
            add(image)
        }
        XCTAssertTrue(app.navigationBars["隨機配對"].waitForExistence(timeout: 15))
        let choose = app.buttons["選擇遊戲"].firstMatch
        XCTAssertTrue(choose.waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["登入後配對"].firstMatch.waitForExistence(timeout: 35))
        snapshot("01-Match")
        choose.tap()
        XCTAssertTrue(app.navigationBars["選擇遊戲"].waitForExistence(timeout: 8))
        snapshot("02-Games")
        let valorant = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "特戰英豪")).firstMatch
        XCTAssertTrue(valorant.waitForExistence(timeout: 6))
        valorant.tap()
        XCTAssertTrue(app.navigationBars["隨機配對"].waitForExistence(timeout: 6))
        XCTAssertEqual(choose.value as? String, "特戰英豪")
        app.tabBars.buttons["晚間場"].tap()
        XCTAssertTrue(app.navigationBars["晚間預約"].waitForExistence(timeout: 6))
        _ = app.buttons["登入預約"].firstMatch.waitForExistence(timeout: 8)
        snapshot("03-Evening")
        app.tabBars.buttons["我的"].tap()
        XCTAssertTrue(app.navigationBars["我的"].waitForExistence(timeout: 6))
        let signIn = app.buttons["登入或建立帳戶"]
        XCTAssertTrue(signIn.waitForExistence(timeout: 7))
        signIn.tap()
        XCTAssertTrue(app.navigationBars["登入 WASD"].waitForExistence(timeout: 8))
        app.buttons["取消"].firstMatch.tap()
        XCTAssertTrue(signIn.waitForExistence(timeout: 6))
    }
}
