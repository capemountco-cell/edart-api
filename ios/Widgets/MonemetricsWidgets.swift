import ActivityKit
import SwiftUI
import WidgetKit

private enum W {
    static let ink = Color(red: 0.055, green: 0.063, blue: 0.078)
    static let yellow = Color(red: 1.0, green: 0.761, blue: 0.102)
    static let onYellow = Color(red: 0.169, green: 0.129, blue: 0.0)
    static let faint = Color.white.opacity(0.72)
    static let card = Color(red: 0.137, green: 0.153, blue: 0.184)
    /// Warning-sign colours: green with none, orange with one, red with two or more (the bot skips).
    static func risk(_ n: Int) -> Color { n == 0 ? Color(red: 0.239, green: 0.863, blue: 0.592) : n == 1 ? .orange : Color(red: 1.0, green: 0.27, blue: 0.23) }
}

/// Dec 16 (the owner: "update the widgets to utilize the warning update"): the next bet's warning signs, coloured.
private struct RiskBadge: View {
    var s: BetSnapshot
    var font: Font = .caption.weight(.semibold)
    var body: some View {
        if let t = s.riskShort, let n = s.signs?.count {
            Label(t, systemImage: n == 0 ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                .font(font).foregroundStyle(W.risk(n)).lineLimit(1).minimumScaleFactor(0.7)
        }
    }
}

// MARK: Widget timeline

struct BetEntry: TimelineEntry {
    var date: Date
    var snap: BetSnapshot
    /// Past the snapshot's stale point (the :44 lock, or the open bet's close): same meaning as the Live Activity's isStale.
    var stale: Bool
}

struct BetProvider: TimelineProvider {
    func placeholder(in context: Context) -> BetEntry {
        let now = Date()
        return BetEntry(date: now, snap: BetSnapshot.make(feed: nil, now: now), stale: false)
    }

    func getSnapshot(in context: Context, completion: @escaping (BetEntry) -> Void) {
        Task { completion(await entries(now: Date()).list.first ?? placeholder(in: context)) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<BetEntry>) -> Void) {
        Task {
            let r = await entries(now: Date())
            completion(Timeline(entries: r.list, policy: .after(r.refresh)))
        }
    }

