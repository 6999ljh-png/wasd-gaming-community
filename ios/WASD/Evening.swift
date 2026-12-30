import SwiftUI
import EventKit
import EventKitUI
import UserNotifications

// Worker timestamps are milliseconds. Slots come from the server, including
// the 23:00 rollover and the extra Saturday choices offered on weekdays.
struct EveningBooking: Decodable, Equatable, Identifiable {
    let game: String
    let starts: Int64
    var id: String { "\(game):\(starts)" }
    var start: Date { Date(timeIntervalSince1970: Double(starts) / 1000) }
    var end: Date { start.addingTimeInterval(3600) }
    var reminder: Date { start.addingTimeInterval(-600) }
    func canRemind(at now: Int64) -> Bool { starts - 600_000 > now }

    static let zone = TimeZone(identifier: "Asia/Hong_Kong") ?? TimeZone(secondsFromGMT: 28800)!
    private static func formatter(_ pattern: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "zh_HK")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = zone
        formatter.dateFormat = pattern
        return formatter
    }
    private static let dayFormat = formatter("M月d日 EEEE")
    private static let timeFormat = formatter("HH:mm")
    var day: String { Self.dayFormat.string(from: start) }
    var time: String { Self.timeFormat.string(from: start) + "–" + Self.timeFormat.string(from: end) }
    var reminderComponents: DateComponents {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = Self.zone
        return calendar.dateComponents([.calendar, .timeZone, .year, .month, .day, .hour, .minute, .second], from: reminder)
    }
}

struct EveningActivity: Decodable {
    struct Count: Decodable {
        let game: String
        let starts: Int64
        let n: Int
    }
    let now: Int64
    let tomorrow: Bool
    let weekend: Bool
    let slots: [Int64]
    let weekendSlots: [Int64]
    let bookings: [Count]
    let mine: EveningBooking?

    func count(_ slot: EveningBooking) -> Int {
        bookings.first { $0.game == slot.game && $0.starts == slot.starts }?.n ?? 0
    }

    func offers(_ start: Int64) -> Bool { slots.contains(start) || weekendSlots.contains(start) }
}

enum EveningReminder {
    static let identifier = "wasd.evening"

    static func clear() {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [identifier])
        center.removeDeliveredNotifications(withIdentifiers: [identifier])
    }

    static func request(for booking: EveningBooking, title: String) -> UNNotificationRequest {
        let content = UNMutableNotificationContent()
        content.title = "還有 10 分鐘開始"
        content.body = "\(title) · 香港時間 \(booking.time)。開啟 WASD，準時回來配對。"
        content.sound = .default
        content.userInfo = ["tab": "evening", "booking": booking.id]
        let trigger = UNCalendarNotificationTrigger(dateMatching: booking.reminderComponents, repeats: false)
        return UNNotificationRequest(identifier: identifier, content: content, trigger: trigger)
    }
}

@MainActor
struct EveningView: View {
    @EnvironmentObject private var app: AppState
    // Keep a visitor's selection through sign-in, but not across account switches.
    @State private var chosenGame: String?
    @State private var chosenStart: Int64?

    var body: some View {
        NavigationStack {
            EveningSchedule(owner: app.userID, chosenGame: $chosenGame, chosenStart: $chosenStart)
                .id(app.userID)
                .navigationTitle("晚間預約")
        }
        .onChange(of: app.userID) { previous, _ in
            if previous != nil {
                chosenGame = nil
                chosenStart = nil
            }
        }
    }
}

@MainActor
private struct EveningSchedule: View {
    @EnvironmentObject private var app: AppState
    @Environment(\.scenePhase) private var phase
    @Environment(\.openURL) private var openURL
    let owner: String?
    @Binding var chosenGame: String?
    @Binding var chosenStart: Int64?

    @State private var data: EveningActivity?
    @State private var busy = false
    @State private var errorText: String?
    @State private var reminding = false
    @State private var reminderIssue: String?
    @State private var calendarCopy: EveningBooking?
    @State private var confirmCancel = false

