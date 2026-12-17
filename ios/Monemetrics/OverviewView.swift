import Charts
import SwiftUI

/// Home screen: today's result, what the bot does next, today by hour type, and how each hour type pays on a typical day.
struct OverviewView: View {
    @Environment(AppModel.self) private var model
    @Binding var tab: AppTab
    @State private var showWorking = false
    @State private var range: Analytics.MixRange = .today
    /// On the Now screen (Dec 8, owner): just the hour-type table and strip, no header or scroll of its own.
    var embedded = false

    init(tab: Binding<AppTab>, embedded: Bool = false) {
        _tab = tab
        self.embedded = embedded
    }

    var body: some View {
        if embedded {
            if model.feed != nil {
                VStack(spacing: 10) { typeTable; miniStrip }
            }
        } else {
            fullScreen
        }
    }

    private var fullScreen: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if let err = model.lastError {
                    StatusBanner(text: model.feed == nil ? err : "Showing saved data. \(err)").padding(.top, 12)
                }
                if model.feed == nil && model.lastError == nil {
                    ProgressView("Loading…").frame(maxWidth: .infinity, minHeight: 240)
                }
                if model.feed != nil {
                    typeTable.padding(.top, 12)
                    miniStrip.padding(.top, 10)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .background(Theme.ground)
        .safeAreaInset(edge: .top, spacing: 0) {
            PinnedHeader(title: "Hour types", subtitle: statusLine, live: model.lastError == nil, busy: model.isLoading)
        }
        .refreshable { await model.refresh() }
        .sheet(isPresented: $showWorking) { WorkingSheet() }
    }

    private var statusLine: String {
        guard let f = model.feed else { return "Connecting…" }
        return "Updated \(Format.time(f.generatedAt)) · Las Vegas"
    }

    // MARK: Today

