import SwiftUI
import WebKit

enum LoginStep: String {
    case login, signup, second

    func needsChallenge(requested: Bool) -> Bool {
        self == .signup || (self == .login && requested)
    }

    var title: String {
        switch self {
        case .login: return "登入 WASD"
        case .signup: return "建立 WASD 帳戶"
        case .second: return "雙重驗證"
        }
    }
}

struct LoginFields {
    var username = ""
    var nickname = ""
    var password = ""
    var confirmation = ""
    var remember = true
    var code = ""
    var recovery = false

    private var account: String { username.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var displayName: String { nickname.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var factor: String { code.filter { !$0.isWhitespace && $0 != "-" } }

    func validationError(for step: LoginStep) -> String? {
        if step == .second {
            let pattern = recovery ? "^[A-Fa-f0-9]{24}$" : "^[0-9]{6}$"
            guard factor.range(of: pattern, options: .regularExpression) != nil else {
                return recovery ? "請輸入 24 位復原碼。" : "請輸入 6 位數字驗證碼。"
            }
            return nil
        }
        guard !account.isEmpty, account.utf16.count <= 254 else { return "請輸入 WASD 登入名稱。" }
        if step == .signup {
            guard account.range(of: "^[A-Za-z0-9_]{3,40}$", options: .regularExpression) != nil else {
                return "登入名稱只可使用 3 至 40 個英文字母、數字或底線。"
            }
            guard (1...24).contains(displayName.utf16.count) else { return "請輸入不超過 24 個字元的暱稱。" }
        }
        guard (8...128).contains(password.utf16.count) else { return "密碼長度須為 8 至 128 個字元。" }
        if step == .signup && !password.utf8.elementsEqual(confirmation.utf8) {
            return "兩次輸入的密碼不一致。"
        }
        return nil
    }

    func payload(for step: LoginStep, challengeRequested: Bool, token: String?) -> [String: Any]? {
        if step == .second { return ["code": factor] }
        // The password API calls the original username field "email".
        var body: [String: Any] = ["email": account, "password": password, "remember": remember]
        if step == .signup { body["name"] = displayName }
        if step.needsChallenge(requested: challengeRequested) {
            guard let token, (1...2048).contains(token.utf8.count) else { return nil }
            body["turnstile"] = token
        }
        return body
    }
}

private struct LoginReply: Decodable {
    let id: String?
    let next: String?
}

@MainActor
struct LoginView: View {
    @EnvironmentObject private var app: AppState
    @State private var step: LoginStep = .login
    @State private var fields = LoginFields()
    @State private var busy = false
    @State private var message: String?
    @State private var signedInID: String?
    @State private var challengeRequested = false
    @State private var proof: String?
    @State private var attempt = UUID()

    private var needsCheck: Bool {
        step.needsChallenge(requested: challengeRequested)
    }

    var body: some View {
        NavigationStack {
            Form {
                if signedInID != nil {
                    Text("已通過驗證，正在讀取你的帳戶。")
                } else if step == .second {
                    factorFields
                } else {
                    passwordFields
                    if needsCheck {
                        Section("安全驗證") {
                            LoginChallenge(action: step, proof: $proof)
                                .id(attempt)
                                .listRowInsets(EdgeInsets(top: 8, leading: 8, bottom: 8, trailing: 8))
                        }
                    }
                }
                Section {
                    Button {
                        Task { await submit() }
                    } label: {
                        HStack {
                            if busy { ProgressView() }
                            Text(signedInID != nil ? "重新讀取帳戶" : step == .second ? "驗證並登入" : step.title)
                                .fontWeight(.semibold)
                        }
                        .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(signedInID == nil && needsCheck && proof == nil)
                    if signedInID == nil {
                        Button(step == .login ? "未有帳戶？立即註冊" : "返回登入") {
                            if step == .second { cancelFactor(dismiss: false) }
                            else { changeStep(step == .login ? .signup : .login) }
                        }
                    }
                }
                if step == .login && signedInID == nil {
                    Section {
                        Link("忘記密碼？前往 WASD 網站", destination: API.origin)
                    } footer: {
                        Text("在網站選擇「登入」再按「忘記密碼」，透過已連結的登入方式重設密碼。")
                    }
                }
                Section {
                    NavigationLink("私隱政策及社群守則") { PrivacyView() }
                } footer: {
                    if step == .signup {
                        Text("建立帳戶即表示你同意遵守社群守則。註冊後可在網站的帳戶安全中心設定密碼復原方式。")
                    }
                }
            }
            .disabled(busy)
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(step.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") {
                        if step == .second && signedInID == nil { cancelFactor(dismiss: true) }
                        else { app.showLogin = false }
                    }
                    .disabled(busy)
                }
            }
            .alert("未能完成操作", isPresented: Binding(
                get: { message != nil }, set: { if !$0 { message = nil } }
            )) {
                Button("好", role: .cancel) {}
            } message: {
                Text(message ?? "")
            }
        }
        .interactiveDismissDisabled(busy || step == .second)
    }

    private var passwordFields: some View {
        Group {
            Section {
                TextField("WASD 登入名稱", text: $fields.username)
                    .textContentType(.username)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.asciiCapable)
                if step == .signup {
                    TextField("公開暱稱", text: $fields.nickname)
                        .textContentType(.nickname)
                }
            } footer: {
                if step == .signup {
                    Text("登入名稱可使用 3 至 40 個英文字母、數字或底線。隊友會看到你的公開暱稱。")
                }
            }
            Section {
                SecureField("密碼", text: $fields.password)
                    .textContentType(step == .signup ? .newPassword : .password)
                if step == .signup {
                    SecureField("確認密碼", text: $fields.confirmation)
                        .textContentType(.newPassword)
                }
                Toggle("保持登入 30 天", isOn: $fields.remember)
            } footer: {
                if step == .signup { Text("密碼長度須為 8 至 128 個字元。") }
            }
        }
    }