    private var gameID: String { chosenGame ?? data?.mine?.game ?? app.game.id }
    private var selectedStart: Int64? { chosenStart ?? data?.mine?.starts ?? data?.slots.first }
    private func title(_ booking: EveningBooking) -> String {
        app.games.first { $0.id == booking.game }?.title ?? booking.game
    }

    var body: some View {
        ScrollViewReader { proxy in
            List {
                if let errorText {
                    Section {
                        Label(errorText, systemImage: "exclamationmark.triangle").id("problem")
                        Button("重新載入") { Task { await load() } }.disabled(busy)
                    }
                }
                if let data, let mine = data.mine {
                    reservation(mine, now: data.now)
                }
                gameSelector
                if let data {
                    choices(data)
                } else if errorText == nil {
                    ProgressView("正在載入時段…")
                }
            }
            .onChange(of: data?.mine) { _, mine in
                if mine != nil { proxy.scrollTo("mine", anchor: .top) }
            }
            .onChange(of: errorText) { _, message in
                if message != nil { proxy.scrollTo("problem", anchor: .top) }
            }
        }
        .refreshable { await load() }
        .task(id: phase) {
            guard phase == .active else { return }
            while !Task.isCancelled {
                await load()
                do { try await Task.sleep(for: .seconds(60)) } catch { return }
            }
        }
        .sheet(item: $calendarCopy) { booking in
            CalendarCopy(booking: booking, title: title(booking)).ignoresSafeArea()
        }
    }

    private var gameSelector: some View {
        Section {
            Menu {
                Picker("遊戲", selection: Binding(get: { gameID }, set: { chosenGame = $0 })) {
                    ForEach(app.games) { game in Text(game.title).tag(game.id) }
                }
                .pickerStyle(.inline)
            } label: {
                VStack(alignment: .leading, spacing: 5) {
                    HStack {
                        Label(data?.mine == nil ? "選擇遊戲" : "更改預約", systemImage: "moon.stars.fill")
                            .font(.headline)
                        Spacer()
                        Image(systemName: "chevron.up.chevron.down").font(.body.bold())
                    }
                    .padding(.bottom, 12)
                    Text(app.games.first { $0.id == gameID }?.title ?? gameID).font(.title.bold())
                    Text("每晚 20:00–23:00 · 香港時間").font(.subheadline.monospacedDigit())
                }
                .multilineTextAlignment(.leading)
                .foregroundStyle(.white)
                .padding(20)
                .background {
                    LinearGradient(colors: [Color(red: 0.13, green: 0.13, blue: 0.44),
                                            Color(red: 0.40, green: 0.19, blue: 0.81)],
                                   startPoint: .topLeading, endPoint: .bottomTrailing)
                        .overlay(alignment: .trailing) {
                            Image(systemName: "moon.stars.fill").font(.system(size: 142))
                                .foregroundStyle(.white.opacity(0.08)).accessibilityHidden(true)
                        }
                        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                }
            }
            .menuOrder(.fixed)
            .listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
        }
    }

