import Foundation

enum AppConfig {
    /// Supabase edge function that serves the bot's data. The anon key is Supabase's public client key (safe to ship);
    /// all private keys (Kalshi, the bot's diagnostics token) stay on the server.
    static let feedURL = URL(string: "https://owmjaetntlnugtaelvkr.supabase.co/functions/v1/monemetrics-app")!
    static let anonKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im93bWphZXRudGxudWd0YWVsdmtyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ0MDEyMjcsImV4cCI6MjEwOTk3NzIyN30.kTSvV_Y8KbizdTVPid5mQhkbblzNGY6CpcIDwduZkrI"
    /// Kalshi doesn't let apps withdraw on your behalf, so Cash out opens Kalshi with the amount copied.
    static let kalshiWithdrawURL = URL(string: "https://kalshi.com/portfolio")!
    static let refreshSeconds: UInt64 = 60
}

struct FeedClient {
    var session: URLSession = .shared

    struct ServerError: LocalizedError {
        var message: String
        var errorDescription: String? { message }
    }

    func fetch() async throws -> Feed {
        var req = URLRequest(url: AppConfig.feedURL, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 45)
        req.setValue("Bearer \(AppConfig.anonKey)", forHTTPHeaderField: "Authorization")
        req.setValue(AppConfig.anonKey, forHTTPHeaderField: "apikey")
        let (data, resp) = try await session.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard code == 200 else {
            let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            let msg = obj?["error"] as? String
            let bot = obj?["bot"] as? [String: Any]
            let quiet = (bot?["quietMinutes"] as? NSNumber)?.intValue ?? 0
            if let w = BotStatus.warning(quiet: quiet, backupRunning: bot?["backupRunning"] as? Bool ?? false) {
                throw ServerError(message: w)
            }
            throw ServerError(message: msg ?? "Server answered \(code)")
        }
        return try FeedDecoding.decoder().decode(Feed.self, from: data)
    }
}

