import SwiftUI

enum Theme {
    static let win = Color(red: 0.063, green: 0.725, blue: 0.506)
    static let loss = Color(red: 0.937, green: 0.267, blue: 0.267)
    static let calm = Color(red: 0.063, green: 0.725, blue: 0.506)
    static let jumpy = Color(red: 0.961, green: 0.620, blue: 0.043)
    static let comeback = Color(red: 0.376, green: 0.490, blue: 0.957)
    /// Today's line in the charts.
    static let line = Color(red: 0.145, green: 0.388, blue: 0.922)
    /// The price-paid (break-even) line.
    static let breakEven = Color(red: 0.851, green: 0.467, blue: 0.024)
    static func hourKind(_ k: Analytics.HourKind) -> Color {
        switch k {
        case .calm: return line
        case .band: return breakEven
        case .other: return Color(.systemGray)
        case .none: return Color(.systemGray5)
        }
    }
    static let card = Color(.secondarySystemGroupedBackground)
    static let radius: CGFloat = 16
    static let pad: CGFloat = 16

    static func money(_ cents: Double) -> Color {
        cents.rounded() == 0 ? .secondary : (cents > 0 ? win : loss)
    }

    static func mood(_ m: Analytics.Mood) -> Color {
        switch m {
        case .calm: return calm
        case .jumpy: return jumpy
        case .comeback: return comeback
        }
    }
}

/// A titled card. Tapping the title folds the card away or opens it again; the choice is remembered per card.
struct Card<Content: View>: View {
    var title: String?
    var content: Content
    @AppStorage private var collapsed: Bool

    init(title: String? = nil, @ViewBuilder content: () -> Content) {
        self.title = title
        self.content = content()
        _collapsed = AppStorage(wrappedValue: false, "card.collapsed." + (title ?? "untitled"))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let title {
                Button {
                    withAnimation(.snappy) { collapsed.toggle() }
                } label: {
                    HStack {
                        Text(title.uppercased())
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        Spacer()
                        Image(systemName: "chevron.down")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .rotationEffect(.degrees(collapsed ? -90 : 0))
                    }
                    .frame(minHeight: 28)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(.isHeader)
                .accessibilityValue(collapsed ? "Collapsed" : "Expanded")
                .accessibilityHint(collapsed ? "Shows this card" : "Hides this card")
            }
            if title == nil || !collapsed {
                content
            }
        }
        .padding(Theme.pad)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
    }
}

struct StatTile: View {
    var label: String
    var value: String
    var color: Color = .primary
    var detail: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.footnote).foregroundStyle(.secondary)
            Text(value)
                .font(.title3.weight(.semibold).monospacedDigit())
                .foregroundStyle(color)
                .minimumScaleFactor(0.7)
                .lineLimit(1)
            if let detail {
                Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

struct StatusBanner: View {
    var text: String
    var body: some View {
        Label(text, systemImage: "exclamationmark.triangle.fill")
            .font(.footnote)
            .foregroundStyle(.orange)
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}
