import SwiftUI

struct AccountView: View {
    @EnvironmentObject private var app: AppState
    @EnvironmentObject private var match: MatchStore
    @State private var signingOut = false
    @State private var askLogout = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if let user = app.user {
                        Label(user.name, systemImage: "person.crop.circle.fill")
                            .font(.title2.weight(.bold))
                        if let number = user.wasdNumber {
                            LabeledContent("WASD 號碼", value: number)
                                .textSelection(.enabled)
                        }
                    } else if app.restoring {
                        ProgressView("正在檢查登入狀態…")
                    } else {
                        if app.restorationFailed {
                            Button("未能取得帳戶，重新連線") { Task { await app.restore() } }
                        }
                        Button { app.showLogin = true } label: {
                            Label("登入或建立帳戶", systemImage: "person.crop.circle.badge.plus")
                        }
                    }
                } footer: {
                    if app.user == nil { Text("使用 WASD 登入名稱及密碼，與網頁版共用帳戶及配對資料。") }
                }
                Section("約朋友一起玩") {
                    ShareLink(item: app.game.invite, message: Text("一起玩《\(app.game.title)》？在 WASD 選擇遊戲並開始配對。")) {
                        Label("分享「\(app.game.title)」配對連結", systemImage: "square.and.arrow.up")
                    }
                    Text("連結會在瀏覽器開啟這款遊戲的配對選項，不包括你的遊戲 ID，亦不會預留隊友。")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                Section("安全與支援") {
                    if app.user != nil {
                        NavigationLink { BlockedView() } label: {
                            Label("已封鎖玩家", systemImage: "hand.raised")
                        }
                    }
                    NavigationLink { PrivacyView() } label: {
                        Label("私隱與社群守則", systemImage: "lock.shield")
                    }
                    NavigationLink { HelpView() } label: {
                        Label("使用說明", systemImage: "questionmark.circle")
                    }
                }
                if app.user != nil {
                    Section {
                        Button("登出") { askLogout = true }
                            .disabled(signingOut)
                        NavigationLink { RemoveAccountView() } label: {
                            Text("刪除帳戶").foregroundStyle(.red)
                        }.disabled(signingOut)
                    } footer: {
                        if let error { Text(error) }
                    }
                }
            }
            .navigationTitle("我的")
            .alert("要登出這部 iPhone 嗎？", isPresented: $askLogout) {
                Button("取消", role: .cancel) {}
                Button("登出", role: .destructive) {
                    signingOut = true
                    Task {
                        do {
                            try await API.shared.send("/session/logout", [:])
                            app.clearSession()
                            error = nil
                        } catch { self.error = "未能完成登出，請連線後再試。" }
                        signingOut = false
                    }
                }
            } message: {
                Text(match.active ? "這不會立即結束目前的配對。要離開配對，請先返回配對頁。"
                     : "本機的晚間場提醒將會移除，伺服器上的預約仍會保留。")
            }
        }
    }
}

private struct RemoveAccountView: View {
    @EnvironmentObject private var app: AppState
    @State private var password = ""
    @State private var busy = false
    @State private var ask = false
    @State private var error: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Form {
            Section("此操作無法復原") {
                Text("刪除後，網頁和 App 上的同一個 WASD 帳戶將無法再使用，並會結束目前的配對。若只想離開這部裝置，請使用登出。")
                SecureField("輸入 WASD 密碼", text: $password).textContentType(.password)
            }
            if let error { Text(error).foregroundStyle(.red) }
            Button("永久刪除帳戶", role: .destructive) { ask = true }
                .disabled(busy || password.isEmpty || app.userID == nil)
        }
        .navigationTitle("刪除帳戶")
        .alert("確認永久刪除帳戶？", isPresented: $ask) {
            Button("取消", role: .cancel) {}
            Button("確認刪除", role: .destructive) {
                guard let id = app.userID else { return }
                let credential = password
                password = ""
                busy = true
                Task {
                    defer { busy = false }
                    do {
                        try await API.shared.send("/account", ["confirm": id, "password": credential], method: "DELETE")
                        app.clearSession()
                        dismiss()
                    } catch {
                        self.error = (error as? APIError)?.status == 403 ? "密碼不正確，請重試。" : error.localizedDescription
                    }
                }
            }
        } message: { Text("帳戶及相關資料將被移除。") }
        .navigationBarBackButtonHidden(busy)
    }
}