    private var factorFields: some View {
        Section {
            TextField(fields.recovery ? "一次性復原碼" : "6 位數字驗證碼", text: $fields.code)
                .textContentType(.oneTimeCode)
                .keyboardType(fields.recovery ? .asciiCapable : .numberPad)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .privacySensitive()
                .id(fields.recovery)
            Button(fields.recovery ? "改用認證器" : "改用復原碼") {
                fields.code = ""
                fields.recovery.toggle()
            }
        } header: {
            Text("請在 3 分鐘內完成驗證")
        } footer: {
            Text(fields.recovery ? "輸入一組未使用的 24 位復原碼，可保留連字號。" : "輸入認證器 App 顯示的 WASD 驗證碼。")
        }
    }

    private func changeStep(_ next: LoginStep) {
        fields = LoginFields(username: fields.username, remember: fields.remember)
        step = next
        challengeRequested = false
        proof = nil
        attempt = UUID()
    }

    private func cancelFactor(dismiss: Bool) {
        busy = true
        Task {
            try? await API.shared.send("/auth/cancel", [:])
            changeStep(.login)
            busy = false
            if dismiss { app.showLogin = false }
        }
    }

    private func submit() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        if signedInID == nil {
            if let problem = fields.validationError(for: step) { message = problem; return }
            guard let body = fields.payload(for: step, challengeRequested: challengeRequested, token: proof) else {
                message = "請完成安全驗證後再試。"
                return
            }
            do {
                let reply: LoginReply = try await API.shared.post("/session/\(step.rawValue)", body)
                if step == .login && reply.next == "second" { changeStep(.second); return }
                guard let id = reply.id, !id.isEmpty else { throw URLError(.cannotParseResponse) }
                signedInID = id
                fields = LoginFields()
                proof = nil
            } catch {
                // A Turnstile response is single use, even when the credentials fail.
                proof = nil
                attempt = UUID()
                fields.code = ""
                handle(error)
                return
            }
        }
        // Never repeat signup or consume a second recovery code if only the profile read failed.
        do {
            try await app.refreshUser()
            guard app.userID == signedInID else {
                signedInID = nil
                changeStep(.login)
                message = "登入狀態已失效，請重新登入。"
                return
            }
            app.showLogin = false
        } catch let error as APIError where error.status == 401 {
            signedInID = nil
            changeStep(.login)
            message = "登入狀態已失效，請重新登入。"
        } catch {
            message = "未能讀取帳戶，請檢查網絡連線後重試。"
        }
    }

    private func handle(_ error: Error) {
        switch (error as? APIError)?.status {
        case 400: message = "請檢查登入名稱、暱稱及密碼格式。"
        case 401: message = "登入名稱或密碼不正確。"
        case 406: message = "請選用其他公開暱稱。"
        case 409:
            if step == .second { changeStep(.login) }
            message = step == .signup ? "這個登入名稱已有人使用。" : "帳戶狀態已變更，請重新登入。"
        case 410:
            changeStep(.login)
            message = "驗證已失效，請重新登入。"
        case 422: message = "驗證碼不正確或已使用，請輸入新的驗證碼。"
        case 423:
            changeStep(.login)
            message = "帳戶已暫停使用。如需申訴，請在 WASD 網站登入。"
        case 428:
            challengeRequested = true
            message = "請完成安全驗證後再試。"
        case 429: message = "嘗試次數過多，請稍後再試。"
        default: message = error.localizedDescription
        }
    }
}

