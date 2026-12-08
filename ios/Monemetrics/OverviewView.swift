import Charts
import SwiftUI

/// Home screen: today's result, what the bot does next, today by hour type, and how each hour type pays on a typical day.
struct OverviewView: View {
    @Environment(AppModel.self) private var model
    @Binding var tab: AppTab
    @State private var showWorking = false
    @State private var mixLive = true

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                header
                if let err = model.lastError {
                    StatusBanner(text: model.feed == nil ? err : "Showing saved data. \(err)").padding(.top, 12)
                }
                if model.feed == nil && model.lastError == nil {
                    ProgressView("Loading…").frame(maxWidth: .infinity, minHeight: 240)
                }
                if model.feed != nil {
                    todayCard.padding(.top, 12)
                    nextBetCard.padding(.top, 12)
                    sectionTitle("Today by hour type").padding(.top, 28)
                    kindList.padding(.top, 10)
                    HStack(alignment: .firstTextBaseline) {
                        sectionTitle("A typical day")
                        Spacer()
                        Text(String(format: "%.1f bets a day", mixNumbers.perDay)).font(.footnote).foregroundStyle(Theme.muted)
                    }
                    .padding(.top, 28)
                    typicalDayCard.padding(.top, 10)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .background(Theme.ground)
        .safeAreaInset(edge: .top, spacing: 0) { StatusBarBackdrop() }
        .refreshable { await model.refresh() }
        .sheet(isPresented: $showWorking) { WorkingSheet() }
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 12) {
            Text("M")
                .font(.headline)
                .foregroundStyle(.white)
                .frame(width: 40, height: 40)
                .background(Theme.ink, in: Circle())
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text("Monemetrics").font(.headline).foregroundStyle(Theme.ink)
                HStack(spacing: 6) {
                    Circle().fill(model.lastError == nil ? Theme.win : Color.orange).frame(width: 7, height: 7)
                    Text(statusLine).font(.footnote).foregroundStyle(Theme.muted)
                }
            }
            Spacer()
            if model.isLoading { ProgressView().frame(width: 44, height: 44) }
        }
        .frame(minHeight: 56)
        .padding(.top, 8)
    }

    private var statusLine: String {
        guard let f = model.feed else { return "Connecting…" }
        return "Betting · updated \(Format.time(f.generatedAt))"
    }

    // MARK: Today

    private var todayCard: some View {
        let t = model.today
        let lost = t.moneyMakerBets - t.moneyMakerWins
        return SoftCard {
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("Today · money-maker").font(.subheadline).foregroundStyle(Theme.muted)
                    Spacer()
                    Button { showWorking = true } label: {
                        HStack(spacing: 4) { Text("Is it working?"); Image(systemName: "chevron.right").font(.caption.weight(.semibold)) }
                            .font(.subheadline.weight(.medium)).foregroundStyle(Theme.ink)
                            .frame(minHeight: 44)
                    }
                    .buttonStyle(.plain)
                }
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text(Format.money(t.moneyMakerCents))
                        .font(.system(size: 44, weight: .semibold)).monospacedDigit()
                        .foregroundStyle(Theme.ink)
                        .minimumScaleFactor(0.6).lineLimit(1)
                        .contentTransition(.numericText())
                    Spacer(minLength: 0)
                    if t.moneyMakerBets > 0 {
                        Chip(text: lost == 0 ? "\(t.moneyMakerWins) of \(t.moneyMakerBets) won" : "\(t.moneyMakerWins) won · \(lost) lost",
                             tone: t.moneyMakerCents >= 0 ? .up : .down)
                    } else {
                        Chip(text: "No bets yet", tone: .plain)
                    }
                }
                dayChart.padding(.top, 6)
            }
            .padding(20)
        }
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
                AreaMark(x: .value("Time", p.date), y: .value("Profit", p.cents / 100))
                    .foregroundStyle(color.opacity(0.10))
                    .interpolationMethod(.monotone)
                LineMark(x: .value("Time", p.date), y: .value("Profit", p.cents / 100))
                    .foregroundStyle(color)
                    .lineStyle(StrokeStyle(lineWidth: 2.25, lineCap: .round, lineJoin: .round))
                    .interpolationMethod(.monotone)
            }
        }
        .chartYAxis(.hidden)
        .chartXAxis {
            AxisMarks(values: .stride(by: .hour, count: 6)) { v in
                AxisValueLabel {
                    if let d = v.as(Date.self) { Text(Format.hourLabel(d)).font(.caption2).foregroundStyle(Theme.muted) }
                }
            }
        }
        .frame(height: 84)
        .accessibilityLabel("Profit through today")
        .accessibilityValue(Format.money(last))
    }

    // MARK: Next bet

    private var nextBetCard: some View {
        let kindNow = model.hourKindNow
        let open = model.feed?.openPositions ?? 0
        let faint = Color.white.opacity(0.72)
        return VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Next bet").font(.footnote).foregroundStyle(faint)
                    Text(model.nextBetTime.map(Format.time) ?? "—").font(.system(size: 30, weight: .semibold))
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 4) {
                    Text("If it bets now").font(.footnote).foregroundStyle(faint)
                    Text(model.nextBet.map { Format.stake($0.cents) } ?? "—").font(.system(size: 30, weight: .semibold))
                }
            }
            if let k = kindNow {
                HStack(spacing: 8) {
                    RoundedRectangle(cornerRadius: 3).fill(Theme.kindColor(k)).frame(width: 10, height: 10)
                    Text(hourLine(k)).font(.subheadline)
                }
                if let p = payoff(k), let c = p.row.centsPerDollar, c < 0 {
                    lossWarning(k, period: p.period, row: p.row, cents: c)
                }
            }
            if let w = model.comebackWins, let c = model.feed?.rules.comeback {
                Text("After a loss: \(Format.stake(c.smallCents)) bets until \(c.wins) wins in a row (\(w) so far)")
                    .font(.subheadline).foregroundStyle(faint)
            } else if let r = model.feed?.rules {
                HStack(spacing: 6) {
                    ForEach([Analytics.HourKind.calm, .band, .other]) { k in
                        let on = k == kindNow
                        VStack(alignment: .leading, spacing: 2) {
                            Text(on ? "\(shortName(k)) · now" : shortName(k)).font(.caption).foregroundStyle(on ? Theme.muted : faint)
                            Text(Analytics.betCents(for: k, rules: r).map(Format.stake) ?? "—").font(.headline)
                        }
                        .foregroundStyle(on ? Theme.ink : .white)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 12).padding(.vertical, 10)
                        .background(on ? Color.white : Color.white.opacity(0.10), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .strokeBorder(on && losesMoney(k) ? Theme.kindColor(.band) : .clear, lineWidth: 2))
                    }
                }
            }
            Text(open == 0 ? "Nothing open right now · \(model.streak) wins in a row"
                           : "\(open) bet\(open == 1 ? "" : "s") open, held to the close · \(model.streak) wins in a row")
                .font(.footnote).foregroundStyle(faint)
        }
        .foregroundStyle(.white)
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.ink, in: RoundedRectangle(cornerRadius: Theme.bigRadius, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private func hourLine(_ k: Analytics.HourKind) -> String {
        let w = model.feed?.hour?.widthPct.map { " (width \(Format.pct2($0)))" } ?? ""
        switch k {
        case .calm: return "This hour is calm\(w)"
        case .band: return "This hour is a band hour\(w)"
        case .other, .none: return "This hour is jumpy\(w)"
        }
    }

    /// How a type pays per $1: the last 7 logged days when there are any, else the 31-day replay.
    private func payoff(_ k: Analytics.HourKind) -> (row: Analytics.HourMixRow, period: String)? {
        if let live = model.liveHourMix, live.bets > 0,
           let r = live.rows.first(where: { $0.kind == k }), r.centsPerDollar != nil {
            return (r, "Last \(live.days) days")
        }
        if let r = Analytics.hourMix.first(where: { $0.kind == k }), r.centsPerDollar != nil {
            return (r, "In the 31-day replay")
        }
        return nil
    }

    private func losesMoney(_ k: Analytics.HourKind) -> Bool {
        (payoff(k)?.row.centsPerDollar ?? 0) < 0
    }

    /// Orange strip on the next-bet card when the coming hour is a type that loses money.
    private func lossWarning(_ k: Analytics.HourKind, period: String, row: Analytics.HourMixRow, cents: Double) -> some View {
        let name = k == .other ? "Other jumpy" : shortName(k)
        let won = row.winPct.map { " won \(Format.pct1($0)) and" } ?? ""
        let stake = model.feed.flatMap { Analytics.betCents(for: k, rules: $0.rules) }.map { " The bet is held at \(Format.stake($0))." } ?? ""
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
        case .calm: return "Calm"
        case .band: return "Band"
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
                        KindRow(day: d, betCents: model.feed.flatMap { Analytics.betCents(for: d.kind, rules: $0.rules) }, losesMoney: losesMoney(d.kind))
                    }
                    .buttonStyle(.plain)
                    if i < rows.count - 1 { Divider().padding(.leading, 44) }
                }
            }
        }
    }

    // MARK: A typical day

    private var mixNumbers: (rows: [Analytics.HourMixRow], byHour: [[Int]], days: Int, perDay: Double, bets: Int?) {
        if mixLive, let live = model.liveHourMix, live.bets > 0 {
            return (live.rows, live.byHour, live.days, live.betsPerDay, live.bets)
        }
        return (Analytics.hourMix, Analytics.hourMixByHour, Analytics.hourMixDays, Analytics.hourMixBetsPerDay, nil)
    }

    private var typicalDayCard: some View {
        let m = mixNumbers
        return SoftCard {
            VStack(alignment: .leading, spacing: 18) {
                mixPicker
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
                    .frame(height: 28)
                    .accessibilityHidden(true)
                }
                mixTable(m.rows)
                byHourStrip(m.byHour, days: m.days)
                Text(m.bets.map { "From \($0) logged money-maker bets in the last \(m.days) days." }
                     ?? "From the 31-day replay of the money-maker rule (599 bets, after fees).")
                    .font(.caption).foregroundStyle(Theme.muted)
            }
            .padding(20)
        }
    }

    private var mixPicker: some View {
        HStack(spacing: 3) {
            ForEach([true, false], id: \.self) { live in
                let on = live == mixLive
                Button { withAnimation(.snappy) { mixLive = live } } label: {
                    Text(live ? "Last 7 days" : "31-day replay")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.ink)
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .background(on ? Color.white : Color.clear, in: Capsule())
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
            Text("Per $1 is the profit on each dollar bet, after fees. A type turns red when it loses money over the period shown.")
                .font(.caption).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true).padding(.top, 8)
        }
    }

    private func mixRow(_ r: Analytics.HourMixRow, loses: Bool) -> some View {
        let stake = model.feed.flatMap { Analytics.betCents(for: r.kind, rules: $0.rules) }
        let detail: String = r.kind == .none
            ? String(format: "%.1fh a day · no strike at 90–95%%", r.hoursPerDay)
            : String(format: "%.1fh a day", r.hoursPerDay) + (r.winPct.map { " · \(Format.pct1($0)) won" } ?? "")
        return HStack(spacing: 12) {
            RoundedRectangle(cornerRadius: 3).fill(Theme.kindColor(r.kind)).frame(width: 10, height: 10)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(r.kind == .other ? "Other jumpy" : shortName(r.kind))
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                    if r.kind != .none, let stake {
                        Tag(text: "Bet \(Format.stake(stake))", fg: Theme.ink.opacity(0.75), bg: Theme.soft)
                    }
                    if loses { Tag.losesMoney }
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
        if let stake = model.feed.flatMap({ Analytics.betCents(for: r.kind, rules: $0.rules) }) {
            s += " That's why it bets \(Format.stake(stake))."
        }
        return s
    }

    private func byHourStrip(_ byHour: [[Int]], days: Int) -> some View {
        let nowHour = Analytics.calendar.component(.hour, from: model.now)
        let unit: CGFloat = 84 / CGFloat(max(days, 1))
        return VStack(alignment: .leading, spacing: 8) {
            Text("When each type happens").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink)
            Text("One column per hour of the day, Las Vegas time. The outlined column is now.")
                .font(.caption).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
            HStack(alignment: .bottom, spacing: 2) {
                ForEach(0..<24, id: \.self) { h in
                    let c = h < byHour.count ? byHour[h] : [0, 0, 0]
                    let none = max(0, days - c.reduce(0, +))
                    VStack(spacing: 0) {
                        Rectangle().fill(Theme.kindColor(.none)).frame(height: CGFloat(none) * unit)
                        Rectangle().fill(Theme.kindColor(.other)).frame(height: CGFloat(c[2]) * unit)
                        Rectangle().fill(Theme.kindColor(.band)).frame(height: CGFloat(c[1]) * unit)
                        Rectangle().fill(Theme.kindColor(.calm)).frame(height: CGFloat(c[0]) * unit)
                    }
                    .frame(maxWidth: .infinity)
                    .clipShape(RoundedRectangle(cornerRadius: 3, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 4).stroke(h == nowHour ? Theme.ink : .clear, lineWidth: 2).padding(-2))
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
                ForEach([Analytics.HourKind.calm, .band, .other, .none]) { k in
                    HStack(spacing: 6) {
                        RoundedRectangle(cornerRadius: 3).fill(Theme.kindColor(k)).frame(width: 10, height: 10)
                        Text(k == .other ? "Other jumpy" : shortName(k))
                    }
                }
            }
            .font(.caption).foregroundStyle(Theme.muted)
        }
    }

    private func sectionTitle(_ s: String) -> some View {
        Text(s).font(.title3.weight(.semibold)).foregroundStyle(Theme.ink).padding(.horizontal, 4)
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
                    Text(title).font(.body.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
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
        case .calm: return "Calm"
        case .band: return "Band"
        case .other, .none: return "Other jumpy"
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