    /// One entry now and one at the stale point (lock, or result), then a fresh fetch 90 s after the buy or the close,
    /// so the widget picks up the bet that went in, then its result and the next hour, in step with the Live Activity.
    private func entries(now: Date) async -> (list: [BetEntry], refresh: Date) {
        let feed = try? await FeedClient().fetch()
        let snap = BetSnapshot.make(feed: feed, now: now)
        let staleAt = snap.staleDate
        var list = [BetEntry(date: now, snap: snap, stale: now >= staleAt)]
        if staleAt > now { list.append(BetEntry(date: staleAt, snap: snap, stale: true)) }
        let event = (snap.placed?.closeTime ?? snap.betTime).addingTimeInterval(90)
        // Dec 16 (the owner: "Inconsistent ...", the home widget on $100 from a 12:01 reading while the lock screen showed $25
        // at 12:19): while the size can still change, fetch again within 10 minutes, not 30.
        let cap = snap.placed == nil && now < snap.deadline ? 600.0 : 1800.0
        return (list, min(event > now ? event : now.addingTimeInterval(300), now.addingTimeInterval(cap)))
    }
}

// MARK: Pieces

/// Opens the app's slide-to-raise (the server takes raises until :44). Undo shows only after a raise.
private struct TapRow: View {
    var snap: BetSnapshot
    var locked: Bool
    var body: some View {
        if snap.paperOnly == true {
            Text("The hourly bet is on paper only: no real money goes in this hour").font(.caption).foregroundStyle(W.faint)
        } else if locked {
            Text("Locked: goes through at \(Format.time(snap.betTime))").font(.caption).foregroundStyle(W.faint)
        } else if snap.lowerTapped || snap.raiseTapped {
            HStack(spacing: 6) {
                Text(snap.lowerTapped ? snap.lowerSetText : snap.raiseSetText).font(.caption.weight(.semibold)).foregroundStyle(W.yellow)
                    .lineLimit(2).minimumScaleFactor(0.8).frame(maxWidth: .infinity, alignment: .leading)
                Button(intent: SetBetIntent(cents: 0)) {
                    Text("Undo").font(.subheadline.weight(.semibold)).frame(minWidth: 70, minHeight: 34)
                }
                .buttonStyle(.plain).foregroundStyle(.white)
                .background(W.card, in: RoundedRectangle(cornerRadius: 9))
            }
        } else if let t = snap.lowerButtonText {
            // Dec 16 (the owner: "if it's risky we want to be able to one tap lower a bet"): one tap, straight from here.
            Button(intent: SetBetIntent(cents: 1)) {
                Label(t, systemImage: "arrow.down.circle.fill").font(.subheadline.weight(.bold))
                    .frame(maxWidth: .infinity, minHeight: 34)
            }
            .buttonStyle(.plain).foregroundStyle(.white)
            .background(W.card, in: RoundedRectangle(cornerRadius: 9))
        } else {
            Text("The bot skips this hour (warning signs)").font(.caption).foregroundStyle(W.faint)
        }
    }
}

/// The owner's Raise: "Raise set" while it is only a request (the bot raises only if the hour is Still at :45), "Raised"
/// once the bet went in raised (Dec 9 PM PT, owner: a Choppy hour showed "Raised" though nothing had been raised).
private struct OneTapMark: View {
    var placed: Bool
    var body: some View {
        Label(placed ? "Raised" : "Raise set", systemImage: "hand.tap.fill")
            .font(.caption2.weight(.bold)).foregroundStyle(.white)
            .padding(.horizontal, 6).padding(.vertical, 3)
            .background(Color.white.opacity(0.14), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }
}

private struct ThisHourTag: View {
    var text: String
    var body: some View {
        Text(text).font(.system(size: 10, weight: .heavy)).foregroundStyle(W.onYellow)
            .padding(.horizontal, 6).padding(.vertical, 2)
            .background(W.yellow, in: RoundedRectangle(cornerRadius: 5))
    }
}

struct BetWidgetView: View {
    @Environment(\.widgetFamily) private var family
    var entry: BetEntry

