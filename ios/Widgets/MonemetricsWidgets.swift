import ActivityKit
import SwiftUI
import WidgetKit

private enum W {
    static let ink = Color(red: 0.055, green: 0.063, blue: 0.078)
    static let yellow = Color(red: 1.0, green: 0.761, blue: 0.102)
    static let onYellow = Color(red: 0.169, green: 0.129, blue: 0.0)
    static let faint = Color.white.opacity(0.72)
    static let card = Color(red: 0.137, green: 0.153, blue: 0.184)
}

// MARK: Widget timeline

struct BetEntry: TimelineEntry {
    var date: Date
    var snap: BetSnapshot
    var locked: Bool
}

struct BetProvider: TimelineProvider {
    func placeholder(in context: Context) -> BetEntry {
        let now = Date()
        return BetEntry(date: now, snap: BetSnapshot.make(feed: nil, now: now), locked: false)
    }

    func getSnapshot(in context: Context, completion: @escaping (BetEntry) -> Void) {
        Task { completion(await entries(now: Date()).first ?? placeholder(in: context)) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<BetEntry>) -> Void) {
        Task {
            let now = Date()
            let list = await entries(now: now)
            // Refresh again at the next :30 (new hour type and size) or in 15 minutes, whichever comes first.
            let next30 = BetClock.betTime(after: now).addingTimeInterval(-15 * 60)
            let refresh = min(next30 > now ? next30 : now.addingTimeInterval(900), now.addingTimeInterval(900))
            completion(Timeline(entries: list, policy: .after(refresh)))
        }
    }

    private func entries(now: Date) async -> [BetEntry] {
        let feed = try? await FeedClient().fetch()
        let snap = BetSnapshot.make(feed: feed, now: now)
        var out = [BetEntry(date: now, snap: snap, locked: BetClock.isLocked(now))]
        if snap.deadline > now { out.append(BetEntry(date: snap.deadline, snap: snap, locked: true)) }
        let after = snap.betTime.addingTimeInterval(1)
        out.append(BetEntry(date: after, snap: BetSnapshot.make(feed: feed, now: after), locked: false))
        return out
    }
}

// MARK: Pieces

private struct Countdown: View {
    var snap: BetSnapshot
    var locked: Bool
    var size: CGFloat
    var body: some View {
        if locked {
            Text("Locked").font(.system(size: size * 0.7, weight: .heavy)).foregroundStyle(W.faint)
        } else {
            Text(timerInterval: Date()...max(snap.deadline, Date()), countsDown: true)
                .font(.system(size: size, weight: .heavy).monospacedDigit())
                .foregroundStyle(W.yellow)
        }
    }
}

/// One-tap size buttons (run SetBetIntent in the app's process; the server takes taps until :44).
private struct TapRow: View {
    var snap: BetSnapshot
    var locked: Bool
    var body: some View {
        if locked {
            Text("Locked: goes through at \(Format.time(snap.betTime))").font(.caption).foregroundStyle(W.faint)
        } else {
            HStack(spacing: 6) {
                ForEach(snap.raiseChoices, id: \.self) { c in
                    Button(intent: SetBetIntent(cents: c)) {
                        Text(Format.stake(Double(c))).font(.subheadline.weight(.bold)).frame(maxWidth: .infinity, minHeight: 34)
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(snap.overrideCents == Double(c) ? W.onYellow : .white)
                    .background(snap.overrideCents == Double(c) ? W.yellow : W.card, in: RoundedRectangle(cornerRadius: 9))
                }
                Button(intent: SetBetIntent(cents: 0)) {
                    Text(snap.overrideCents == nil ? "Keep \(Format.stake(snap.betCents ?? 0))" : "Undo").font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 34)
                }
                .buttonStyle(.plain)
                .foregroundStyle(.white)
                .background(W.card, in: RoundedRectangle(cornerRadius: 9))
            }
        }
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
        switch family {
        case .accessoryCircular:
            VStack(spacing: 0) {
                Countdown(snap: entry.snap, locked: entry.locked, size: 14)
                Text(entry.snap.betText).font(.system(size: 10, weight: .semibold))
            }
            .containerBackground(.fill.tertiary, for: .widget)
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                Text("\(Format.time(entry.snap.betTime)) · \(entry.snap.kind)").font(.caption2)
                Text("\(entry.snap.betText) bet").font(.headline)
                HStack(spacing: 4) {
                    Text(entry.locked ? "Locked" : "Change by")
                    if !entry.locked { Text(timerInterval: Date()...max(entry.snap.deadline, Date()), countsDown: true).monospacedDigit() }
                }.font(.caption2)
            }
            .containerBackground(.fill.tertiary, for: .widget)
        case .accessoryInline:
            Text("\(entry.snap.betText) at \(Format.time(entry.snap.betTime))")
                .containerBackground(.fill.tertiary, for: .widget)
        case .systemMedium:
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    ThisHourTag(text: "THIS HOUR · \(Format.hourLabel(entry.snap.betTime))")
                    Spacer()
                    Text("Bet goes through \(Format.time(entry.snap.betTime))").font(.caption).foregroundStyle(W.faint)
                }
                HStack(alignment: .bottom) {
                    VStack(alignment: .leading, spacing: 2) {
                        Countdown(snap: entry.snap, locked: entry.locked, size: 34)
                        Text(entry.locked ? "too late for this hour" : "left to change · tap by \(Format.time(entry.snap.deadline))")
                            .font(.caption).foregroundStyle(W.faint)
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(entry.snap.kind + (entry.snap.canRaise == false ? " · loses money" : "")).font(.caption).foregroundStyle(W.faint)
                        Text(entry.snap.betText).font(.system(size: 26, weight: .heavy).monospacedDigit()).foregroundStyle(.white)
                    }
                }
                TapRow(snap: entry.snap, locked: entry.locked)
            }
            .widgetURL(URL(string: "monemetrics://overview"))
            .containerBackground(W.ink, for: .widget)
        default:
            VStack(alignment: .leading) {
                ThisHourTag(text: "THIS HOUR")
                Spacer(minLength: 4)
                Countdown(snap: entry.snap, locked: entry.locked, size: 30)
                Text(entry.locked ? "goes through \(Format.time(entry.snap.betTime))" : "left to change").font(.caption2).foregroundStyle(W.faint)
                Spacer(minLength: 4)
                HStack(alignment: .firstTextBaseline) {
                    Text(entry.snap.kind).font(.caption).foregroundStyle(W.faint).lineLimit(1)
                    Spacer()
                    Text(entry.snap.betText).font(.system(size: 18, weight: .heavy).monospacedDigit()).foregroundStyle(.white)
                }
            }
            .widgetURL(URL(string: "monemetrics://overview"))
            .containerBackground(W.ink, for: .widget)
        }
    }
}

