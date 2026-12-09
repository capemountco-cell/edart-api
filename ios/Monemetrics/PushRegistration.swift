import Foundation
import UIKit
import UserNotifications

/// Dec 9 PM PT (the owner: the hour's type can change between the :30 alert and the :45 buy; tell me, good or bad): the
/// server pushes what went in at :45. This registers the phone's push token with the server (PIN-checked, same PIN as
/// one-tap). Once the server says its Apple push key is set, the local :44 "locked" alert is dropped so it doesn't double up.
final class PushDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    static let serverPushKey = "serverPushOn"
    static var serverPushOn: Bool { UserDefaults.standard.bool(forKey: serverPushKey) }

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        Task {
            let ok = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false
            if ok { await MainActor.run { application.registerForRemoteNotifications() } }
        }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let token = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { await Self.send(token: token) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {}

    /// Show the :45 push as a banner even while the app is open.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .sound]
    }

    private struct Reply: Decodable { var ok: Bool?; var push: Bool?; var error: String? }

    static func send(token: String) async {
        guard let pin = OneTapPIN.get() else { return } // registered once the PIN is saved (next launch)
        var req = URLRequest(url: AppConfig.feedURL, timeoutInterval: 20)
        req.httpMethod = "POST"
        req.setValue("Bearer \(AppConfig.anonKey)", forHTTPHeaderField: "Authorization")
        req.setValue(AppConfig.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        #if DEBUG
        let sandbox = true
        #else
        let sandbox = false
        #endif
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["pin": pin, "pushToken": token, "sandbox": sandbox])
        guard let (data, _) = try? await URLSession.shared.data(for: req),
              let r = try? JSONDecoder().decode(Reply.self, from: data), r.ok == true else { return }
        UserDefaults.standard.set(r.push == true, forKey: serverPushKey)
    }
}
