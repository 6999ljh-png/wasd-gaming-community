import SwiftUI
import UserNotifications

struct Game: Identifiable, Hashable, Decodable {
    let id: String
    let title: String
    let en: String
    let genre: String

    static let catalogue: [Game] = {
        guard let url = Bundle.main.url(forResource: "games", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let games = try? JSONDecoder().decode([Game].self, from: data), !games.isEmpty
        else { return [Game(id: "lol", title: "英雄聯盟", en: "League of Legends", genre: "MOBA")] }
        return games
    }()

    var invite: URL {
        var parts = URLComponents(url: API.origin, resolvingAgainstBaseURL: false)!
        parts.queryItems = [URLQueryItem(name: "game", value: id), URLQueryItem(name: "mode", value: "casual")]
        return parts.url!
    }
}

struct Member: Decodable {
    let id: String
    let name: String
    let wasdNumber: String?
}

enum AppTab: Hashable { case match, evening, account }

@MainActor
final class AppState: ObservableObject {
    let games = Game.catalogue
    @Published var game = Game.catalogue[0]
    @Published var tab: AppTab = .match
    @Published var showLogin = false
    @Published private(set) var user: Member?
    @Published var restoring = true
    @Published var restorationFailed = false
    private var generation = 0
    var userID: String? { user?.id }

    func refreshUser() async throws {
        struct Profile: Decodable { let user: Member }
        let stamp = generation
        let profile: Profile = try await API.shared.get("/auth/user")
        guard stamp == generation else { throw CancellationError() }
        user = profile.user
        restorationFailed = false
    }

    func restore() async {
        struct Session: Decodable { let id: String? }
        restoring = true
        defer { restoring = false }
        let stamp = generation
        do {
            let session: Session = try await API.shared.get("/session")
            guard stamp == generation else { return }
            if session.id != nil { try await refreshUser() }
            else { clearSession() }
            restorationFailed = false
        } catch {
            if stamp == generation { restorationFailed = true }
        }
    }

    func clearSession() {
        generation += 1
        user = nil
        game = games[0]
        API.shared.forgetSession()
        EveningReminder.clear()
    }
}

private final class ReminderDelegate: NSObject, UNUserNotificationCenterDelegate {
    var openBooking: (() -> Void)?
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        if response.notification.request.identifier == "wasd.evening" {
            DispatchQueue.main.async { self.openBooking?() }
        }
        completionHandler()
    }
}

@main
struct WASDApp: App {
    @StateObject private var app: AppState
    @StateObject private var match = MatchStore()
    @Environment(\.scenePhase) private var phase
    private let notifications = ReminderDelegate()

    init() {
        let state = AppState()
        _app = StateObject(wrappedValue: state)
        notifications.openBooking = { [weak state] in state?.tab = .evening }
        UNUserNotificationCenter.current().delegate = notifications
        API.shared.unauthorized = { [weak state] in
            if state?.userID != nil { state?.clearSession() }
        }
    }

    var body: some Scene {
        WindowGroup {
            TabView(selection: $app.tab) {
                MatchView().tag(AppTab.match).tabItem { Label("配對", systemImage: "bolt.fill") }.badge(match.needsConfirmation ? 1 : 0)
                EveningView().tag(AppTab.evening).tabItem { Label("晚間場", systemImage: "calendar") }
                AccountView().tag(AppTab.account).tabItem { Label("我的", systemImage: "person.crop.circle") }
            }
            .matchSession()
            .sheet(isPresented: $app.showLogin) { LoginView() }
            .environmentObject(app)
            .environmentObject(match)
            .task { await app.restore() }
            .onChange(of: app.userID) { old, new in
                if old != nil && old != new { match.reset() }
            }
            .overlay {
                if phase == .background { Color(uiColor: .systemBackground).ignoresSafeArea() }
            }
        }
    }
}

struct GamePicker: View {
    @EnvironmentObject var app: AppState
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    private var relevant: [Game] {
        let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !search.isEmpty else { return app.games }
        return app.games.filter {
            [$0.title, $0.id, $0.en, $0.genre].contains { $0.localizedCaseInsensitiveContains(search) }
        }
    }
    var body: some View {
        NavigationStack {
            List(relevant) { game in
                Button {
                    app.game = game
                    dismiss()
                } label: {
                    HStack(spacing: 14) {
                        Text(String(game.id.prefix(3)).uppercased())
                            .font(.system(.caption, design: .rounded, weight: .heavy))
                            .frame(width: 46, height: 46)
                            .foregroundStyle(Color.accentColor)
                            .background(Color.accentColor.opacity(0.1), in: RoundedRectangle(cornerRadius: 13))
                        VStack(alignment: .leading, spacing: 3) {
                            Text(game.title).fontWeight(.semibold)
                            Text(game.title == game.en ? game.genre : game.en)
                                .font(.subheadline).foregroundStyle(.secondary)
                        }.multilineTextAlignment(.leading)
                        Spacer()
                        if app.game == game {
                            Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.accentColor)
                        }
                    }.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(app.game == game ? .isSelected : [])
            }
            .overlay { if relevant.isEmpty { ContentUnavailableView.search(text: query) } }
            .searchable(text: $query, prompt: "遊戲名稱、英文或簡稱")
            .navigationTitle("選擇遊戲")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } } }
        }
    }
}
