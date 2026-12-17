import ActivityKit
import AppIntents
import Foundation
import Security
import WidgetKit

/// The owner's one-tap PIN, kept in the Keychain on this phone (never in the app's code or the repo).
enum OneTapPIN {
    private static let service = "com.monemetrics.onetap"
    static func get() -> String? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var item: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess, let d = item as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }
    static func set(_ pin: String?) {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
        SecItemDelete(q as CFDictionary)
        guard let pin, !pin.isEmpty else { return }
        var add = q
        add[kSecValueData as String] = Data(pin.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(add as CFDictionary, nil)
    }
}

/// Sends the owner's Lower for the next :45 buy to the server (POST {pin, lower: true}); cents 0 clears it. Dec 16: Lower
/// replaced Raise (the owner: "if it's risky we want to be able to one tap lower a bet"); see src/lib/hourly.ts LOWER_TAP.
enum OneTapClient {
    struct Reply: Decodable { var ok: Bool?; var cents: Double?; var error: String? }

    static func send(cents: Int) async -> Result<Double?, Error> {
        guard let pin = OneTapPIN.get() else { return .failure(Msg("Set your one-tap PIN in the app first")) }
        var req = URLRequest(url: AppConfig.feedURL, timeoutInterval: 20)
        req.httpMethod = "POST"
        req.setValue("Bearer \(AppConfig.anonKey)", forHTTPHeaderField: "Authorization")
        req.setValue(AppConfig.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: Any] = cents > 0 ? ["pin": pin, "lower": true] : ["pin": pin, "clear": true]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        do {
            let (data, _) = try await URLSession.shared.data(for: req)
            let r = try JSONDecoder().decode(Reply.self, from: data)
            if r.ok == true { return .success(r.cents) }
            return .failure(Msg(r.error ?? "Didn't go through"))
        } catch {
            return .failure(error)
        }
    }

    struct Msg: LocalizedError { var text: String; init(_ t: String) { text = t }; var errorDescription: String? { text } }
}

/// One tap on the Live Activity or widget: set this hour's bet to `cents` (0 = back to the normal size).
/// A LiveActivityIntent runs in the app's process, so it can read the PIN from the app's Keychain.
struct SetBetIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Lower the next bet"
    static var description = IntentDescription("Cuts the next money-maker bet to a quarter (before :44); 0 undoes it.")

    @Parameter(title: "Cents") var cents: Int

    init() { cents = 0 }
    init(cents: Int) { self.cents = cents }

    func perform() async throws -> some IntentResult {
        // Dec 16 (the owner: "it did work but there is a delay"): show the tapped state on the Live Activity at once, then
        // send; a failure puts the old state back with the reason.
        var before: [String: BetSnapshot] = [:]
        for activity in Activity<BetActivityAttributes>.activities {
            var snap = activity.content.state.snapshot
            before[activity.id] = snap
            snap.overrideCents = cents > 0 ? BetSnapshot.lowerMarker : nil
            snap.note = cents > 0 ? "Lowering…" : "Undoing…"
            await activity.update(ActivityContent(state: .init(snapshot: snap), staleDate: snap.staleDate))
        }
        let result = await OneTapClient.send(cents: cents)
        for activity in Activity<BetActivityAttributes>.activities {
            var snap = activity.content.state.snapshot
            switch result {
            case .success(let c): snap.overrideCents = c; snap.note = c == nil ? "Lower undone" : snap.lowerSetText
            case .failure(let e): snap.overrideCents = before[activity.id]?.overrideCents; snap.note = e.localizedDescription
            }
            await activity.update(ActivityContent(state: .init(snapshot: snap), staleDate: snap.staleDate))
        }
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}
