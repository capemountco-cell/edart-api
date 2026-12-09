import SwiftUI

/// Home: today's result, this hour's decision (countdown, size, one-tap) or the bet in play, and the last bets.
/// Dark, one screen, built around the one decision made each hour.
struct NowView: View {
    @Environment(AppModel.self) private var model
    @Binding var tab: AppTab
    @State private var showWorking = false

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                if model.feed == nil {
                    if let err = model.lastError {
                        Text(friendly(err)).font(.subheadline).foregroundStyle(Theme.muted).frame(maxWidth: .infinity, minHeight: 240)
                    } else {
                        ProgressView().tint(Theme.nowRing).frame(maxWidth: .infinity, minHeight: 240)
                    }
                } else {
                    Button { showWorking = true } label: { todayCard }
                        .buttonStyle(.plain)
                        .accessibilityHint("Opens Is it working?")
                    hourCard
                    OverviewView(tab: $tab, embedded: true)
                    lastBets
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .background(Theme.ground)
        .safeAreaInset(edge: .top, spacing: 0) { header }
        .refreshable { await model.refresh() }
        .sheet(isPresented: $showWorking) { WorkingSheet() }
    }

    // MARK: Header: name and a small live / retrying pill (no banner)

    private var header: some View {
        HStack(spacing: 10) {
            Image(systemName: "chart.line.uptrend.xyaxis").font(.system(size: 18, weight: .bold)).foregroundStyle(Theme.nowRing)
                .accessibilityHidden(true)
            Text("Monemetrics").font(.headline).foregroundStyle(Theme.text)
            Spacer()
            if model.isLoading {
                ProgressView().tint(Theme.nowRing)
            } else if model.lastError == nil {
                HStack(spacing: 6) {
                    Circle().fill(Theme.upText).frame(width: 7, height: 7)
                    Text("Live · \(model.feed.map { Format.time($0.generatedAt) } ?? "")")
                }
                .font(.footnote).foregroundStyle(Theme.muted)
            } else {
                Button { Task { await model.refresh() } } label: {
                    Label("Updated \(model.feed.map { Format.time($0.generatedAt) } ?? "—") · retry", systemImage: "arrow.clockwise")
                        .font(.footnote.weight(.semibold))
                        .padding(.horizontal, 12).frame(height: 32)
                        .foregroundStyle(Theme.nowRing)
                        .background(Theme.nowFill, in: Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityHint(friendly(model.lastError ?? ""))
            }
        }
        .padding(.horizontal, 20)
        .frame(height: 52)
        .background(Theme.ground, ignoresSafeAreaEdges: .top)
    }

    private func friendly(_ err: String) -> String {
        err.localizedCaseInsensitiveContains("format") ? "Couldn't read the latest update. Pull down to try again." : err
    }

    // MARK: Today

    private var todayTrades: [Trade] {
        guard let f = model.feed else { return [] }
        let start = Analytics.calendar.startOfDay(for: model.now)
        return f.trades.filter { $0.ticker.hasPrefix(f.rules.series + "-") && $0.closedAt >= start }.sorted { $0.closedAt < $1.closedAt }
    }

    private var todayCard: some View {
        let t = model.today
        let bars = todayTrades
        let top = max(bars.map { abs($0.profitCents) }.max() ?? 1, 1)
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 4) {
                Text("Today")
                Image(systemName: "chevron.right").font(.caption2.weight(.semibold))
                Spacer()
                Text(t.moneyMakerBets == 0 ? "No bets yet" : "\(t.moneyMakerBets) bets · \(t.moneyMakerWins) won")
            }
            .font(.footnote).foregroundStyle(Theme.muted)
            HStack(alignment: .firstTextBaseline) {
                Text(Format.money(t.moneyMakerCents))
                    .font(.system(size: 44, weight: .bold, design: .rounded)).monospacedDigit()
                    .foregroundStyle(Theme.moneyText(t.moneyMakerCents))
                    .minimumScaleFactor(0.6).lineLimit(1)
                    .contentTransition(.numericText())
                Spacer()
                if model.streak > 0 { Text("\(model.streak) wins in a row").font(.footnote).foregroundStyle(Theme.muted) }
            }
            if !bars.isEmpty {
                HStack(alignment: .bottom, spacing: 3) {
                    ForEach(bars) { b in
                        RoundedRectangle(cornerRadius: 2)
                            .fill(b.won ? Theme.upText : Theme.downText)
                            .frame(height: max(3, 22 * CGFloat(abs(b.profitCents) / top)))
                            .frame(maxWidth: .infinity)
                    }
                }
                .frame(height: 22, alignment: .bottom)
                .padding(.top, 4)
                .accessibilityLabel("One bar per bet today, green won, red lost")
            }
        }
        .padding(18)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }

    // MARK: This hour (deciding) or In play

