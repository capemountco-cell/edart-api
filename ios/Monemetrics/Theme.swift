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
        case .calmBest: return Color(red: 0.086, green: 0.216, blue: 0.620)
        case .nearCalm: return Color(red: 0.498, green: 0.639, blue: 0.941)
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
        Label(text.localizedCaseInsensitiveContains("format") ? "Couldn't read the latest update · pull to retry" : text, systemImage: "arrow.clockwise")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Theme.nowRing)
            .padding(.horizontal, 12).padding(.vertical, 8)
            .background(Theme.nowFill, in: Capsule())
    }
}

// MARK: New look (Overview, Bets, Is it working?)

extension Theme {
    static let ink = Color(red: 0.055, green: 0.063, blue: 0.078)
    /// Dark theme (Dec 8): text, cards and raised controls.
    static let text = Color(red: 0.953, green: 0.957, blue: 0.965)
    static let surface = Color(red: 0.086, green: 0.094, blue: 0.114)
    static let surface2 = Color(red: 0.149, green: 0.165, blue: 0.192)
    static let ground = Color.black
    static let soft = Color(red: 0.149, green: 0.165, blue: 0.192)
    static let muted = Color(red: 0.608, green: 0.631, blue: 0.651)
    static let upFill = Color(red: 0.071, green: 0.208, blue: 0.165)
    static let upText = Color(red: 0.239, green: 0.863, blue: 0.592)
    static let upBar = Color(red: 0.122, green: 0.478, blue: 0.341)
    static let downFill = Color(red: 0.227, green: 0.102, blue: 0.125)
    static let downText = Color(red: 0.941, green: 0.541, blue: 0.294)
    static let downBar = Color(red: 0.545, green: 0.227, blue: 0.271)
    static let waitFill = Color(red: 0.165, green: 0.137, blue: 0.071)
    static let waitText = Color(red: 1.0, green: 0.761, blue: 0.102)
    static let infoFill = Color(red: 0.090, green: 0.137, blue: 0.220)
    static let infoText = Color(red: 0.576, green: 0.706, blue: 0.961)
    static let sheetTop = Color(red: 0.141, green: 0.286, blue: 0.361)
    static let bigRadius: CGFloat = 24
    /// Yellow means "this hour" and nothing else: the This hour card, its row and its column.
    static let nowRing = Color(red: 1.0, green: 0.761, blue: 0.102)
    static let nowFill = Color(red: 0.165, green: 0.137, blue: 0.071)
    static let nowText = Color(red: 1.0, green: 0.761, blue: 0.102)
    /// Unselected tab colour (passes 4.5:1 on white).
    static let tabOff = Color(red: 0.612, green: 0.639, blue: 0.686)

    /// One colour per hour type, used everywhere on the home screen.
    static func kindColor(_ k: Analytics.HourKind) -> Color {
        switch k {
        case .calm: return Color(red: 0.231, green: 0.482, blue: 1.0)
        case .calmBest: return Color(red: 0.608, green: 0.549, blue: 1.0)
        case .nearCalm: return Color(red: 0.749, green: 0.827, blue: 1.0)
        case .band: return Color(red: 0.941, green: 0.541, blue: 0.294)
        case .other: return Color(red: 0.541, green: 0.565, blue: 0.600)
        case .none: return Color(red: 0.227, green: 0.247, blue: 0.267)
        }
    }

    /// Redesign (Dec 9 PM PT): hairline between rows, thick band between sections, light text, the money green.
    static let hairline = Color(red: 0.118, green: 0.133, blue: 0.149)
    static let band = Color(red: 0.051, green: 0.059, blue: 0.067)
    static let raised = Color(red: 0.071, green: 0.078, blue: 0.086)
    static let light = Color(red: 0.835, green: 0.851, blue: 0.867)
    static let greenFill = Color(red: 0.059, green: 0.227, blue: 0.157)
    static let tapBlue = Color(red: 0.498, green: 0.690, blue: 1.0)

    /// Green text for money won, red for lost, ink for zero.
    static func moneyText(_ cents: Double) -> Color {
        cents.rounded() == 0 ? text : (cents > 0 ? upText : downText)
    }
}

/// A soft rounded label ("Yes", "18 won · 0 lost today").
/// The owner's one-tap size set this bet, not the hour-type rules.
enum OneTapBadge {
    static let icon = "hand.tap.fill"
    static let text = "Raised"
}

struct Chip: View {
    enum Tone { case up, down, wait, info, plain, tap }
    var text: String
    var tone: Tone
    var arrow: Bool = false
    /// An SF Symbol shown before the text.
    var icon: String? = nil

    var body: some View {
        HStack(spacing: 6) {
            if arrow, tone == .up || tone == .down {
                Image(systemName: tone == .up ? "arrowtriangle.up.fill" : "arrowtriangle.down.fill").font(.caption2)
            }
            if let icon { Image(systemName: icon).font(.caption2).accessibilityHidden(true) }
            Text(text)
        }
        .font(.subheadline.weight(.medium))
        .padding(.horizontal, 12).padding(.vertical, 6)
        .foregroundStyle(fg)
        .background(bg, in: Capsule())
    }