    private var todayCard: some View {
        let t = model.today
        let lost = t.moneyMakerBets - t.moneyMakerWins
        let line = t.moneyMakerBets == 0 ? "No bets yet"
            : "\(t.moneyMakerWins) won · \(lost) lost · \(model.streak) wins in a row"
        return Button { showWorking = true } label: {
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 4) {
                        Text("Today · money-maker")
                        Image(systemName: "chevron.right").font(.caption2.weight(.semibold))
                    }
                    .font(.footnote.weight(.medium)).foregroundStyle(Theme.muted)
                    Text(Format.money(t.moneyMakerCents))
                        .font(.system(size: 32, weight: .bold)).monospacedDigit()
                        .foregroundStyle(Theme.moneyText(t.moneyMakerCents))
                        .minimumScaleFactor(0.6).lineLimit(1)
                        .contentTransition(.numericText())
                    Text(line).font(.footnote.monospacedDigit()).foregroundStyle(Theme.muted).lineLimit(1).minimumScaleFactor(0.8)
                }
                Spacer(minLength: 0)
                dayChart.frame(width: 112)
            }
            .padding(.horizontal, 16).padding(.vertical, 12)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens Is it working?")
    }

    private var dayChart: some View {
        let pts = model.runningToday
        let last = pts.last?.cents ?? 0
        let color = last >= 0 ? Theme.win : Theme.loss
        return Chart {
            RuleMark(y: .value("Even", 0))
                .foregroundStyle(Theme.muted.opacity(0.3))
                .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
            ForEach(pts) { p in
                LineMark(x: .value("Time", p.date), y: .value("Profit", p.cents / 100))
                    .foregroundStyle(color)
                    .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                    .interpolationMethod(.monotone)
            }
        }
        .chartYAxis(.hidden)
        .chartXAxis(.hidden)
        .frame(height: 48)
        .accessibilityLabel("Profit through today")
        .accessibilityValue(Format.money(last))
    }

    // MARK: This hour (yellow = this hour, everywhere)

    private var hourLabel: String {
        let h = Analytics.calendar.component(.hour, from: model.nextBetTime ?? model.now)
        return h == 0 ? "12 AM" : h < 12 ? "\(h) AM" : h == 12 ? "12 PM" : "\(h - 12) PM"
    }

    private var minutesToBet: String? {
        guard let t = model.nextBetTime else { return nil }
        let m = Int((t.timeIntervalSince(model.now) / 60).rounded(.up))
        return m <= 0 ? "buying now" : "in \(m) min"
    }

    private var thisHourCard: some View {
        let kindNow = model.hourKindNow
        let open = model.feed?.openPositions ?? 0
        let faint = Color.white.opacity(0.72)
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("THIS HOUR · \(hourLabel)")
                    .font(.caption.weight(.heavy)).tracking(0.6)
                    .foregroundStyle(Color(red: 0.169, green: 0.129, blue: 0.0))
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(Theme.nowRing, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                Spacer()
                Text(open == 0 ? "Nothing open right now" : "\(open) open, held to the close")
                    .font(.footnote).foregroundStyle(faint)
            }
            HStack(alignment: .bottom) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Next bet").font(.footnote).foregroundStyle(faint)
                    Text(model.nextBetTime.map(Format.time) ?? "—").font(.system(size: 26, weight: .bold)).monospacedDigit()
                    if let m = minutesToBet { Text(m).font(.footnote).foregroundStyle(faint) }
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 2) {
                    Text("If it bets now").font(.footnote).foregroundStyle(faint)
                    Text(model.nextBet.map { Format.stake($0.cents) } ?? "—").font(.system(size: 26, weight: .bold)).monospacedDigit()
                    if let k = kindNow { Text(typeName(k)).font(.footnote).foregroundStyle(faint) }
                }
            }
            // Dec 16 (the owner: "$1? Bet?"): the $1 after a loss is gone (the strong/weak split replaced it), so its line is too.
            if let k = kindNow {
                let adv = model.raiseAdvice(k)
                HStack(spacing: 8) {
                    RoundedRectangle(cornerRadius: 3).fill(Theme.kindColor(k)).frame(width: 10, height: 10)
                    Text(hourLine(k)).font(.subheadline).lineLimit(1).minimumScaleFactor(0.85)
                    Spacer(minLength: 4)
                    if let adv {
                        Text(adv.label == "Auto" ? "Raised automatically" : (adv.label == "Tap" ? "Raise only if you tap" : "Don't raise"))
                            .font(.caption.weight(.bold))
                            .foregroundStyle(adv.label != "No" ? Color(red: 0.498, green: 0.878, blue: 0.651) : Color(red: 1.0, green: 0.851, blue: 0.627))
                            .padding(.horizontal, 8).padding(.vertical, 3)
                            .background(adv.label != "No" ? Color(red: 0.090, green: 0.239, blue: 0.153) : Color(red: 0.227, green: 0.165, blue: 0.071), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                    }
                }
                .padding(.horizontal, 10).padding(.vertical, 8)
                .background(Color.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                if let p = payoff(k), let c = p.row.centsPerDollar, c < 0 {
                    lossWarning(k, period: p.period, row: p.row, cents: c)
                }
            }
            OneTapRow(snap: BetSnapshot.make(feed: model.feed, now: model.now)) { await model.refresh() }
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 14).padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.ink, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Theme.nowRing, lineWidth: 3).padding(-3))
        .padding(3)
        .accessibilityElement(children: .combine)
    }

    private func typeName(_ k: Analytics.HourKind) -> String { k == .other ? "Wild" : shortName(k) }

    // MARK: One table: bet size, today, can I raise it

    private var typeTable: some View {
        let rules = model.feed?.rules
        let kinds = Analytics.byWinRate(Analytics.listedKinds(rules), model.feed?.kindRates)
        let today = model.kindsToday
        let now = model.hourKindNow.map { $0 == .none ? Analytics.HourKind.other : $0 }
        return VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
                Text("HOUR TYPE").frame(maxWidth: .infinity, alignment: .leading)
                Text("BET").frame(width: 56, alignment: .trailing)
                Text("TODAY").frame(width: 66, alignment: .trailing)
                Text("RAISE?").frame(width: 52, alignment: .trailing)
            }
            .font(.caption2.weight(.semibold)).tracking(0.3).foregroundStyle(Theme.muted)
            .padding(.horizontal, 10).padding(.bottom, 4)
            ForEach(kinds, id: \.self) { k in
                let d = today.first { $0.kind == k }
                let on = k == now
                let adv = model.raiseAdvice(k)
                let bets = d?.bets ?? 0
                // Each type shows its live win rate (since Dec 9, updated each midnight PT) first, then today.
                let rate: String? = Analytics.rateText(k, model.feed?.kindRates)
                let todayText = bets == 0 ? nil : ((d?.losses ?? 0) == 0 ? "\(d?.wins ?? 0) of \(bets) today" : "\(bets) today · \(d?.losses ?? 0) lost")
                let detail = [rate, todayText].compactMap { $0 }.joined(separator: " · ")
                Button { tab = .bets } label: {
                    HStack(spacing: 6) {
                        HStack(spacing: 8) {
                            RoundedRectangle(cornerRadius: 3).fill(Theme.kindColor(k)).frame(width: 10, height: 10)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(typeName(k)).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text).lineLimit(1)
                                Text(on ? "Now · \(detail)" : detail)
                                    .font(.caption.weight(on ? .semibold : .regular)).monospacedDigit()
                                    .foregroundStyle(on ? Theme.nowText : ((d?.profitCents ?? 0) < 0 && bets > 0 ? Theme.downText : Theme.muted))
                                    .lineLimit(1).minimumScaleFactor(0.8)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Text(rules.flatMap { Analytics.betCents(for: k, rules: $0, balanceCents: model.feed?.balanceCents) }.map(Format.stake) ?? "—")
                            .font(.subheadline.weight(.semibold)).monospacedDigit().foregroundStyle(Theme.text)
                            .frame(width: 56, alignment: .trailing)
                        Text(bets == 0 ? "—" : Format.money(d?.profitCents ?? 0))
                            .font(.subheadline.weight(.bold)).monospacedDigit()
                            .foregroundStyle(bets == 0 ? Theme.muted : Theme.moneyText(d?.profitCents ?? 0))
                            .lineLimit(1).minimumScaleFactor(0.7)
                            .frame(width: 66, alignment: .trailing)
                        Text(adv?.label ?? "—")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(adv?.ok == true ? Theme.upText : Theme.text.opacity(0.7))
                            .padding(.horizontal, 8).padding(.vertical, 3)
                            .background(adv?.ok == true ? Theme.upFill : Theme.soft, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                            .frame(width: 52, alignment: .trailing)
                    }
                    .padding(.horizontal, 10).padding(.vertical, 7)
                    .frame(minHeight: 44)
                    .background(on ? Theme.nowFill : .clear, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(on ? Theme.nowRing : .clear, lineWidth: 2))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityHint(adv?.reason ?? "")
            }
            Text("Today is since midnight, after fees. Changes can't go live from :44 to :47. App \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?").")
                .font(.caption2).foregroundStyle(Theme.muted).padding(.horizontal, 10).padding(.top, 4)
        }
        .padding(.horizontal, 6).padding(.vertical, 10)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    // MARK: Compact hour strip

    private var miniStrip: some View {
        let m = mixNumbers
        let nowHour = Analytics.calendar.component(.hour, from: model.nextBetTime ?? model.now)
        let unit: CGFloat = 46 / CGFloat(max(m.days, 1))
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("When each type happens").font(.footnote.weight(.semibold)).foregroundStyle(Theme.text)
                Spacer()
                Text("last \(m.days) days").font(.footnote).foregroundStyle(Theme.muted)
            }
            HStack(alignment: .bottom, spacing: 3) {
                ForEach(0..<24, id: \.self) { h in
                    let c = h < m.byHour.count ? m.byHour[h] : [0, 0, 0]
                    let none = max(0, m.days - c.reduce(0, +))
                    VStack(spacing: 0) {
                        Rectangle().fill(Theme.kindColor(.none)).frame(height: CGFloat(none) * unit)
                        Rectangle().fill(Theme.kindColor(.other)).frame(height: CGFloat(c[2]) * unit)
                        Rectangle().fill(Theme.kindColor(.band)).frame(height: CGFloat(c[1]) * unit)
                        Rectangle().fill(Theme.kindColor(.nearCalm)).frame(height: CGFloat(c.count > 3 ? c[3] : 0) * unit)
                        Rectangle().fill(Theme.kindColor(.calm)).frame(height: CGFloat(c[0]) * unit)
                    }
                    .frame(maxWidth: .infinity)
                    .clipShape(RoundedRectangle(cornerRadius: 3, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 5).stroke(h == nowHour ? Theme.nowRing : .clear, lineWidth: 2.5).padding(-3))
                }
            }
            .frame(height: 48, alignment: .bottom)
            .accessibilityLabel("Hour types by hour of day; this hour is outlined in yellow")
            HStack {
                Text("12 AM"); Spacer(); Text("6 AM"); Spacer(); Text("12 PM"); Spacer(); Text("6 PM"); Spacer(); Text("11 PM")
            }
            .font(.caption2).foregroundStyle(Theme.muted)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private func hourLine(_ k: Analytics.HourKind) -> String {
        let w = model.feed?.hour?.widthPct.map { " (width \(Format.pct2($0)))" } ?? ""
        switch k {
        case .calm: return "This hour is calm\(w)"
        case .calmBest: return "This hour is best calm\(w)"
        case .nearCalm: return "This hour is Mild\(w)"
        case .band: return "This hour is Choppy\(w)"
        case .other, .none: return "This hour is jumpy\(w)"
        }
    }

    /// How a type pays per $1: the last 7 logged days (live bets only; no replay numbers since Dec 9 PM PT).
    private func payoff(_ k: Analytics.HourKind) -> (row: Analytics.HourMixRow, period: String)? {
        if let live = model.liveHourMix, live.bets > 0,
           let r = live.rows.first(where: { $0.kind == k }), r.centsPerDollar != nil {
            return (r, "Last \(live.days) days")
        }
        return nil
    }

    private func losesMoney(_ k: Analytics.HourKind) -> Bool {
        (payoff(k)?.row.centsPerDollar ?? 0) < 0
    }

    /// Orange strip on the next-bet card when the coming hour is a type that loses money.
    private func lossWarning(_ k: Analytics.HourKind, period: String, row: Analytics.HourMixRow, cents: Double) -> some View {
        let name = k == .other ? "Wild" : shortName(k)
        let won = row.winPct.map { " won \(Format.pct1($0)) and" } ?? ""
        let stake = model.feed.flatMap { Analytics.betCents(for: k, rules: $0.rules, balanceCents: $0.balanceCents) }.map { " The bet is held at \(Format.stake($0))." } ?? ""
        return HStack(alignment: .top, spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(Color(red: 0.961, green: 0.710, blue: 0.337))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text("\(name) hour · this type loses money")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(Color(red: 1.0, green: 0.851, blue: 0.627))
                Text("\(period), \(name.lowercased()) hours\(won) lost \(String(format: "%.1f", abs(cents)))¢ per $1 after fees.\(stake)")
                    .font(.footnote)
                    .foregroundStyle(Color(red: 0.922, green: 0.827, blue: 0.682))
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(red: 0.227, green: 0.165, blue: 0.071), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color(red: 0.420, green: 0.290, blue: 0.086), lineWidth: 1))
        .accessibilityElement(children: .combine)
    }

    private func shortName(_ k: Analytics.HourKind) -> String {
        switch k {
        case .calm: return "Still"
        case .calmBest: return "Sweet spot"
        case .nearCalm: return "Mild"
        case .band: return "Choppy"
        case .other: return "Other"
        case .none: return "No bet"
        }
    }

    // MARK: Today by hour type

    private var kindList: some View {
        let rows = model.kindsToday.sorted { a, b in a.bets == b.bets ? a.kind == .calm : a.bets > b.bets }
        return SoftCard {
            VStack(spacing: 0) {
                ForEach(Array(rows.enumerated()), id: \.element.id) { i, d in
                    Button { tab = .bets } label: {
                        KindRow(day: d, betCents: model.feed.flatMap { Analytics.betCents(for: d.kind, rules: $0.rules, balanceCents: $0.balanceCents) }, losesMoney: losesMoney(d.kind))
                    }
                    .buttonStyle(.plain)
                    if i < rows.count - 1 { Divider().padding(.leading, 44) }
                }
            }
        }
    }

    // MARK: A typical day

    private var mixNumbers: (rows: [Analytics.HourMixRow], byHour: [[Int]], days: Int, perDay: Double, bets: Int?) {
        if let live = model.liveHourMix, live.bets > 0 {
            return (live.rows, live.byHour, live.days, live.betsPerDay, live.bets)
        }
        return (Analytics.hourMix, Analytics.hourMixByHour, Analytics.hourMixDays, Analytics.hourMixBetsPerDay, nil)
    }

    private var rangeSubtitle: String {
        switch range {
        case .today: return "Since midnight · live"
        case .day: return "Last 24 hours"
        case .week: return String(format: "%.1f bets a day", mixNumbers.perDay)
        }
    }

    private var typicalDayCard: some View {
        let m = mixNumbers
        return SoftCard {
            VStack(alignment: .leading, spacing: 18) {
                mixPicker
                if range == .week {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("How the 24 hours split").font(.footnote).foregroundStyle(Theme.muted)
                        GeometryReader { g in
                            let total = max(m.rows.reduce(0) { $0 + $1.hoursPerDay }, 1)
                            let gaps = CGFloat(max(m.rows.count - 1, 0)) * 2
                            HStack(spacing: 2) {
                                ForEach(m.rows) { r in
                                    Rectangle().fill(Theme.kindColor(r.kind))
                                        .frame(width: max(0, (g.size.width - gaps) * r.hoursPerDay / total))
                                }
                            }
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        }
                        .frame(height: 14)
                        .accessibilityHidden(true)
                    }
                    mixTable(m.rows)
                } else {
                    periodList(model.kinds(range))
                }
                byHourStrip(m.byHour, days: m.days)
                Text(m.bets.map { "Hour strip from \($0) logged money-maker bets in the last \(m.days) days." }
                     ?? "Hour strip from the 31-day replay of the money-maker rule.")
                    .font(.caption).foregroundStyle(Theme.muted)
            }
            .padding(20)
        }
    }

    /// Today / 24 hours: one row per hour type with wins and money won or lost; a losing type is tinted and says so.
    private func periodList(_ days: [Analytics.KindDay]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(days.enumerated()), id: \.element.id) { i, d in
                let loses = d.bets > 0 && d.profitCents < 0
                let stake = model.feed.flatMap { Analytics.betCents(for: d.kind, rules: $0.rules, balanceCents: $0.balanceCents) }
                let name = d.kind == .other ? "Wild" : shortName(d.kind)
                let detail = d.bets == 0 ? "No bets yet" : (d.losses == 0 ? "\(d.wins) of \(d.bets) won" : "\(d.bets) bet\(d.bets == 1 ? "" : "s") · \(d.losses) lost")
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 12) {
                        RoundedRectangle(cornerRadius: 3).fill(Theme.kindColor(d.kind)).frame(width: 10, height: 10)
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 6) {
                                Text(name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
                                    .lineLimit(1).fixedSize().layoutPriority(1)
                                if let stake { Text("· \(Format.stake(stake)) each").font(.subheadline).foregroundStyle(Theme.muted).lineLimit(1) }
                            }
                            Text(detail).font(.footnote.monospacedDigit()).foregroundStyle(Theme.muted)
                        }
                        Spacer(minLength: 8)
                        Text(d.bets == 0 ? "—" : Format.money(d.profitCents))
                            .font(.body.weight(.bold).monospacedDigit())
                            .foregroundStyle(d.bets == 0 ? Theme.muted : Theme.moneyText(d.profitCents))
                    }
                    if loses {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Losing money over this period").font(.footnote.weight(.bold)).foregroundStyle(Theme.downText)
                            if let stake {
                                Text("Each loss wipes out many small wins. That's why it bets \(Format.stake(stake)).")
                                    .font(.footnote).foregroundStyle(Color(red: 0.361, green: 0.267, blue: 0.133))
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .padding(.leading, 22)
                    }
                }
                .padding(.vertical, loses ? 10 : 12)
                .padding(.horizontal, loses ? 8 : 0)
                .background(loses ? Color(red: 1.0, green: 0.965, blue: 0.918) : .clear, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .padding(.horizontal, loses ? -8 : 0)
                .accessibilityElement(children: .combine)
                if i < days.count - 1 && !loses { Divider() }
            }
            Text("Money won or lost after fees.")
                .font(.caption).foregroundStyle(Theme.muted).padding(.top, 8)
        }
    }

    private var mixPicker: some View {
        HStack(spacing: 3) {
            ForEach(Analytics.MixRange.allCases) { r in
                let on = r == range
                Button { withAnimation(.snappy) { range = r } } label: {
                    Text(r.rawValue)
                        .font(.subheadline.weight(on ? .semibold : .medium))
                        .foregroundStyle(Theme.text)
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .background(on ? Theme.surface2 : Color.clear, in: Capsule())
                        .shadow(color: on ? Theme.ink.opacity(0.08) : .clear, radius: 2, y: 1)
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(3)
        .background(Theme.soft, in: Capsule())
    }

    /// One row per hour type. A type that loses money over the period is tinted and says why it bets small.
    private func mixTable(_ rows: [Analytics.HourMixRow]) -> some View {
        let losers = rows.filter { ($0.centsPerDollar ?? 0) < 0 }.count
        return VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.element.id) { i, r in
                let loses = (r.centsPerDollar ?? 0) < 0
                if loses {
                    VStack(alignment: .leading, spacing: 4) {
                        mixRow(r, loses: true)
                        Text(lossExplainer(r, only: losers == 1))
                            .font(.footnote)
                            .foregroundStyle(Color(red: 0.361, green: 0.267, blue: 0.133))
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.leading, 22)
                    }
                    .padding(.horizontal, 8).padding(.top, 2).padding(.bottom, 12)
                    .background(Color(red: 1.0, green: 0.965, blue: 0.918), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color(red: 0.953, green: 0.827, blue: 0.643), lineWidth: 1))
                    .padding(.horizontal, -8).padding(.vertical, 6)
                } else {
                    mixRow(r, loses: false)
                    if i < rows.count - 1, (rows[i + 1].centsPerDollar ?? 0) >= 0 { Divider() }
                }
            }
            Text("Per $1 is the profit on each dollar bet, after fees, over the last 7 days.")
                .font(.caption).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true).padding(.top, 8)
        }
    }

    private func mixRow(_ r: Analytics.HourMixRow, loses: Bool) -> some View {
        let stake = model.feed.flatMap { Analytics.betCents(for: r.kind, rules: $0.rules, balanceCents: $0.balanceCents) }
        let detail: String = r.kind == .none
            ? String(format: "%.1fh a day · no strike at 90–95%%", r.hoursPerDay)
            : String(format: "%.1fh a day", r.hoursPerDay) + (r.winPct.map { " · \(Format.pct1($0)) won" } ?? "")
        return HStack(spacing: 12) {
            RoundedRectangle(cornerRadius: 3).fill(Theme.kindColor(r.kind)).frame(width: 10, height: 10)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(r.kind == .other ? "Wild" : shortName(r.kind))
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text).lineLimit(1)
                        .fixedSize().layoutPriority(1)
                    if r.kind != .none, let stake {
                        Tag(text: "Bet \(Format.stake(stake))", fg: Theme.text.opacity(0.75), bg: Theme.soft)
                    }
                    if loses { Tag(text: "Losing money", fg: Theme.downText, bg: Theme.downFill) }
                }
                Text(detail).font(.footnote.monospacedDigit()).foregroundStyle(Theme.muted).lineLimit(1).minimumScaleFactor(0.85)
            }
            Spacer(minLength: 8)
            if let c = r.centsPerDollar {
                VStack(alignment: .trailing, spacing: 1) {
                    Text((c >= 0 ? "+" : "−") + String(format: "%.1f¢", abs(c)))
                        .font(.body.weight(.bold).monospacedDigit())
                        .foregroundStyle(c >= 0 ? Theme.upText : Theme.downText)
                    Text("per $1").font(.caption2).foregroundStyle(Theme.muted)
                }
            } else {
                Text("—").foregroundStyle(Theme.muted)
            }
        }
        .padding(.vertical, 12)
        .accessibilityElement(children: .combine)
    }

    private func lossExplainer(_ r: Analytics.HourMixRow, only: Bool) -> String {
        var s = only ? "The only hour type that loses money." : "This hour type loses money."
        if let w = r.winPct, w < 100 {
            s += " About 1 in \(Int((100 / (100 - w)).rounded())) of these bets loses, and each loss wipes out many wins."
        }
        if let stake = model.feed.flatMap({ Analytics.betCents(for: r.kind, rules: $0.rules, balanceCents: $0.balanceCents) }) {
            s += " That's why it bets \(Format.stake(stake))."
        }
        return s
    }

    private func byHourStrip(_ byHour: [[Int]], days: Int) -> some View {
        let nowHour = Analytics.calendar.component(.hour, from: model.now)
        let unit: CGFloat = 84 / CGFloat(max(days, 1))
        return VStack(alignment: .leading, spacing: 8) {
            Text("When each type happens").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
            Text("One column per hour of the day, Las Vegas time. The yellow column is this hour.")
                .font(.caption).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            HStack(alignment: .bottom, spacing: 2) {
                ForEach(0..<24, id: \.self) { h in
                    let c = h < byHour.count ? byHour[h] : [0, 0, 0]
                    let none = max(0, days - c.reduce(0, +))
                    VStack(spacing: 0) {
                        Rectangle().fill(Theme.kindColor(.none)).frame(height: CGFloat(none) * unit)
                        Rectangle().fill(Theme.kindColor(.other)).frame(height: CGFloat(c[2]) * unit)
                        Rectangle().fill(Theme.kindColor(.band)).frame(height: CGFloat(c[1]) * unit)
                        Rectangle().fill(Theme.kindColor(.nearCalm)).frame(height: CGFloat(c.count > 3 ? c[3] : 0) * unit)
                        Rectangle().fill(Theme.kindColor(.calm)).frame(height: CGFloat(c[0]) * unit)
                    }
                    .frame(maxWidth: .infinity)
                    .clipShape(RoundedRectangle(cornerRadius: 3, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 4).stroke(h == nowHour ? Theme.nowRing : .clear, lineWidth: 2.5).padding(-2))
                }
            }
            .frame(height: 88, alignment: .bottom)
            .accessibilityLabel("Hour types by hour of day")
            HStack {
                ForEach(["12 AM", "6 AM", "12 PM", "6 PM", "11 PM"], id: \.self) { l in
                    Text(l)
                    if l != "11 PM" { Spacer() }
                }
            }
            .font(.caption2).foregroundStyle(Theme.muted)
            HStack(spacing: 14) {
                ForEach(Analytics.listedKinds(model.feed?.rules) + [.none]) { k in
                    HStack(spacing: 6) {
                        RoundedRectangle(cornerRadius: 3).fill(Theme.kindColor(k)).frame(width: 10, height: 10)
                        Text(k == .other ? "Wild" : shortName(k))
                    }
                }
            }
            .font(.caption).foregroundStyle(Theme.muted)
        }
    }

    private func sectionTitle(_ s: String) -> some View {
        Text(s).font(.title3.weight(.semibold)).foregroundStyle(Theme.text).padding(.horizontal, 4)
            .accessibilityAddTraits(.isHeader)
    }
}

