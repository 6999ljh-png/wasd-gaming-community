import SwiftUI
import UIKit

// Intentionally omit messages, avatars and history. A ticket is only ever
// recovered from the signed-in account, never from another local session.
struct MatchSnapshot: Decodable {
    enum Status: String, Decodable { case idle, searching, found }

    struct Opponent: Decodable {
        let id: String
        let name: String
        let mic: Bool
        let ready: Bool
        let region: String?
        fileprivate let gameTag: String?
    }

    let status: Status
    let ticketId: String?
    let matchId: String?
    let game: String?
    let mode: String?
    let region: String?
    let mic: Bool?
    let ready: Bool?
    let opponent: Opponent?
    let watchUntil: Int64?
    let serverTime: Double?
    let startedAt: String?
    let readyUntil: String?
    let completed: Bool?

    var bothReady: Bool {
        status == .found && ready == true && opponent?.ready == true
    }

    var sharedID: String? {
        guard bothReady, let tag = opponent?.gameTag?.trimmingCharacters(in: .whitespacesAndNewlines),
              !tag.isEmpty else { return nil }
        return tag
    }

    func belongs(to ticket: String) -> Bool {
        guard status != .idle, ticketId == ticket, game?.isEmpty == false else { return false }
        return status == .searching || (matchId?.isEmpty == false && opponent != nil && ready != nil)
    }

    // The server's deadline still applies if the phone's clock is inaccurate.
    func localDate(_ value: String?, receivedAt: Date) -> Date? {
        guard let value else { return nil }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = parser.date(from: value) else { return nil }
        guard let serverTime else { return date }
        return receivedAt.addingTimeInterval(date.timeIntervalSince1970 - serverTime / 1000)
    }
}

private struct MatchUpdates: Decodable {
    struct Party: Decodable {
        struct Seat: Decodable { let ticketId: String }
        let current: Seat?
    }
    let party: Party
}

private enum MatchRegion: String, CaseIterable {
    case any, asia, cn, na, eu, oce

    var title: String {
        switch self {
        case .any: return "不限地區"
        case .asia: return "亞洲"
        case .cn: return "中國內地"
        case .na: return "北美洲"
        case .eu: return "歐洲"
        case .oce: return "大洋洲"
        }
    }
}

private enum MatchAction: String {
    case join, ready, wake, leave, report, block
}

@MainActor
final class MatchStore: ObservableObject {
    @Published fileprivate private(set) var ticket: String?
    @Published fileprivate private(set) var snapshot: MatchSnapshot?
    @Published fileprivate private(set) var pending: MatchAction?
    @Published fileprivate private(set) var notice = ""
    @Published fileprivate private(set) var reconnecting = false
    @Published fileprivate private(set) var restoring = false
    fileprivate private(set) var started: Date?
    fileprivate private(set) var deadline: Date?
    private var owner: String?
    private var revision = 0

    var active: Bool { ticket != nil }
    var needsConfirmation: Bool {
        snapshot?.status == .found && snapshot?.ready == false && !reconnecting
    }

    func reset() {
        owner = nil
        finish("")
    }

    private func finish(_ message: String) {
        revision += 1
        ticket = nil
        snapshot = nil
        pending = nil
        started = nil
        deadline = nil
        restoring = false
        reconnecting = false
        notice = message
    }

    private func accept(_ value: MatchSnapshot) throws {
        if value.status == .idle {
            finish(value.completed == true ? "今次組隊已結束。" : "配對已結束。你可以重新尋找隊友。")
            return
        }
        guard let ticket, value.belongs(to: ticket) else {
            throw URLError(.badServerResponse)
        }
        let now = Date()
        started = value.localDate(value.startedAt, receivedAt: now)
        deadline = value.localDate(value.readyUntil, receivedAt: now)
        snapshot = value
        reconnecting = false
    }