    private func reservation(_ mine: EveningBooking, now: Int64) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Label(now >= mine.starts ? "時段已開始" : "已預約", systemImage: "calendar.badge.checkmark")
                    .font(.subheadline.weight(.semibold)).foregroundStyle(.tint)
                Text(title(mine)).font(.title2.bold())
                Text("\(mine.day) · \(mine.time)").font(.body.monospacedDigit())
                Text("香港時間").font(.caption).foregroundStyle(.secondary)
            }
            .padding(.vertical, 6)
            .listRowBackground(Color.accentColor.opacity(0.09))
            .id("mine")
            if now >= mine.starts, let game = app.games.first(where: { $0.id == mine.game }) {
                Button {
                    app.game = game
                    app.tab = .match
                } label: {
                    Label("前往配對", systemImage: "person.2.fill")
                }
            } else if mine.canRemind(at: now) {
                Toggle("開始前 10 分鐘提醒我", isOn: Binding(
                    get: { reminding },
                    set: { value in Task { await toggleReminder(value, for: mine) } }
                ))
                .tint(Color.accentColor)
                .disabled(busy || errorText != nil)
            }
            if let reminderIssue {
                Text(reminderIssue).foregroundStyle(.secondary)
                Button("開啟通知設定") {
                    if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
                }
            }
            Button { calendarCopy = mine } label: {
                Label("加入行事曆", systemImage: "calendar.badge.plus")
            }
            Button("取消預約", role: .destructive) { confirmCancel = true }
                .disabled(busy || errorText != nil)
                .confirmationDialog("取消\(title(mine)) \(mine.time) 的預約？", isPresented: $confirmCancel, titleVisibility: .visible) {
                    Button("確定取消預約", role: .destructive) {
                        Task { await save(mine, cancel: true) }
                    }
                    Button("保留預約", role: .cancel) {}
                }
        } footer: {
            Text("配對需要手動開始。提醒只在這部裝置生效。行事曆會另存副本，改期或取消後請自行更新。")
        }
    }

    @ViewBuilder
    private func choices(_ activity: EveningActivity) -> some View {
        times(activity.slots, heading: activity.tomorrow ? "明晚" : "今晚", activity: activity)
        times(activity.weekendSlots, heading: "週末場", activity: activity)

        if let start = selectedStart, activity.offers(start) {
            let choice = EveningBooking(game: gameID, starts: start)
            let same = choice == activity.mine
            Section {
                Button {
                    if owner == nil {
                        chosenGame = choice.game
                        chosenStart = choice.starts
                        app.showLogin = true
                    } else { Task { await save(choice) } }
                } label: {
                    Text(owner == nil ? "登入預約" : same ? "已預約此時段" : activity.mine == nil ? "確認預約" : "確認改約")
                        .font(.headline).frame(maxWidth: .infinity).padding(.vertical, 5)
                }
                .buttonStyle(.borderedProminent)
                .disabled(same || busy || errorText != nil)
                .listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
            } header: {
                Text("\(title(choice)) · \(choice.day) \(choice.time)").textCase(nil)
            } footer: {
                Text("每場一小時，預約人數包括自己。改約會取代原有預約。預約不會自動加入配對，亦不保證有隊友。")
            }
        } else {
            Text("暫時沒有可預約的時段，請稍後重新整理。")
        }
    }

    @ViewBuilder
    private func times(_ slots: [Int64], heading: String, activity: EveningActivity) -> some View {
        if let first = slots.first {
            Section {
                ForEach(slots, id: \.self) { start in
                    let slot = EveningBooking(game: gameID, starts: start)
                    let selected = selectedStart == start
                    Button {
                        chosenStart = start
                    } label: {
                        HStack(spacing: 14) {
                            Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                                .foregroundStyle(selected ? Color.accentColor : Color.secondary)
                                .font(.title3)
                            VStack(alignment: .leading, spacing: 4) {
                                Text(slot.time).font(.headline.monospacedDigit())
                                let status = owner == nil ? "可預約" : "\(activity.count(slot)) 人已預約"
                                Text(start <= activity.now ? "進行中 · " + status : status)
                                    .font(.subheadline).foregroundStyle(.secondary)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
            } header: {
                Text("\(heading) · \(EveningBooking(game: gameID, starts: first).day) · 香港時間")
            }
            .disabled(busy || errorText != nil)
        }
    }

    private func load() async {
        guard !busy, !confirmCancel, owner == app.userID else { return }
        busy = true
        defer { busy = false }
        do {
            let next: EveningActivity = try await API.shared.get("/match/activity")
            guard !Task.isCancelled, owner == app.userID else { return }
            if let start = chosenStart, !next.offers(start) { chosenStart = nil }
            if next.mine != data?.mine { reminderIssue = nil }
            data = next
            errorText = nil
            guard owner != nil else { return }
            let center = UNUserNotificationCenter.current()
            let pending = await center.pendingNotificationRequests().first { $0.identifier == EveningReminder.identifier }
            guard owner == app.userID else { return }
            reminding = false
            if let pending {
                if let mine = next.mine, pending.content.userInfo["booking"] as? String == mine.id {
                    let settings = await center.notificationSettings()
                    reminding = settings.authorizationStatus != .denied
                    reminderIssue = reminding ? nil : "通知已關閉。你仍可將預約加入行事曆。"
                } else {
                    EveningReminder.clear()
                }
            }
        } catch {
            if !Task.isCancelled { errorText = "未能更新時段。請檢查網絡連線後再試。" }
        }
    }

    private func save(_ booking: EveningBooking, cancel: Bool = false) async {
        guard !busy, owner != nil, owner == app.userID, errorText == nil else { return }
        busy = true
        defer { busy = false }
        do {
            let result: EveningActivity = try await API.shared.post("/match/night", [
                "game": booking.game, "starts": booking.starts, "cancel": cancel
            ])
            guard owner == app.userID else { return }
            let preserveReminder = reminding
            data = result
            chosenGame = nil
            chosenStart = nil
            reminding = false
            reminderIssue = nil
            EveningReminder.clear()
            if preserveReminder, let mine = result.mine, mine.canRemind(at: result.now) {
                await scheduleReminder(for: mine, prompt: false)
            }
        } catch let failure as APIError where failure.status == 409 {
            errorText = "時段或預約已有變動，請重新載入再確認。"
        } catch let failure as APIError where failure.status == 401 {
            app.showLogin = true
        } catch {
            errorText = "未能確認預約狀態，請重新載入。\n\(error.localizedDescription)"
        }
    }

    private func toggleReminder(_ value: Bool, for booking: EveningBooking) async {
        guard !busy, owner == app.userID, booking == data?.mine else { return }
        busy = true
        defer { busy = false }
        reminderIssue = nil
        if value {
            await scheduleReminder(for: booking, prompt: true)
        } else {
            EveningReminder.clear()
            reminding = false
        }
    }

    private func scheduleReminder(for booking: EveningBooking, prompt: Bool) async {
        let center = UNUserNotificationCenter.current()
        do {
            let settings = await center.notificationSettings()
            var allowed = settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional
            if settings.authorizationStatus == .notDetermined && prompt {
                allowed = try await center.requestAuthorization(options: [.alert, .sound])
            }
            guard allowed else {
                reminderIssue = "未獲通知權限。預約仍然有效，你也可以加入行事曆。"
                return
            }
            guard owner == app.userID else { return }
            guard booking.reminder > Date() else {
                reminderIssue = "已過提醒時間，請準時回來配對。"
                return
            }
            try await center.add(EveningReminder.request(for: booking, title: title(booking)))
            guard owner == app.userID else { EveningReminder.clear(); return }
            reminding = true
            reminderIssue = nil
        } catch {
            reminderIssue = "未能設定提醒。預約仍然有效，請加入行事曆作後備。"
        }
    }
}

private struct CalendarCopy: UIViewControllerRepresentable {
    let booking: EveningBooking
    let title: String
    @Environment(\.dismiss) private var dismiss

    func makeCoordinator() -> Coordinator { Coordinator(dismiss) }

    func makeUIViewController(context: Context) -> EKEventEditViewController {
        // On iOS 17 the system editor handles saving. WASD never reads the user's calendars.
        let store = EKEventStore()
        let controller = EKEventEditViewController()
        let event = EKEvent(eventStore: store)
        event.title = "WASD · " + title
        event.timeZone = EveningBooking.zone
        event.startDate = booking.start
        event.endDate = booking.end
        event.notes = "香港時間 \(booking.time)，請開啟 WASD 手動配對。改期或取消後請自行更新行事曆。"
        controller.eventStore = store
        controller.event = event
        controller.editViewDelegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: EKEventEditViewController, context: Context) {}

    final class Coordinator: NSObject, EKEventEditViewDelegate {
        let dismiss: DismissAction
        init(_ dismiss: DismissAction) { self.dismiss = dismiss }
        func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) {
            dismiss()
        }
    }
}