/// One row per hour type for today: colour, wins, a bar per bet, and money won.
struct KindRow: View {
    var day: Analytics.KindDay
    var betCents: Double?
    var losesMoney: Bool = false

    var body: some View {
        HStack(spacing: 12) {
            RoundedRectangle(cornerRadius: 3).fill(Theme.kindColor(day.kind)).frame(width: 12, height: 12)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(title).font(.body.weight(.semibold)).foregroundStyle(Theme.text).lineLimit(1)
                    if losesMoney { Tag.losesMoney }
                }
                Text(subtitle).font(.footnote).foregroundStyle(day.bets == 0 ? Theme.muted : (day.losses == 0 ? Theme.upText : Theme.downText))
                    .lineLimit(1).minimumScaleFactor(0.85)
            }
            Spacer(minLength: 8)
            bars.frame(width: 72, height: 28)
            Text(day.bets == 0 ? "—" : Format.money(day.profitCents))
                .font(.body.weight(.semibold)).monospacedDigit()
                .foregroundStyle(day.bets == 0 ? Theme.muted : Theme.moneyText(day.profitCents))
                .frame(minWidth: 64, alignment: .trailing)
        }
        .padding(.horizontal, 20).padding(.vertical, 14)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var title: String {
        switch day.kind {
        case .calm: return "Still"
        case .calmBest: return "Sweet spot"
        case .nearCalm: return "Mild"
        case .band: return "Choppy"
        case .other, .none: return "Wild"
        }
    }

    private var subtitle: String {
        let size = betCents.map { " · \(Format.stake($0)) each" } ?? ""
        if day.bets == 0 { return "None yet\(size)" }
        if day.losses == 0 { return "\(day.wins) of \(day.bets) won\(size)" }
        return "\(day.losses) lost of \(day.bets)\(size)"
    }

    @ViewBuilder private var bars: some View {
        if day.profits.isEmpty {
            Color.clear
        } else {
            let top = max(day.profits.map { abs($0) }.max() ?? 1, 1)
            // Thin fixed-width bars, newest on the right, so one bet is one bar, not a block.
            HStack(alignment: .bottom, spacing: 2) {
                Spacer(minLength: 0)
                ForEach(Array(day.profits.suffix(14).enumerated()), id: \.offset) { _, p in
                    RoundedRectangle(cornerRadius: 1.5, style: .continuous)
                        .fill(p > 0 ? Theme.upBar : Theme.downBar)
                        .frame(width: 3, height: max(3, 28 * abs(p) / top))
                }
            }
            .accessibilityHidden(true)
        }
    }
}

