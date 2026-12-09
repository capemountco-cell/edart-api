import SwiftUI

/// Dec 9 PM PT (the owner: "slide to raise so that accidental taps won't trigger it"): the Raise control is a slider.
/// Drag the knob most of the way across to raise; let go early and it springs back with nothing sent. A tap does nothing.
/// VoiceOver users get one named action ("Raise"), which is just as deliberate as the slide.
struct SlideToRaise: View {
    var title: String
    var hint: String
    var disabled: Bool
    var onRaise: () -> Void

    @State private var offset: CGFloat = 0
    @State private var done = false
    private let knob: CGFloat = 48
    private let pad: CGFloat = 4

    var body: some View {
        GeometryReader { geo in
            let travel = max(1, geo.size.width - knob - pad * 2)
            let progress: Double = Double(min(1, offset / travel))
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.upText.opacity(0.18 * progress) as Color)
                Capsule().strokeBorder(Theme.upText, lineWidth: 1.5)
                Text(title)
                    .font(Font.body.weight(.bold)).foregroundStyle(Theme.upText)
                    .lineLimit(1).minimumScaleFactor(0.75)
                    .padding(.leading, knob + pad * 2).padding(.trailing, 16)
                    .frame(maxWidth: .infinity)
                    .opacity(1 - progress * 0.8)
                Circle().fill(Theme.upText)
                    .overlay(Image(systemName: "chevron.right.2").font(Font.body.weight(.bold)).foregroundStyle(.black))
                    .frame(width: knob, height: knob)
                    .padding(.leading, pad)
                    .offset(x: offset)
                    .gesture(
                        DragGesture(minimumDistance: 4)
                            .onChanged { g in
                                guard !disabled, !done else { return }
                                offset = min(max(0, g.translation.width), travel)
                            }
                            .onEnded { _ in
                                guard !disabled, !done else { return }
                                if offset >= travel * 0.85 {
                                    done = true
                                    withAnimation(.easeOut(duration: 0.15)) { offset = travel }
                                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                                    onRaise()
                                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) {
                                        done = false
                                        withAnimation(.spring) { offset = 0 }
                                    }
                                } else {
                                    withAnimation(.spring(response: 0.3, dampingFraction: 0.7)) { offset = 0 }
                                }
                            }
                    )
            }
        }
        .frame(height: knob + pad * 2)
        .opacity(disabled ? 0.5 : 1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(title)
        .accessibilityHint(hint)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(named: "Raise") { if !disabled { onRaise() } }
    }
}