    var body: some View {
        let s = entry.snap
        let phase = BetPhase(s, stale: entry.stale)
        switch family {
        case .systemMedium:
            BetActivityLock(s: s, stale: entry.stale)
                .widgetURL(URL(string: "monemetrics://overview"))
                .containerBackground(W.ink, for: .widget)
        case .accessoryCircular:
            VStack(spacing: 0) {
                PhaseTimer(s: s, phase: phase, size: 14)
                Text(phase.sizeText(s)).font(.system(size: 10, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.5)
                if phase == .deciding, let m = s.riskMark, m != "✓" { Text(m).font(.system(size: 9, weight: .bold)) }
            }
            .containerBackground(.fill.tertiary, for: .widget)
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                Text(phase.tag(s) + (phase == .deciding ? s.riskMark.map { " · " + $0 } ?? "" : "")).font(.caption2)
                Text(phase.sizeText(s)).font(.headline).lineLimit(1).minimumScaleFactor(0.5)
                HStack(spacing: 4) {
                    Text(phase.timerLabel)
                    PhaseTimer(s: s, phase: phase, size: 12)
                }.font(.caption2)
            }
            .containerBackground(.fill.tertiary, for: .widget)
        case .accessoryInline:
            Text("\(phase.sizeText(s)) · \(phase.tag(s))" + (phase == .deciding ? s.riskMark.map { " · " + $0 } ?? "" : ""))
                .containerBackground(.fill.tertiary, for: .widget)
        default:
            VStack(alignment: .leading) {
                ThisHourTag(text: phase.tag(s))
                Spacer(minLength: 4)
                PhaseTimer(s: s, phase: phase, size: 30)
                if phase == .deciding && s.signs != nil {
                    RiskBadge(s: s, font: .caption2.weight(.semibold))
                } else {
                    Text(phase.timerLabel).font(.caption2).foregroundStyle(W.faint)
                }
                Spacer(minLength: 4)
                HStack(alignment: .firstTextBaseline) {
                    Text(phase.detail(s)).font(.caption).foregroundStyle(W.faint).lineLimit(1).minimumScaleFactor(0.7)
                    Spacer()
                    Text(phase.sizeText(s)).font(.system(size: 18, weight: .heavy).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.5).foregroundStyle(.white)
                }
            }
            .widgetURL(URL(string: "monemetrics://overview"))
            .containerBackground(W.ink, for: .widget)
        }
    }
}

/// The phase's countdown (to :44 while deciding, to the result while in play), or a word once nothing is counting.
private struct PhaseTimer: View {
    var s: BetSnapshot
    var phase: BetPhase
    var size: CGFloat
    var body: some View {
        if let end = phase.timerEnd(s) {
            Text(timerInterval: Date()...max(end, Date()), countsDown: true)
                .font(.system(size: size, weight: .heavy).monospacedDigit()).foregroundStyle(W.yellow)
        } else {
            Text(phase == .locked ? "Locked" : "Done").font(.system(size: size * 0.8, weight: .heavy)).foregroundStyle(W.faint)
        }
    }
}

struct NextBetWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NextBet", provider: BetProvider()) { BetWidgetView(entry: $0) }
            .configurationDisplayName("Next bet")
            .description("Countdown to :44, the last moment to lower the next bet, with its size, hour type and warning signs.")
            .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

// MARK: Live Activity

private struct BetActivityLock: View {
    var s: BetSnapshot
    var stale: Bool
    var body: some View {
        let phase = BetPhase(s, stale: stale)
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                ThisHourTag(text: phase.tag(s))
                if s.isOneTap && phase != .settled { OneTapMark(placed: s.placed != nil) }
                Spacer()
                if phase == .deciding && s.signs != nil { RiskBadge(s: s) }
                else if let w = s.streak { Text("\(w) wins in a row").font(.caption).foregroundStyle(W.faint) }
            }
            switch phase {
            case .deciding:
                HStack(alignment: .bottom) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Time left to change it").font(.caption).foregroundStyle(W.faint)
                        Text(timerInterval: Date()...max(s.deadline, Date()), countsDown: true)
                            .font(.system(size: 30, weight: .heavy).monospacedDigit()).foregroundStyle(W.yellow)
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(s.kind + (s.widthPct.map { " · " + Format.width($0) } ?? "")).font(.caption).foregroundStyle(W.faint)
                        Text(s.betText).font(.system(size: 28, weight: .heavy).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.6).foregroundStyle(.white)
                    }
                }
                TapRow(snap: s, locked: Date() >= s.deadline)
                HStack {
                    Text(s.paperOnly == true ? "Paper only" : s.noMarket == true ? "Kalshi's crypto markets are closed" : s.note ?? s.lastResultText ?? "Tap Lower by \(Format.time(s.deadline))")
                    Spacer()
                    Text(s.paperOnly == true ? "Nothing goes through" : s.noMarket == true ? "No bet yet" : "Goes through \(Format.time(s.betTime))")
                }.font(.caption).foregroundStyle(W.faint)
            case .inPlay:
                HStack(alignment: .bottom) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Result in").font(.caption).foregroundStyle(W.faint)
                        Text(timerInterval: Date()...max(s.resultTime, Date()), countsDown: true)
                            .font(.system(size: 30, weight: .heavy).monospacedDigit()).foregroundStyle(W.yellow)
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(s.placedText ?? "").font(.caption).foregroundStyle(W.faint)
                        Text(Format.stake(((s.placed?.costCents ?? 0) / 100).rounded() * 100)).font(.system(size: 28, weight: .heavy).monospacedDigit()).foregroundStyle(.white)
                    }
                }
                Text("Bought at \(Format.time(s.resultTime.addingTimeInterval(-15 * 60))) · held to \(Format.time(s.resultTime))").font(.caption).foregroundStyle(W.faint)
            case .locked:
                Text("The \(Format.time(s.betTime)) bet is locked in").font(.headline).foregroundStyle(.white)
                Text("Result at \(Format.time(s.resultTime)). The size is set by the hour at \(Format.time(s.betTime)); open the app to see it.").font(.caption).foregroundStyle(W.faint)
            case .settled:
                Text("The \(Format.time(s.resultTime)) result is in").font(.headline).foregroundStyle(.white)
                Text("Open the app to see it and start the next hour's countdown.").font(.caption).foregroundStyle(W.faint)
            }
        }
        .padding(14)
    }
}

