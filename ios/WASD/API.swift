import Foundation

struct APIError: LocalizedError {
    let status: Int
    var errorDescription: String? {
        switch status {
        case 400: return "請檢查輸入資料再試。"
        case 401: return "登入已過期，請重新登入。"
        case 403: return "未能確認身份或沒有使用權限。"
        case 404: return "找不到這項資料，請重新整理。"
        case 409: return "資料已更新，請重新整理後再試。"
        case 428: return "需要再進行一次安全驗證。"
        case 429: return "操作過於頻繁，請稍後再試。"
        default: return "WASD 暫時未能連線，請稍後再試。"
        }
    }
}

// Never forward a cookie-bearing WASD request (or a login body) to a redirect target.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@MainActor
final class API {
    static let shared = API()
    nonisolated static let origin = URL(string: "https://wasd.6999ljh.workers.dev")!
    private let session: URLSession
    private let cookies: HTTPCookieStorage?
    var unauthorized: (() -> Void)?

    init(configuration: URLSessionConfiguration = .default) {
        configuration.timeoutIntervalForRequest = 15
        configuration.timeoutIntervalForResource = 30
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.urlCache = nil
        configuration.urlCredentialStorage = nil
        configuration.httpShouldSetCookies = true
        cookies = configuration.httpCookieStorage
        session = URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
    }

    func forgetSession() {
        guard let cookies else { return }
        for cookie in cookies.cookies(for: Self.origin) ?? [] where cookie.name.hasPrefix("__Host-wasd") {
            cookies.deleteCookie(cookie)
        }
    }

    func request(_ path: String, method: String, body: [String: Any]?) throws -> URLRequest {
        guard path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains("\\"),
              !path.contains("#"), !path.contains(".."),
              let url = URL(string: Self.origin.absoluteString + "/api/1" + path),
              url.host == Self.origin.host, url.path.hasPrefix("/api/1/") else {
            throw URLError(.badURL)
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            request.setValue(Self.origin.absoluteString, forHTTPHeaderField: "Origin")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        return request
    }

    private func data(_ path: String, _ method: String, _ body: [String: Any]?) async throws -> Data {
        let request = try request(path, method: method, body: body)
        let (data, response) = try await session.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        guard (200...299).contains(response.statusCode) else {
            if response.statusCode == 401 && !path.hasPrefix("/session/") { unauthorized?() }
            throw APIError(status: response.statusCode)
        }
        guard response.mimeType == "application/json" else { throw URLError(.cannotParseResponse) }
        return data
    }

    func get<T: Decodable>(_ path: String) async throws -> T {
        let payload = try await data(path, "GET", nil)
        return try JSONDecoder().decode(T.self, from: payload)
    }

    func post<T: Decodable>(_ path: String, _ body: [String: Any]) async throws -> T {
        let payload = try await data(path, "POST", body)
        return try JSONDecoder().decode(T.self, from: payload)
    }

    func send(_ path: String, _ body: [String: Any], method: String = "POST") async throws {
        _ = try await data(path, method, body)
    }
}
