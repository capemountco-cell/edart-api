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
            // Once the server pushes the :45 result (good or bad type change), the local :44 "locked" alert is dropped.
            for m in BetClock.alertMinutes where !(m == 44 && PushDelegate.serverPushOn) {
                let fire = bet.addingTimeInterval(-Double(BetClock.betMinute - m) * 60)
                guard fire > now else { continue }
                let c = UNMutableNotificationContent()
                let betTime = Format.time(bet)
                // Short enough not to be cut off on the lock screen (about 30 characters for the title). The size is only
                // a forecast: these are scheduled ahead, and the bot sets the size from the hour as it is at :45.
                let size = first && snap.betCents != nil ? "~\(snap.betText)" : nil
                let result = Format.time(bet.addingTimeInterval(15 * 60))
                switch m {
                case 30:
                    c.title = "\(betTime) bet · 14 min to change"
                    c.body = [first ? snap.kind : nil, size].compactMap { $0 }.joined(separator: " · ") + (first ? " now. Size follows the hour at :45." : "Open to see the hour.")
                case 40:
                    c.title = "4 min left to change \(betTime)"
                    c.body = "Slide to raise in the app."
                default:
                    c.title = "\(betTime) bet locked"
                    c.body = "Result at \(result)."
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
        let content = ActivityContent(state: state, staleDate: snap.staleDate)
        let current = Activity<BetActivityAttributes>.activities.filter { $0.activityState == .active }
        if let a = current.first {
            Task { await a.update(content) }
            for extra in current.dropFirst() { Task { await extra.end(nil, dismissalPolicy: .immediate) } }
        } else {
            _ = try? Activity.request(attributes: BetActivityAttributes(), content: content, pushType: nil)
        }
    }

    /// Called when the app goes to the background. Without push updates the card can't change on its own, so it would
    /// freeze on a countdown that has run out ("0:00" while the next hour's alert says 4 min left). End it now, showing what
    /// it shows, and let iOS remove it when it stops being true (the :44 lock, or the open bet's close). Opening the app
    /// starts a fresh card.
    func handOff(now: Date = Date()) {
        for a in Activity<BetActivityAttributes>.activities where a.activityState == .active {
            let until = a.content.state.snapshot.staleDate
            Task { await a.end(a.content, dismissalPolicy: until > now ? .after(until) : .immediate) }
        }
    }
}
