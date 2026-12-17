import ActivityKit
import Foundation
import UserNotifications
import WidgetKit

/// On the phone itself (no push server): the Live Activity countdown to :44 with one-tap sizes, a widget refresh whenever
/// the app has fresh data, and one notification if the bot goes quiet. No routine hourly reminders (Dec 14).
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
        // Dec 17 (the owner: "also change this push notification too"): during Kalshi's weekly crypto break the bot isn't
        // broken, so the alert names the break instead of "Bot is quiet".
        let paused = text == BotStatus.kalshiPaused
        c.title = paused ? "Kalshi's crypto markets are closed" : "Bot is quiet"
        c.body = paused ? "Their weekly break (Thursday nights, midnight to 2 AM). The bot bets again when they reopen." : text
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
        // Dec 14 (the owner: "only focus on sending me push notifications that are tied to negativity / risk"): the hourly
        // ":30 bet", "4 min left" and "bet locked" reminders are no longer scheduled. The line above clears any that an
        // earlier build left pending. "Bot is quiet" stays; the lock-screen card still shows the countdown.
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