private struct LoginChallenge: View {
    let action: LoginStep
    @Binding var proof: String?
    @State private var sitekey: String?
    @State private var failed = false
    @State private var retry = 0

    private struct Configuration: Decodable { let sitekey: String? }

    var body: some View {
        Group {
            if failed {
                Button("安全驗證未完成，按此重試") {
                    failed = false
                    sitekey = nil
                    retry += 1
                }
            } else if let sitekey {
                TurnstileWidget(sitekey: sitekey, action: action) { token in
                    proof = token
                    failed = token == nil
                }
                .frame(height: 148)
            } else {
                ProgressView("載入安全驗證⋯")
            }
        }
        .task(id: retry) {
            guard sitekey == nil, !failed else { return }
            do {
                let config: Configuration = try await API.shared.get("/auth/challenge")
                guard !Task.isCancelled else { return }
                guard let key = config.sitekey, TurnstileWidget.validKey(key) else { failed = true; return }
                sitekey = key
            } catch {
                if !Task.isCancelled { failed = true }
            }
        }
    }
}

// Only the public widget is rendered here. Authentication and cookies stay in the native API client.
private struct TurnstileWidget: UIViewRepresentable {
    let sitekey: String
    let action: LoginStep
    let receive: (String?) -> Void

    static func validKey(_ key: String) -> Bool {
        key.range(of: #"\A[A-Za-z0-9_-]{1,128}\z"#, options: .regularExpression) != nil
    }

    func makeCoordinator() -> Coordinator { Coordinator(receive: receive) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.userContentController.add(context.coordinator, name: "challenge")
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.backgroundColor = .clear
        view.loadHTMLString("""
        <!doctype html><html lang="zh-HK"><head>
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src https://challenges.cloudflare.com; style-src 'unsafe-inline'; img-src data: https://challenges.cloudflare.com">
        <style>body { margin:0; display:flex; justify-content:center; }</style>
        </head><body><div id="widget"></div>
        <script>
          function send(token) { window.webkit.messageHandlers.challenge.postMessage(token); }
          function failed() { send(""); return true; }
          const timer = setTimeout(failed, 20000);
          function start() {
            clearTimeout(timer);
            try {
              turnstile.render("#widget", {
                sitekey: "\(sitekey)", action: "\(action.rawValue)", size:"compact", theme:"auto",
                "response-field":false, callback:send, "error-callback":failed,
                "timeout-callback":failed, "expired-callback":failed
              });
            } catch { failed(); }
          }
        </script>
        <script src="https://challenges.cloudflare.com/turnstile/v0/api.js?onload=start&amp;render=explicit" onerror="failed()" async defer></script>
        </body></html>
        """, baseURL: API.origin)
        return view
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeScriptMessageHandler(forName: "challenge")
        view.navigationDelegate = nil
        view.stopLoading()
    }

    @MainActor
    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
        let receive: (String?) -> Void
        init(receive: @escaping (String?) -> Void) { self.receive = receive }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            let source = message.frameInfo.securityOrigin
            guard message.frameInfo.isMainFrame, source.protocol == "https", source.host == API.origin.host,
                  let value = message.body as? String else { return }
            receive((1...2048).contains(value.utf8.count) ? value : nil)
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let frame = action.targetFrame, let url = action.request.url else { return .cancel }
            let local = url.absoluteString == "about:blank" || url.absoluteString == "about:srcdoc"
            let challenge = url.scheme == "https" && url.host == "challenges.cloudflare.com"
            let initial = action.navigationType == .other && (local || url.host == API.origin.host && url.scheme == "https")
            return (frame.isMainFrame ? initial : local || challenge) ? .allow : .cancel
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { receive(nil) }
    }
}