/// Small rounded label, e.g. "Bet $5" or "Loses money".
struct Tag: View {
    var text: String
    var fg: Color
    var bg: Color

    static var losesMoney: Tag { Tag(text: "Loses money", fg: Theme.downText, bg: Theme.downFill) }

    var body: some View {
        Text(text)
            .font(.caption2.weight(.bold))
            .foregroundStyle(fg)
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, 7).padding(.vertical, 3)
            .background(bg, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }
}


/// One-tap sizes in the This hour card: set the next bet's size before :44 (same server call as the Live Activity buttons).
struct OneTapRow: View {
    var snap: BetSnapshot
    var refresh: () async -> Void
    @State private var hasPin = OneTapPIN.get() != nil
    @State private var showPin = false
    @State private var pin = ""
    @State private var busy = false
    @State private var note: String?
    /// Dec 16 (the owner: "it did work but there is a delay"): the tapped state shows at once, before the server answers;
    /// .some(nil) = undone, .some(200) = lowered. Cleared once the feed has caught up.
    @State private var optimistic: Double??

    private var shown: BetSnapshot {
        guard let o = optimistic else { return snap }
        var s = snap
        s.overrideCents = o
        return s
    }

    var body: some View {
        let snap = shown
        VStack(alignment: .leading, spacing: 10) {
            if !hasPin {
                Button { showPin = true } label: {
                    Text("Set up Lower").font(.body.weight(.bold)).frame(maxWidth: .infinity, minHeight: 52)
                        .foregroundStyle(.black).background(Theme.upText, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                .buttonStyle(.plain)
            } else if Date() >= snap.deadline {
                Text("Locked: the \(Format.time(snap.betTime)) bet goes through at \(snap.betText)").font(.footnote).foregroundStyle(Theme.muted)
            } else {
                // Dec 16 (the owner: "if it's risky we want to be able to one tap lower a bet"): Lower replaced Raise.
                Group {
                    if snap.lowerTapped || snap.raiseTapped {
                        HStack(spacing: 8) {
                            Label(snap.lowerTapped ? snap.lowerSetText : snap.raiseSetText, systemImage: "checkmark.circle.fill").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.upText)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            Button { Task { await send(0) } } label: {
                                Text("Undo").font(.body.weight(.semibold)).frame(minWidth: 88, minHeight: 48)
                                    .foregroundStyle(Theme.text).background(Theme.raised, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.hairline, lineWidth: 1))
                            }
                            .buttonStyle(.plain)
                        }
                    } else if let t = snap.lowerButtonText {
                        Button { Task { await send(1) } } label: {
                            // Dec 16 (the owner, /design: "tied to every other element"): the same 14-point corners as the cards
                            // above it, tinted with the hour's risk colour so it reads as the answer to the warning.
                            let risky = (snap.signs?.count ?? 0) > 0
                            Label(t, systemImage: "arrow.down.circle.fill").font(.body.weight(.bold)).frame(maxWidth: .infinity, minHeight: 52)
                                .foregroundStyle(risky ? Theme.downText : Theme.text)
                                .background(risky ? Theme.downText.opacity(0.14) : Theme.raised, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(risky ? Theme.downText.opacity(0.45) : Theme.hairline, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint("Cuts the \(Format.time(snap.betTime)) bet to a quarter. You can undo it until \(Format.time(snap.tapDeadline)).")
                    } else {
                        Text("The bot skips this hour: 2 or more warning signs").font(.footnote).foregroundStyle(Theme.muted)
                    }
                }
                .disabled(busy)
            }
            if let note { Text(note).font(.footnote).foregroundStyle(Theme.light) }
        }
        .sheet(isPresented: $showPin) {
            NavigationStack {
                Form {
                    Section {
                        SecureField("PIN", text: $pin).textContentType(.password)
                    } footer: {
                        Text("The same PIN you saved as MONEMETRICS_PIN in Supabase (Edge Functions › Secrets). It stays on this phone.")
                    }
                }
                .navigationTitle("Lower PIN")
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { showPin = false } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Save") {
                            OneTapPIN.set(pin.trimmingCharacters(in: .whitespaces)); hasPin = OneTapPIN.get() != nil; pin = ""; showPin = false
                            UIApplication.shared.registerForRemoteNotifications() // registers the :45 push with the new PIN
                        }
                            .disabled(pin.count < 6)
                    }
                }
            }
            .presentationDetents([.medium])
        }
    }

    private func send(_ cents: Int) async {
        busy = true
        defer { busy = false }
        withAnimation(.snappy) { optimistic = .some(cents > 0 ? BetSnapshot.lowerMarker : nil) }
        note = cents > 0 ? "Lowering…" : "Undoing…"
        switch await OneTapClient.send(cents: cents) {
        case .success(let c): note = c == nil ? "Lower undone: the \(Format.time(snap.betTime)) bet is back to its normal size" : "Lowered: the \(Format.time(snap.betTime)) bet goes in at a quarter"
        case .failure(let e):
            withAnimation(.snappy) { optimistic = nil }
            note = e.localizedDescription
            if note == "Wrong PIN" { OneTapPIN.set(nil); hasPin = false }
        }
        await refresh()
        optimistic = nil
    }
}