struct NextBetWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NextBet", provider: BetProvider()) { BetWidgetView(entry: $0) }
            .configurationDisplayName("Next bet")
            .description("Countdown to :40, the last moment to change the next bet, with its size and hour type.")
            .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

// MARK: Live Activity

struct BetLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: BetActivityAttributes.self) { ctx in
            let s = ctx.state.snapshot
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    ThisHourTag(text: "THIS HOUR · \(Format.hourLabel(s.betTime))")
                    Spacer()
                    if let w = s.streak { Text("\(w) wins in a row").font(.caption).foregroundStyle(W.faint) }
                }
                HStack(alignment: .bottom) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Time left to change it").font(.caption).foregroundStyle(W.faint)
                        Text(timerInterval: Date()...max(s.deadline, Date()), countsDown: true)
                            .font(.system(size: 30, weight: .heavy).monospacedDigit()).foregroundStyle(W.yellow)
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(s.kind + (s.widthPct.map { String(format: " · %.2f%%", $0) } ?? "")).font(.caption).foregroundStyle(W.faint)
                        Text(s.betText).font(.system(size: 28, weight: .heavy).monospacedDigit()).foregroundStyle(.white)
                    }
                }
                TapRow(snap: s, locked: Date() >= s.deadline)
                HStack {
                    Text(s.note ?? "Tap a size by \(Format.time(s.deadline))")
                    Spacer()
                    Text("Goes through \(Format.time(s.betTime))")
                }.font(.caption).foregroundStyle(W.faint)
            }
            .padding(14)
            .activityBackgroundTint(W.ink)
            .activitySystemActionForegroundColor(W.yellow)
        } dynamicIsland: { ctx in
            let s = ctx.state.snapshot
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    VStack(alignment: .leading) {
                        Text(s.kind).font(.caption).foregroundStyle(W.faint)
                        Text(s.betText).font(.title3.weight(.heavy))
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    VStack(alignment: .trailing) {
                        Text("to change").font(.caption).foregroundStyle(W.faint)
                        Text(timerInterval: Date()...max(s.deadline, Date()), countsDown: true)
                            .font(.title3.weight(.heavy).monospacedDigit()).foregroundStyle(W.yellow)
                            .frame(maxWidth: 80, alignment: .trailing)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(spacing: 6) {
                        TapRow(snap: s, locked: Date() >= s.deadline)
                        Text(s.note ?? "Tap a size by \(Format.time(s.deadline)) · goes through \(Format.time(s.betTime))")
                            .font(.caption).foregroundStyle(W.faint)
                    }
                }
            } compactLeading: {
                Text(s.betText).font(.caption.weight(.bold))
            } compactTrailing: {
                Text(timerInterval: Date()...max(s.deadline, Date()), countsDown: true)
                    .font(.caption.weight(.bold).monospacedDigit()).foregroundStyle(W.yellow)
                    .frame(maxWidth: 44)
            } minimal: {
                Text(timerInterval: Date()...max(s.deadline, Date()), countsDown: true, showsHours: false)
                    .font(.caption2.weight(.bold).monospacedDigit()).foregroundStyle(W.yellow)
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