    private var fg: Color {
        switch tone {
        case .up: return Theme.upText
        case .down: return Theme.downText
        case .wait: return Theme.waitText
        case .info: return Theme.infoText
        case .plain: return Theme.muted
        case .tap: return Theme.text
        }
    }

    private var bg: Color {
        switch tone {
        case .up: return Theme.upFill
        case .down: return Theme.downFill
        case .wait: return Theme.waitFill
        case .info: return Theme.infoFill
        case .plain: return Theme.soft
        case .tap: return Color.white.opacity(0.14)
        }
    }
}

/// Dec 15 (the owner: "Bring paper trading back as an option and have Now be centered"): Paper, Now, History, so Now
/// sits in the middle of the bar.
enum AppTab: String, CaseIterable, Identifiable {
    case paper, overview, bets
    var id: String { rawValue }
    var title: String {
        switch self {
        case .overview: return "Now"
        case .bets: return "History"
        case .paper: return "Paper"
        }
    }
    /// Outline icons from the Dec 15 tab-bar design: a page for Paper, a clock for Now, lines for History.
    var icon: String {
        switch self {
        case .overview: return "clock"
        case .bets: return "text.alignleft"
        case .paper: return "doc.text"
        }
    }
}

/// Docked bottom tab bar: equal tabs, icons only (Dec 15, the owner: "Remove the text from the buttons & also make sure
/// it's not too high up the navigation bar"). The open tab only changes colour and shows a small dot under its icon, so
/// nothing grows, shrinks or moves when you switch. The icons sit lower, closer to the home indicator, instead of hugging
/// the bar's top edge; VoiceOver still reads each tab's name.
struct DockTabBar: View {
    @Binding var selection: AppTab

    var body: some View {
        HStack(spacing: 0) {
            ForEach(AppTab.allCases) { tab in
                let on = tab == selection
                Button {
                    selection = tab
                } label: {
                    VStack(spacing: 6) {
                        Image(systemName: tab.icon).font(.system(size: 23, weight: .medium))
                            .frame(height: 26)
                        Circle().fill(on ? Theme.upText : .clear).frame(width: 4, height: 4)
                    }
                    .foregroundStyle(on ? Theme.upText : Theme.tabOff)
                    .frame(maxWidth: .infinity, minHeight: 48)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tab.title)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(.horizontal, 8)
        .padding(.top, 14)
        // Lets the icons sit partly in the home-indicator area, so the bar reads as one block, not icons at its top edge.
        .padding(.bottom, -12)
        .background(Color(red: 0.020, green: 0.024, blue: 0.027).ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(Theme.hairline).frame(height: 1) }
    }
}

/// White rounded card used across the new screens.
struct SoftCard<Content: View>: View {
    var content: Content
    init(@ViewBuilder content: () -> Content) { self.content = content() }
    var body: some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.bigRadius, style: .continuous))
    }
}

/// A zero-height strip at the top safe area whose background fills the status bar, so scrolled content never shows
/// through behind the clock and battery.
/// Solid header pinned to the top of a screen: it fills the area behind the phone's clock and stays put while the
/// content scrolls underneath, so the clock is always readable (Dec 8, the owner: "can't really see the time").
struct PinnedHeader: View {
    var title: String
    var subtitle: String? = nil
    var live: Bool = true
    var busy: Bool = false

    var body: some View {
        HStack(spacing: 10) {
            Text("M")
                .font(.subheadline.weight(.bold))
                .foregroundStyle(Theme.text)
                .frame(width: 30, height: 30)
                .background(Theme.nowRing, in: Circle())
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                Text(title).font(.headline).foregroundStyle(Theme.text)
                if let subtitle {
                    Text(subtitle).font(.caption).foregroundStyle(Theme.muted).lineLimit(1)
                }
            }
            Spacer(minLength: 8)
            if busy {
                ProgressView().frame(width: 28, height: 28)
            } else {
                HStack(spacing: 6) {
                    Circle().fill(live ? Theme.win : Color.orange).frame(width: 6, height: 6)
                    Text(live ? "Live" : "Offline")
                }
                .font(.caption.weight(.semibold))
                .foregroundStyle(live ? Theme.upText : Theme.waitText)
                .padding(.horizontal, 10).padding(.vertical, 6)
                .background(live ? Theme.upFill : Theme.waitFill, in: Capsule())
            }
        }
        .padding(.horizontal, 20)
        .frame(height: 52)
        .frame(maxWidth: .infinity)
        .background(Theme.ground, ignoresSafeAreaEdges: .top)
        .overlay(alignment: .bottom) { Rectangle().fill(Color.white.opacity(0.08)).frame(height: 0.5) }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}