    private var hourCard: some View {
        let s = BetSnapshot.make(feed: model.feed, now: model.now)
        let inPlay = s.placed != nil
        let accent = inPlay ? Theme.upText : Theme.nowRing
        return VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text(inPlay ? "IN PLAY · \(Format.hourLabel(s.resultTime.addingTimeInterval(-900)))" : "THIS HOUR · \(Format.hourLabel(s.betTime))")
                    .font(.caption.weight(.heavy)).tracking(0.6)
                    .foregroundStyle(inPlay ? Color(red: 0.02, green: 0.18, blue: 0.11) : Color(red: 0.169, green: 0.129, blue: 0.0))
                    .padding(.horizontal, 8).padding(.vertical, 4)
                    .background(accent, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                if s.isOneTap {
                    Chip(text: inPlay ? "Raised by tap" : "Raise set", tone: .tap, icon: OneTapBadge.icon)
                } else if inPlay && s.placed?.raiseBy == "auto" {
                    Chip(text: "Auto raise", tone: .up, icon: "arrow.up.circle.fill")
                }
                Spacer()
                Text(inPlay ? "Bought \(Format.time(s.resultTime.addingTimeInterval(-900)))" : "Bet at \(Format.time(s.betTime))")
                    .font(.footnote).foregroundStyle(Theme.muted)
            }
            HStack(alignment: .bottom) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(inPlay ? "Result in" : "Time to change").font(.footnote).foregroundStyle(Theme.muted)
                    Text(timerInterval: model.now...max(inPlay ? s.resultTime : s.deadline, model.now), countsDown: true)
                        .font(.system(size: 52, weight: .bold, design: .rounded)).monospacedDigit()
                        .foregroundStyle(accent).lineLimit(1).minimumScaleFactor(0.6)
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 2) {
                    Text(inPlay ? (s.placedText ?? "") : s.kind + (s.widthPct.map { " · " + Format.pct2($0) } ?? ""))
                        .font(.footnote).foregroundStyle(Theme.muted).lineLimit(1).minimumScaleFactor(0.8)
                    Text(inPlay ? Format.stake(((s.placed?.costCents ?? 0) / 100).rounded() * 100) : "~" + s.betText)
                        .font(.system(size: 36, weight: .bold, design: .rounded)).monospacedDigit()
                        .foregroundStyle(Theme.text)
                }
            }
            if inPlay {
                Text("Held to \(Format.time(s.resultTime)). The next hour's countdown starts once the result is in.")
                    .font(.caption).foregroundStyle(Theme.muted)
            } else {
                OneTapRow(snap: s) { await model.refresh() }
                Text("Size follows the hour at \(Format.time(s.betTime)). Taps close at \(Format.time(s.deadline)). After a loss the $1 bets come first.")
                    .font(.caption).foregroundStyle(Theme.muted)
            }
        }
        .padding(18)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(accent, lineWidth: 2))
    }

    // MARK: Last bets

    private var lastBets: some View {
        let list = Array(todayTrades.reversed().prefix(3))
        return VStack(alignment: .leading, spacing: 0) {
            Text("LAST BETS").font(.caption.weight(.semibold)).tracking(0.6).foregroundStyle(Theme.muted)
                .padding(.horizontal, 4).padding(.bottom, 6)
            if list.isEmpty {
                Text("No bets yet today").font(.subheadline).foregroundStyle(Theme.muted).padding(.horizontal, 4)
            }
            ForEach(Array(list.enumerated()), id: \.element.id) { i, t in
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text("\(Format.time(t.openedAt)) · \(kindName(t))")
                            if t.isOneTap || t.isRaised {
                                Label(t.raiseBy == "auto" ? "Auto raise" : OneTapBadge.text, systemImage: t.raiseBy == "auto" ? "arrow.up.circle.fill" : OneTapBadge.icon)
                                    .font(.caption.weight(.semibold)).foregroundStyle(Theme.muted)
                            }
                        }
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                        Text(detail(t)).font(.caption).foregroundStyle(Theme.muted)
                    }
                    Spacer()
                    Text(Format.money(t.profitCents)).font(.system(.body, design: .rounded).weight(.bold)).monospacedDigit()
                        .foregroundStyle(Theme.moneyText(t.profitCents))
                }
                .padding(.horizontal, 4).padding(.vertical, 10)
                .overlay(alignment: .bottom) {
                    if i < list.count - 1 { Rectangle().fill(Color.white.opacity(0.08)).frame(height: 1) }
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func kindName(_ t: Trade) -> String {
        guard let r = model.feed?.rules else { return "" }
        switch Analytics.hourKind(widthPct: t.widthPct, rules: r) {
        case .calm: return "Calm"
        case .calmBest: return "Best calm"
        case .nearCalm: return "Near-calm"
        case .band: return "Band"
        case .other, .none: return "Other jumpy"
        }
    }

    private func detail(_ t: Trade) -> String {
        let strike = t.ticker.split(separator: "-").last.flatMap { $0.hasPrefix("T") ? Double($0.dropFirst()) : nil }
        let side = t.side == "up" ? "above" : "below"
        let s = strike.map { " $" + Int($0.rounded()).formatted() } ?? ""
        return "\(Format.stake((t.costCents / 100).rounded() * 100)) · \(side)\(s) at \(Int(t.boughtAtCents))%"
    }
}
