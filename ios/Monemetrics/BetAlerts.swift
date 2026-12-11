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

    // MARK: Bot quiet (Dec 11)

    private var quietNotified: Date?? = nil

    /// Tells the owner once per quiet stretch (keyed by the bot's last answer) that the bot has gone quiet.
    func botQuiet(_ text: String, since: Date?) {
        if let done = quietNotified, done == since { return }
        quietNotified = .some(since)
        let c = UNMutableNotificationContent()
        c.title = "Bot is quiet"
        c.body = text
        c.sound = .default
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "bot-quiet", content: c, trigger: nil))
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
                    if first, let r = snap.rangeText {
                        // Near a Choppy size step: say both sizes, so a later card showing the other one doesn't contradict it.
                        c.body = "\(snap.kind) · \(r) depending on the hour at :45."
                    } else {
                        c.body = [first ? snap.kind : nil, size].compactMap { $0 }.joined(separator: " · ") + (first ? " now. Size follows the hour at :45." : "Open to see the hour.")
                    }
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

    /// iOS ends a Live Activity on its own about 8 hours after it starts, then leaves the ended card on the lock screen, frozen,
    /// for up to 4 more hours. So: clear any card that is no longer live, update the live one, and start a fresh card well
    /// before the 8-hour limit, so the lock screen always shows what the app shows.
    static let renewAfter: TimeInterval = 7 * 3600
    private static let startedKey = "liveCardStarted"

    private func updateActivity(_ snap: BetSnapshot, now: Date) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let content = ActivityContent(state: BetActivityAttributes.ContentState(snapshot: snap), staleDate: snap.staleDate)
        let all = Activity<BetActivityAttributes>.activities
        var live = all.filter { $0.activityState == .active || $0.activityState == .stale }
        for dead in all where !live.contains(where: { $0.id == dead.id }) {
            Task { await dead.end(nil, dismissalPolicy: .immediate) }
        }
        let started = UserDefaults.standard.dictionary(forKey: Self.startedKey) as? [String: Double] ?? [:]
        if let a = live.first, now.timeIntervalSince1970 - (started[a.id] ?? 0) > Self.renewAfter {
            // Too old (or started by an earlier build that didn't record it): replace it before iOS freezes it.
            Task { await a.end(nil, dismissalPolicy: .immediate) }
            live.removeFirst()
        }
        for extra in live.dropFirst() { Task { await extra.end(nil, dismissalPolicy: .immediate) } }
        if let a = live.first {
            Task { await a.update(content) }
        } else if let a = try? Activity.request(attributes: BetActivityAttributes(), content: content, pushType: nil) {
            UserDefaults.standard.set([a.id: now.timeIntervalSince1970], forKey: Self.startedKey)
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
