import ActivityKit
import Foundation
import UserNotifications
import WidgetKit

/// Hourly decision alerts on the phone itself (no push server): local notifications at :30, :40 and :44, the Live Activity
/// countdown to :44 with one-tap sizes, and a widget refresh whenever the app has fresh data.
@MainActor
final class BetAlerts {
    static let shared = BetAlerts()
    private var asked = false

    func update(feed: Feed, now: Date = Date()) {
        let snap = BetSnapshot.make(feed: feed, now: now)
        Task { await self.schedule(snap, now: now) }
        updateActivity(snap, now: now)
        WidgetCenter.shared.reloadAllTimelines()
    }

    // MARK: Notifications

    private func schedule(_ snap: BetSnapshot, now: Date) async {
        let center = UNUserNotificationCenter.current()
        if !asked {
            asked = true
            _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
        }
        center.removePendingNotificationRequests(withIdentifiers: (0..<12).flatMap { h in BetClock.alertMinutes.map { "bet-\(h)-\($0)" } })
        let cal = Calendar.current
        for h in 0..<12 {
            let bet = snap.betTime.addingTimeInterval(Double(h) * 3600)
            let first = h == 0
            for m in BetClock.alertMinutes {
                let fire = bet.addingTimeInterval(-Double(BetClock.betMinute - m) * 60)
                guard fire > now else { continue }
                let c = UNMutableNotificationContent()
                let betTime = Format.time(bet)
                switch m {
                case 30:
                    c.title = first ? "\(snap.kind) hour · \(snap.betText) bet at \(betTime)" : "Next bet at \(betTime)"
                    c.body = first ? "14 min left to change it\(snap.canRaise == false ? " · this type loses money" : ""). Tap a size on the Live Activity to raise it." : "14 min left to change it. Open to see the hour type and size."
                case 40:
                    c.title = "4 min left to change the \(betTime) bet"
                    c.body = first ? "\(snap.kind) · \(snap.betText). Tap a size now if you want it bigger." : "Open to see the size."
                default:
                    c.title = "Locked: the \(betTime) bet goes through as is"
                    c.body = first ? "\(snap.kind) · \(snap.betText)." : "Result after the hour."
                }
                c.sound = m == 40 ? .default : nil
                c.interruptionLevel = m == 40 ? .timeSensitive : .active
                let comps = cal.dateComponents([.year, .month, .day, .hour, .minute], from: fire)
                let req = UNNotificationRequest(identifier: "bet-\(h)-\(m)", content: c, trigger: UNCalendarNotificationTrigger(dateMatching: comps, repeats: false))
                try? await center.add(req)
            }
        }
    }

    // MARK: Live Activity

    private func updateActivity(_ snap: BetSnapshot, now: Date) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let state = BetActivityAttributes.ContentState(snapshot: snap)
        let content = ActivityContent(state: state, staleDate: snap.placed?.closeTime ?? snap.betTime)
        let current = Activity<BetActivityAttributes>.activities
        if let a = current.first {
            Task { await a.update(content) }
            for extra in current.dropFirst() { Task { await extra.end(nil, dismissalPolicy: .immediate) } }
        } else {
            _ = try? Activity.request(attributes: BetActivityAttributes(), content: content, pushType: nil)
        }
    }
}