struct BetLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: BetActivityAttributes.self) { ctx in
            BetActivityLock(s: ctx.state.snapshot, stale: ctx.isStale || Date() >= ctx.state.snapshot.staleDate)
                .activityBackgroundTint(W.ink)
                .activitySystemActionForegroundColor(W.yellow)
        } dynamicIsland: { ctx in
            let s = ctx.state.snapshot
            let phase = BetPhase(s, stale: ctx.isStale || Date() >= s.staleDate)
            let end = phase == .deciding ? s.deadline : s.resultTime
            let live = phase == .deciding || phase == .inPlay
            let size = phase == .inPlay ? Format.stake(((s.placed?.costCents ?? 0) / 100).rounded() * 100) : s.betText
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    VStack(alignment: .leading) {
                        HStack(spacing: 3) {
                            if s.isOneTap && live { Image(systemName: "hand.tap.fill") }
                            Text(s.isOneTap && live ? (s.placed != nil ? "Raised" : "Raise set") : phase == .deciding ? s.kind : phase == .locked ? "Locked" : "In play")
                            if phase == .deciding, let m = s.riskMark, let n = s.signs?.count { Text(m).foregroundStyle(W.risk(n)) }
                        }.font(.caption).foregroundStyle(W.faint)
                        Text(live ? size : "Done").font(.title3.weight(.heavy))
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    VStack(alignment: .trailing) {
                        Text(phase == .deciding ? "to change" : "result").font(.caption).foregroundStyle(W.faint)
                        if live {
                            Text(timerInterval: Date()...max(end, Date()), countsDown: true)
                                .font(.title3.weight(.heavy).monospacedDigit()).foregroundStyle(W.yellow)
                                .frame(maxWidth: 80, alignment: .trailing)
                        } else {
                            Text(Format.time(s.resultTime)).font(.title3.weight(.heavy)).foregroundStyle(W.yellow)
                        }
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(spacing: 6) {
                        switch phase {
                        case .deciding:
                            TapRow(snap: s, locked: Date() >= s.deadline)
                            Text(s.paperOnly == true ? "Hourly bet on paper only · nothing goes through" : s.note ?? "Tap Lower by \(Format.time(s.deadline)) · goes through \(Format.time(s.betTime))")
                                .font(.caption).foregroundStyle(W.faint)
                        case .inPlay:
                            Text((s.placedText ?? "") + " · held to \(Format.time(s.resultTime))").font(.caption).foregroundStyle(W.faint)
                        case .locked, .settled:
                            Text("Open the app for the result").font(.caption).foregroundStyle(W.faint)
                        }
                    }
                }
            } compactLeading: {
                HStack(spacing: 2) {
                    if s.isOneTap && live { Image(systemName: "hand.tap.fill").foregroundStyle(W.yellow) }
                    Text(live ? size : "✓")
                    if phase == .deciding, let n = s.signs?.count, n > 0 { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(W.risk(n)) }
                }.font(.caption.weight(.bold))
            } compactTrailing: {
                if live {
                    Text(timerInterval: Date()...max(end, Date()), countsDown: true)
                        .font(.caption.weight(.bold).monospacedDigit()).foregroundStyle(W.yellow)
                        .frame(maxWidth: 44)
                } else {
                    Text(Format.hourLabel(s.resultTime)).font(.caption.weight(.bold)).foregroundStyle(W.yellow)
                }
            } minimal: {
                if live {
                    Text(timerInterval: Date()...max(end, Date()), countsDown: true, showsHours: false)
                        .font(.caption2.weight(.bold).monospacedDigit()).foregroundStyle(W.yellow)
                } else {
                    Text("✓").font(.caption2.weight(.bold)).foregroundStyle(W.yellow)
                }
            }
            .keylineTint(W.yellow)
        }
    }
}

@main
struct MonemetricsWidgets: WidgetBundle {
    var body: some Widget {
        NextBetWidget()
        BetLiveActivity()
    }
}
