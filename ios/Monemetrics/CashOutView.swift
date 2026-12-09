import SwiftUI

struct CashOutView: View {
    @Environment(AppModel.self) private var model
    @State private var confirming = false
    @State private var done: CashOutEntry?

    @State private var showHow = false
    @State private var showHistory = false

    /// Dec 9 PM PT redesign: the amount large, two plain rows that open the details, one green button at thumb height.
    var body: some View {
        let c = model.cashOut
        VStack(alignment: .leading, spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text("Cash out").font(.largeTitle.weight(.heavy)).foregroundStyle(Theme.text).accessibilityAddTraits(.isHeader)
                        .padding(.top, 16)
                    if let err = model.lastError, model.feed == nil {
                        Text(err).font(.subheadline).foregroundStyle(Theme.muted).padding(.top, 12)
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Available now").font(.subheadline).foregroundStyle(Theme.muted)
                        Text(Format.money(c.availableCents, signed: false))
                            .font(.system(size: 64, weight: .bold)).monospacedDigit().tracking(-2)
                            .foregroundStyle(c.availableCents > 0 ? Theme.text : Theme.muted)
                            .minimumScaleFactor(0.5).lineLimit(1)
                        Text(explanation(c)).font(.subheadline).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.top, 32)
                    .accessibilityElement(children: .combine)
                    VStack(spacing: 0) {
                        disclosure("How it's worked out", open: $showHow)
                        if showHow {
                            VStack(spacing: 0) {
                                row("Profit, last 24 hours", Format.money(c.profit24hCents), Theme.moneyText(c.profit24hCents))
                                if model.cashedOut24h > 0 {
                                    row("Already cashed out (24 h)", Format.money(-model.cashedOut24h), Theme.downText)
                                }
                                row("Account minimum kept", model.feed.map { Format.money($0.floorCents, signed: false) } ?? "—", Theme.text)
                                Text("Only profit from the last 24 hours is offered, and never so much that the account would drop under its minimum.")
                                    .font(.footnote).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
                                    .frame(maxWidth: .infinity, alignment: .leading).padding(.bottom, 12)
                            }
                        }
                        disclosure("Cash-out history", open: $showHistory)
                        if showHistory {
                            if model.cashOuts.isEmpty {
                                Text("No cash-outs yet.").font(.subheadline).foregroundStyle(Theme.muted)
                                    .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 12)
                            }
                            ForEach(model.cashOuts) { e in
                                row(Format.dayTime(e.date), Format.money(e.amountCents, signed: false), Theme.text)
                            }
                        }
                        Rectangle().fill(Theme.hairline).frame(height: 1)
                    }
                    .padding(.top, 32)
                }
                .padding(.horizontal, 20)
            }
            .scrollIndicators(.hidden)
            .refreshable { await model.refresh() }
            Button { confirming = true } label: {
                Text(c.availableCents > 0 ? "Cash out \(Format.money(c.availableCents, signed: false))" : "Nothing to cash out yet")
                    .font(.headline.weight(.heavy))
                    .foregroundStyle(c.availableCents > 0 ? Color.black : Theme.muted)
                    .frame(maxWidth: .infinity, minHeight: 56)
                    .background(c.availableCents > 0 ? Theme.upText : Theme.raised, in: Capsule())
            }
            .buttonStyle(.plain)
            .disabled(c.availableCents <= 0 || model.feed == nil)
            .padding(.horizontal, 20).padding(.vertical, 16)
        }
        .background(Theme.ground)
        .safeAreaInset(edge: .top, spacing: 0) { Color.clear.frame(height: 0).background(Theme.ground, ignoresSafeAreaEdges: .top) }
        .confirmationDialog("Cash out \(Format.money(c.availableCents, signed: false))?", isPresented: $confirming, titleVisibility: .visible) {
            Button("Copy amount and open Kalshi") {
                model.cashOutNow()
                done = model.cashOuts.first
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Kalshi doesn't let apps withdraw for you. The amount is copied; paste it into Withdraw on Kalshi.")
        }
        .alert("Amount copied", isPresented: Binding(get: { done != nil }, set: { if !$0 { done = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("\(Format.money(done?.amountCents ?? 0, signed: false)) is on your clipboard. In Kalshi, open Withdraw and paste it.")
        }
    }

    private func disclosure(_ title: String, open: Binding<Bool>) -> some View {
        Button { withAnimation(.snappy) { open.wrappedValue.toggle() } } label: {
            HStack {
                Text(title).font(.body.weight(.semibold)).foregroundStyle(Theme.text)
                Spacer()
                Image(systemName: "chevron.right").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.muted)
                    .rotationEffect(.degrees(open.wrappedValue ? 90 : 0))
            }
            .frame(minHeight: 56)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .overlay(alignment: .top) { Rectangle().fill(Theme.hairline).frame(height: 1) }
        .accessibilityValue(open.wrappedValue ? "Open" : "Closed")
    }

    private func explanation(_ c: Analytics.CashOut) -> String {
        switch c.limit {
        case .profit: return "All of the last 24 hours' profit, without touching the account minimum."
        case .floor: return "Limited by the account minimum: taking more would drop the account under it."
        case .nothing: return c.profit24hCents <= 0 ? "No profit in the last 24 hours yet." : "Already cashed out, or the account is at its minimum."
        }
    }

    private func row(_ label: String, _ value: String, _ color: Color) -> some View {
        HStack {
            Text(label).font(.subheadline).foregroundStyle(Theme.light)
            Spacer()
            Text(value).font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(color)
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .combine)
    }
}
