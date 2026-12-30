import XCTest
import UserNotifications
@testable import WASD

final class EveningTests: XCTestCase {
    private let saturday = EveningBooking(game: "lol", starts: 1_798_286_400_000)

    func testServerSlotsAndBookingCountsAreScopedToGameAndTime() throws {
        let payload = """
        {
          "now":1798200000000,"tomorrow":false,"weekend":false,
          "slots":[1798200000000,1798203600000,1798207200000],
          "weekendSlots":[1798286400000,1798290000000,1798293600000],
          "mine":{"game":"lol","starts":1798286400000},
          "bookings":[{"game":"cs2","starts":1798286400000,"n":6},
                      {"game":"lol","starts":1798290000000,"n":8},
                      {"game":"lol","starts":1798286400000,"n":2}],
          "waiting":[]
        }
        """
        let activity = try JSONDecoder().decode(EveningActivity.self, from: Data(payload.utf8))
        XCTAssertEqual(activity.mine, saturday)
        XCTAssertTrue(activity.offers(saturday.starts))
        XCTAssertTrue(activity.offers(activity.now))
        XCTAssertFalse(activity.offers(saturday.starts + 10_800_000))
        XCTAssertEqual(activity.count(saturday), 2)
        XCTAssertEqual(activity.count(EveningBooking(game: "apex", starts: saturday.starts)), 0)
    }

    func testGuestRolloverUsesTheServerWindow() throws {
        let payload = """
        {"now":1798297200000,"tomorrow":true,"weekend":true,"slots":[1798372800000,1798376400000,1798380000000],
         "weekendSlots":[],"mine":null,"bookings":[],"waiting":[]}
        """
        let activity = try JSONDecoder().decode(EveningActivity.self, from: Data(payload.utf8))
        XCTAssertNil(activity.mine)
        XCTAssertTrue(activity.tomorrow)
        XCTAssertFalse(activity.offers(saturday.starts))
        XCTAssertTrue(activity.offers(saturday.starts + 86_400_000))
    }

    func testHongKongReminderDoesNotDependOnDeviceTimeZone() throws {
        XCTAssertEqual(saturday.time, "20:00–21:00")
        XCTAssertEqual(saturday.end.timeIntervalSince(saturday.start), 3600)
        XCTAssertTrue(saturday.canRemind(at: saturday.starts - 600_001))
        XCTAssertFalse(saturday.canRemind(at: saturday.starts - 600_000))
        let request = EveningReminder.request(for: saturday, title: "英雄聯盟")
        let trigger = try XCTUnwrap(request.trigger as? UNCalendarNotificationTrigger)
        XCTAssertEqual(request.identifier, EveningReminder.identifier)
        XCTAssertEqual(request.content.userInfo["tab"] as? String, "evening")
        XCTAssertEqual(request.content.userInfo["booking"] as? String, saturday.id)
        XCTAssertFalse(trigger.repeats)
        let date = trigger.dateComponents
        XCTAssertEqual(date.timeZone?.identifier, "Asia/Hong_Kong")
        XCTAssertEqual(date.day, 26)
        XCTAssertEqual(date.hour, 19)
        XCTAssertEqual(date.minute, 50)
        XCTAssertEqual(date.date, saturday.start.addingTimeInterval(-600))
    }
}