    // The authenticated updates endpoint can recover a join whose response
    // was lost. Looking up a seat never submits a new join or a ready action.
    private func recover() async {
        let request = revision
        restoring = true
        defer { if revision == request { restoring = false } }
        do {
            let result: MatchUpdates = try await API.shared.get("/updates")
            guard !Task.isCancelled, request == revision else { return }
            if let id = result.party.current?.ticketId, UUID(uuidString: id) != nil {
                ticket = id
                notice = ""
            }
            reconnecting = false
        } catch {
            guard !Task.isCancelled, request == revision else { return }
            reconnecting = true
        }
    }

    // Run at the TabView level, not just while this tab is selected. A seat
    // expires after 45 seconds without a heartbeat. Never poll in background.
    fileprivate func monitor(userID: String?, foreground: Bool) async {
        guard !Task.isCancelled else { return }
        if owner != userID {
            reset()
            owner = userID
        }
        guard userID != nil, foreground else {
            snapshot = nil
            return
        }
        while !Task.isCancelled && owner == userID {
            if let id = ticket {
                let request = revision
                if pending == nil {
                    do {
                        let state: MatchSnapshot = try await API.shared.get("/match/status?ticketId=" + id)
                        guard !Task.isCancelled else { return }
                        if revision == request { try accept(state) }
                    } catch {
                        guard !Task.isCancelled else { return }
                        if revision == request { reconnecting = true }
                    }
                }
            } else {
                await recover()
                if !reconnecting { return }
            }
            let seconds: Double = reconnecting ? 6 : (snapshot?.bothReady == true || snapshot?.watchUntil != nil ? 10 : 2.5)
            do { try await Task.sleep(for: .seconds(seconds)) } catch { return }
        }
    }

    fileprivate func join(game: String, competitive: Bool, region: MatchRegion, mic: Bool) async {
        guard owner != nil, !active, !restoring, pending == nil else { return }
        ticket = UUID().uuidString.lowercased()
        await perform(.join, fields: [
            "game": game, "mode": competitive ? "competitive" : "casual",
            "region": region.rawValue, "mic": mic, "listed": false
        ])
    }

    fileprivate func perform(_ action: MatchAction, fields: [String: Any] = [:]) async {
        guard let ticket, pending == nil || (pending == .join && action == .leave) else { return }
        var body = fields
        body["ticketId"] = ticket
        if action == .ready {
            guard let id = snapshot?.matchId, snapshot?.ready == false,
                  let deadline, deadline > Date() else { return }
            body["matchId"] = id
            body["remember"] = false
        }
        if action == .wake {
            guard let until = snapshot?.watchUntil else { return }
            body["watchUntil"] = until
        }
        // Ignore any older heartbeat or join completion that races this write.
        revision += 1
        let request = revision
        pending = action
        notice = ""
        defer { if revision == request { pending = nil } }
        do {
            switch action {
            case .block, .report:
                guard let peer = snapshot?.opponent?.id else { return }
                if action == .block {
                    try await API.shared.send("/blocks", ["peer": peer])
                    guard revision == request else { return }
                    finish("已封鎖這位玩家，配對已結束。")
                } else {
                    try await API.shared.send("/reports", fields.merging(["kind": "player", "target": peer]) { _, value in value })
                    guard revision == request else { return }
                    notice = "已收到你的檢舉，對方不會收到通知。"
                }
            default:
                let result: MatchSnapshot = try await API.shared.post("/match/" + action.rawValue, body)
                guard revision == request else { return }
                if action == .leave {
                    guard result.status == .idle else { throw URLError(.badServerResponse) }
                    finish(snapshot?.status == .found ? "已離開組隊。" : "已取消配對。")
                } else {
                    try accept(result)
                }
            }
        } catch {
            guard revision == request else { return }
            let code = (error as? APIError)?.status
            if code == 401 {
                finish("登入已過期，請重新登入。")
            } else if action == .join, let code, (400...499).contains(code) {
                finish(code == 409 ? "已有配對、隊伍或邀請進行中，請先處理。" : error.localizedDescription)
            } else if action == .join {
                // A transport failure is not proof the server rejected a join.
                reconnecting = true
            } else if action == .leave {
                notice = "未能確認已離開，請再試。"
            } else if action == .report && code == 409 {
                notice = "你的檢舉正在審核中。"
            } else if action == .ready && code == 423 {
                notice = "目前無法分享遊戲 ID。你可以留空後再確認。"
            } else {
                notice = error.localizedDescription
            }
        }
    }
}

