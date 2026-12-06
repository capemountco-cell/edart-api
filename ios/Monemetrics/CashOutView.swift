import SwiftUI

struct CashOutView: View {
    @Environment(AppModel.self) private var model
    @State private var confirming = false
    @State private var done: CashOutEntry?

    var body: some View {
        let c = model.cashOut
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    if let err = model.lastError, model.feed == nil { StatusBanner(text: err) }
                    Card {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Available to cash out now").font(.subheadline).foregroundStyle(.secondary)
                            Text(Format.money(c.availableCents, signed: false))
                                .font(.system(size: 52, weight: .bold, design: .rounded).monospacedDigit())
                                .foregroundStyle(c.availableCents > 0 ? Theme.win : .secondary)
                                .minimumScaleFactor(0.5)
                                .lineLimit(1)
                            Text(explanation(c)).font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                        }
                        Button {
                            confirming = true
                        } label: {
                            Text(c.availableCents > 0 ? "Cash out \(Format.money(c.availableCents, signed: false))" : "Nothing to cash out yet")
                                .font(.headline)
                                .frame(maxWidth: .infinity, minHeight: 56)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Theme.win)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .disabled(c.availableCents <= 0 || model.feed == nil)
                    }

                    Card(title: "How it's worked out") {
                        row("Profit, last 24 hours", Format.money(c.profit24hCents), Theme.money(c.profit24hCents))
                        if model.cashedOut24h > 0 {
                            row("Already cashed out (24 h)", Format.money(-model.cashedOut24h), Theme.loss)
                        }
                        row("Account minimum kept", model.feed.map { Format.money($0.floorCents, signed: false) } ?? "—", .primary)
                        Text("Only profit from the last 24 hours is offered, and never so much that the account would drop under its minimum.")
                            .font(.caption).foregroundStyle(.secondary)
                    }

                    if !model.cashOuts.isEmpty {
                        Card(title: "Cash-out history") {
                            ForEach(model.cashOuts) { e in
                                HStack {
                                    Text(Format.dayTime(e.date)).font(.subheadline)
                                    Spacer()
                                    Text(Format.money(e.amountCents, signed: false)).font(.subheadline.weight(.semibold).monospacedDigit())
                                }
                                .frame(minHeight: 44)
                            }
                        }
                    }
                }
                .padding(.horizontal, Theme.pad)
                .padding(.bottom, 24)
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("Cash out")
            .refreshable { await model.refresh() }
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
            Text(label).font(.subheadline)
            Spacer()
            Text(value).font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(color)
        }
        .frame(minHeight: 32)
    }
}