private struct BlockedView: View {
    private struct Block: Decodable, Identifiable { let id: String; let name: String }
    private struct Response: Decodable { let blocked: [Block] }
    @State private var rows = [Block]()
    @State private var busy = false
    @State private var alert: String?
    @State private var candidate: Block?

    var body: some View {
        List {
            if busy { ProgressView("更新中…") }
            if let alert {
                Text(alert)
                Button("重試") { Task { await reload() } }
            } else if !busy && rows.isEmpty {
                Text("沒有已封鎖的玩家。")
            }
            ForEach(rows) { row in
                Button("解除封鎖 · " + row.name) { candidate = row }.disabled(busy)
            }
        }
        .navigationTitle("已封鎖玩家")
        .task { await reload() }
        .alert(item: $candidate) { row in
            Alert(title: Text("解除封鎖「\(row.name)」？"),
                  primaryButton: .cancel(Text("取消")),
                  secondaryButton: .default(Text("解除封鎖")) {
                guard UUID(uuidString: row.id) != nil else { return }
                busy = true
                Task {
                    defer { busy = false }
                    do {
                        try await API.shared.send("/blocks/" + row.id, [:], method: "DELETE")
                        rows.removeAll { $0.id == row.id }
                    } catch { alert = error.localizedDescription }
                }
            })
        }
    }

    private func reload() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            let result: Response = try await API.shared.get("/friends")
            rows = result.blocked
            alert = nil
        } catch { alert = error.localizedDescription }
    }
}

struct PrivacyView: View {
    var body: some View {
        List {
            Section("帳戶與安全") {
                Text("WASD 透過加密連線處理登入名稱、密碼、暱稱、WASD 號碼及登入狀態。伺服器需要連線和驗證資料防止濫用。Cloudflare 提供網站、資料儲存和安全驗證服務。")
                Link("Cloudflare 私隱政策", destination: URL(string: "https://www.cloudflare.com/privacypolicy/")!)
            }
            Section("配對與預約") {
                Text("伺服器會處理你選擇的遊戲、時段、地區、語音偏好及配對狀態。配對後對方會看到暱稱和偏好。只有雙方都確認準備後，才會互相顯示本局填寫的遊戲 ID。請勿輸入真實姓名、電話或密碼。")
                Text("配對統計用於改善服務。預約只登記意向。本機通知可以在 iPhone 設定關閉。手動加入日曆的行程，請自行在日曆管理。")
            }
            Section("尊重隊友") {
                Text("禁止騷擾、欺凌、色情、詐騙、冒充他人及公開他人資料。遇到不當行為，請在配對頁封鎖或檢舉。檢舉會提交相關資料，以供管理員跟進。")
            }
            Section("管理資料") {
                Text("你可以在「我的」登出、管理封鎖名單或刪除帳戶。刪除會同時影響網頁版。為保障安全、防止重用號碼或符合法律要求，部分必要記錄可能仍會保留。")
                Link("WASD 網頁版 · 私隱與安全", destination: URL(string: "/#/privacy", relativeTo: API.origin)!.absoluteURL)
            }
        }
        .navigationTitle("私隱與社群守則")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct HelpView: View {
    var body: some View {
        List {
            Section("怎樣找到隊友？") {
                Text("選好遊戲和偏好後，登入並開始配對。配對期間請保持 App 開啟。找到隊友後，確認雙方都準備好，再到遊戲內加好友。")
            }
            Section("一直找不到人？") {
                Text("試試「晚間場」，相約大家在香港時間同一時段上線。到時仍需自己開始配對。")
            }
            Section("忘記密碼或只用第三方登入？") {
                Text("請前往網頁版的登入畫面選擇忘記密碼，或先在網頁版的帳戶安全中心設定 WASD 密碼。")
                Link("開啟 WASD 網頁版", destination: API.origin)
            }
        }
        .navigationTitle("使用說明")
    }
}