private struct MatchSession: ViewModifier {
    struct Key: Equatable {
        let user: String?
        let foreground: Bool
        let ticket: String?
    }

    @EnvironmentObject private var app: AppState
    @EnvironmentObject private var match: MatchStore
    @Environment(\.scenePhase) private var phase

    func body(content: Content) -> some View {
        let key = Key(user: app.userID, foreground: phase == .active, ticket: match.ticket)
        content.task(id: key) {
            await match.monitor(userID: key.user, foreground: key.foreground)
        }
    }
}

extension View {
    func matchSession() -> some View { modifier(MatchSession()) }
}

struct MatchView: View {
    @EnvironmentObject private var app: AppState
    @EnvironmentObject private var match: MatchStore
    @Environment(\.scenePhase) private var phase
    @State private var showGames = false
    @State private var confirmJoin = false
    @State private var competitive = false
    @State private var region = MatchRegion.any
    @State private var mic = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if !match.notice.isEmpty {
                        Label(match.notice, systemImage: "info.circle.fill")
                            .font(.callout).foregroundStyle(.secondary)
                    }
                    if match.reconnecting {
                        HStack {
                            ProgressView()
                            Text("暫時未能連線，正在重新同步配對狀態…").font(.callout)
                        }
                    }
                    if app.userID != nil && match.active {
                        activeMatch
                    } else {
                        setup
                    }
                }
                .padding(20)
                .frame(maxWidth: 640)
                .frame(maxWidth: .infinity)
            }
            .background(Color(uiColor: .systemGroupedBackground))
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("隨機配對")
            .sheet(isPresented: $showGames) { GamePicker() }
            .onChange(of: app.userID) { _, _ in confirmJoin = false }
        }
    }

    @ViewBuilder private var setup: some View {
        Button { showGames = true } label: {
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    Label("今次玩咩？", systemImage: "gamecontroller.fill").font(.headline)
                    Spacer()
                    Image(systemName: "chevron.up.chevron.down").font(.body.bold())
                }
                VStack(alignment: .leading, spacing: 5) {
                    Text(app.game.title).font(.title.bold())
                    Text(app.game.en == app.game.title ? app.game.genre : app.game.en)
                        .font(.subheadline).foregroundStyle(.white.opacity(0.9))
                }
            }
            .multilineTextAlignment(.leading)
            .padding(22)
            .foregroundStyle(.white)
            .background {
                LinearGradient(colors: [Color(red: 0.24, green: 0.10, blue: 0.57),
                                        Color(red: 0.44, green: 0.19, blue: 0.86)],
                               startPoint: .topLeading, endPoint: .bottomTrailing)
                    .overlay(alignment: .trailing) {
                        Image(systemName: "bolt.fill")
                            .font(.system(size: 180, weight: .black))
                            .foregroundStyle(.white.opacity(0.09))
                            .rotationEffect(.degrees(10))
                            .offset(x: 12, y: 21)
                            .accessibilityHidden(true)
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("選擇遊戲")
        .accessibilityValue(app.game.title)

        VStack(spacing: 12) {
            LabeledContent {
                Picker("遊戲模式", selection: $competitive) {
                    Text("休閒").tag(false)
                    Text("競技").tag(true)
                }.labelsHidden().frame(minHeight: 44)
            } label: { Label("遊戲模式", systemImage: "flag.checkered") }
            Divider()
            LabeledContent {
                Picker("伺服器", selection: $region) {
                    ForEach(MatchRegion.allCases, id: \.rawValue) { region in
                        Text(region.title).tag(region)
                    }
                }.labelsHidden().frame(minHeight: 44)
            } label: { Label("伺服器", systemImage: "globe") }
            Divider()
            Toggle(isOn: $mic) {
                Label("願意在遊戲內開咪", systemImage: mic ? "mic.fill" : "mic.slash")
            }
        }
        .pickerStyle(.menu)
        .tint(.accentColor)
        .matchCard()

        VStack(alignment: .leading, spacing: 12) {
            Button {
                if app.userID == nil { app.showLogin = true }
                else { confirmJoin = true }
            } label: {
                if app.restoring || match.restoring {
                    ProgressView().tint(.white).frame(maxWidth: .infinity)
                } else {
                    Label(app.userID == nil ? "登入後配對" : "開始隨機配對", systemImage: "bolt.fill")
                        .font(.headline).frame(maxWidth: .infinity)
                }
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(app.restoring || match.restoring || match.reconnecting)
            .confirmationDialog("加入「" + app.game.title + "」的配對？", isPresented: $confirmJoin, titleVisibility: .visible) {
                Button("確認加入") {
                    Task { await match.join(game: app.game.id, competitive: competitive, region: region, mic: mic) }
                }
                Button("取消", role: .cancel) {}
            } message: {
                Text("加入後會取消尚未回覆的組隊邀請。配對期間請保持 WASD 在前景運行。")
            }
            Label("雙方確認後才會分享遊戲 ID。開咪偏好不會啟動手機的咪高峰。", systemImage: "lock.shield")
                .font(.footnote).foregroundStyle(.secondary)
        }
    }

    @ViewBuilder private var activeMatch: some View {
        if let state = match.snapshot, phase == .active {
            let title = app.games.first { $0.id == state.game }?.title ?? state.game ?? ""
            let regionName = MatchRegion(rawValue: state.region ?? "")?.title ?? "不限地區"
            VStack(alignment: .leading, spacing: 5) {
                Text(title).font(.title2.bold())
                Text([state.mode == "competitive" ? "競技" : "休閒", regionName,
                      state.mic == true ? "開咪" : "不開咪"].joined(separator: " · "))
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            if let opponent = state.opponent, state.status == .found {
                MatchRoom(state: state, opponent: opponent).id(state.matchId)
            } else if state.watchUntil != nil {
                VStack(alignment: .leading, spacing: 14) {
                    Label("配對已暫停", systemImage: "pause.circle").font(.headline)
                    Text("你已在網頁設定候補提醒。恢復後，系統會繼續為你尋找隊友。")
                    Button("恢復配對") { Task { await match.perform(.wake) } }
                        .buttonStyle(.borderedProminent)
                        .disabled(match.pending != nil)
                }
                .matchCard()
            } else {
                VStack(spacing: 16) {
                    ProgressView().controlSize(.large).tint(.accentColor)
                    Text("正在尋找隊友").font(.title3.bold())
                    if let start = match.started {
                        Text(start, style: .timer)
                            .font(.system(.largeTitle, design: .rounded).weight(.bold))
                            .monospacedDigit()
                            .foregroundStyle(Color.accentColor)
                            .accessibilityLabel("已等候時間")
                    }
                    Text("請保持 WASD 在前景運行。如果等得太久，可以取消配對後轉換遊戲或伺服器。")
                        .font(.callout).foregroundStyle(.secondary)
                }
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .matchCard()
            }
        } else {
            ProgressView(match.pending == .join ? "正在加入配對…" : "正在取得配對狀態…")
                .frame(maxWidth: .infinity).padding(.vertical, 28)
        }
        Button(role: .destructive) {
            Task { await match.perform(.leave) }
        } label: {
            Text(match.pending == .leave ? "正在離開…" : (match.snapshot?.status == .found ? "離開組隊" : "取消配對"))
                .frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .controlSize(.large)
        .disabled(match.pending != nil && match.pending != .join)
    }
}

private extension View {
    func matchCard() -> some View {
        padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(uiColor: .secondarySystemGroupedBackground),
                        in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}

private struct MatchRoom: View {
    @EnvironmentObject private var match: MatchStore
    let state: MatchSnapshot
    let opponent: MatchSnapshot.Opponent
    @State private var tag = ""
    @State private var copied = false
    @State private var report = false
    @State private var block = false

    private var trimmed: String { tag.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Label(state.bothReady ? "組隊成功" : "找到隊友", systemImage: "person.2.fill")
                .font(.headline).foregroundStyle(Color.accentColor)
            Text(opponent.name).font(.title2.bold())
            Label(opponent.mic ? "願意開咪" : "不開咪", systemImage: opponent.mic ? "mic.fill" : "mic.slash")
            Label(opponent.ready ? "對方已確認" : "等候對方確認",
                  systemImage: opponent.ready ? "checkmark.circle.fill" : "clock")
            Divider()
            if state.bothReady {
                if let sharedID = state.sharedID, !match.reconnecting {
                    Text("隊友的遊戲 ID").font(.subheadline).foregroundStyle(.secondary)
                    Text(sharedID).font(.title3.monospaced()).privacySensitive()
                    Button {
                        UIPasteboard.general.setItems([["public.utf8-plain-text": sharedID]],
                            options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(120)])
                        copied = true
                    } label: {
                        Label(copied ? "已複製" : "複製遊戲 ID", systemImage: copied ? "checkmark" : "doc.on.doc")
                    }
                    .buttonStyle(.bordered)
                    Text("請在遊戲內加入隊友。離開組隊後，這裏不會保留對方的遊戲 ID。")
                        .font(.footnote).foregroundStyle(.secondary)
                } else if !match.reconnecting {
                    Text("隊友沒有提供遊戲 ID。")
                }
            } else {
                readyForm
            }
        }
        .matchCard()

        HStack(spacing: 20) {
            Button { report = true } label: { Label("檢舉", systemImage: "flag") }
                .confirmationDialog("選擇原因並送出檢舉", isPresented: $report, titleVisibility: .visible) {
                    reportOption("辱罵或騷擾", code: "abuse")
                    reportOption("廣告或洗版", code: "spam")
                    reportOption("詐騙或冒認他人", code: "fraud")
                    reportOption("洩露私隱", code: "privacy")
                    reportOption("不當內容", code: "unsafe")
                    reportOption("其他", code: "other")
                    Button("取消", role: .cancel) {}
                }
            Button(role: .destructive) { block = true } label: { Label("封鎖", systemImage: "nosign") }
                .confirmationDialog("封鎖這位玩家？", isPresented: $block, titleVisibility: .visible) {
                    Button("確認封鎖", role: .destructive) { Task { await match.perform(.block) } }
                    Button("取消", role: .cancel) {}
                } message: {
                    Text("封鎖會結束配對、解除好友關係，並阻止對方傳送私訊及再次配對。")
                }
        }
        .buttonStyle(.bordered)
        .controlSize(.large)
        .disabled(match.pending != nil)
        .frame(maxWidth: .infinity)
    }

    private func reportOption(_ title: String, code: String) -> some View {
        Button(title) { Task { await match.perform(.report, fields: ["reason": code]) } }
    }

    @ViewBuilder private var readyForm: some View {
        if state.ready == true {
            Label("你已確認，正在等候隊友。", systemImage: "checkmark.circle")
        } else {
            TextField("你的遊戲 ID（選填）", text: $tag)
                .textFieldStyle(.roundedBorder)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .privacySensitive()
                .disabled(match.pending != nil)
            Text(trimmed.utf16.count > 64 ? "遊戲 ID 長度不可超過 64 個字元。" : "雙方確認後，隊友才會看到你的遊戲 ID。請勿輸入密碼或聯絡資料。")
                .font(.footnote).foregroundStyle(.secondary)
        }
        if let deadline = match.deadline {
            TimelineView(.periodic(from: .now, by: 1)) { context in
                let left = max(0, Int(ceil(deadline.timeIntervalSince(context.date))))
                VStack(alignment: .leading, spacing: 12) {
                    Text(left > 0 ? "確認時限尚餘 " + String(left) + " 秒" : "確認時間已過，正在更新…")
                        .font(.callout.monospacedDigit()).foregroundStyle(.secondary)
                    if state.ready != true {
                        Button {
                            Task { await match.perform(.ready, fields: ["gameTag": trimmed]) }
                        } label: {
                            Text(trimmed.isEmpty ? "確認，不提供 ID" : "確認並分享 ID")
                                .font(.headline).frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.large)
                        .disabled(left == 0 || match.pending != nil || match.reconnecting || trimmed.utf16.count > 64)
                    }
                }
            }
        }
    }
}
