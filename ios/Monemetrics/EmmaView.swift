import SwiftUI

/// Dec 20, 2026 (the owner, /design): "Talk to Emma" replaces the "Lower to $…" button on the Now screen.
struct EmmaButton: View {
    @Environment(AppModel.self) private var model
    @State private var open = false

    var body: some View {
        Button { open = true } label: {
            HStack(spacing: 14) {
                Image(systemName: "waveform")
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(Color(red: 0.024, green: 0.078, blue: 0.055))
                    .frame(width: 44, height: 44)
                    .background(Theme.upText, in: Circle())
                VStack(alignment: .leading, spacing: 3) {
                    Text("Talk to Emma").font(.body.weight(.semibold)).foregroundStyle(Theme.text)
                    Text("Ask about this trade, your rules, anything").font(.subheadline).foregroundStyle(Theme.muted)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.muted)
            }
            .padding(.horizontal, 16).frame(minHeight: 72)
            .background(Theme.raised, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.upBar, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityHint("Starts a voice call with Emma. Say \"Emma Morpheus\" to silence her.")
        .fullScreenCover(isPresented: $open) { EmmaCallView().environment(model) }
    }
}

/// The call screen: Emma's orb, the conversation, and Mute / Morpheus / End. In Morpheus her voice is off, she keeps
/// listening, and her replies show here as text.
struct EmmaCallView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var call = EmmaCall()
    @State private var draft = ""
    @State private var pulse = false

    private var context: String {
        EmmaContext.make(feed: model.feed, today: model.today, liveRules: model.liveRulesToday, now: model.now)
    }

    var body: some View {
        VStack(spacing: 14) {
            header
            orb
            transcript
            if call.silent { typeBar }
            controls
            Text(call.silent ? "Say \"Emma, resume\" or tap Resume voice to hear her again" : "Balance stays off the call · say \"Emma Morpheus\" to silence her")
                .font(.footnote).foregroundStyle(Theme.muted).multilineTextAlignment(.center)
        }
        .padding(.horizontal, 20).padding(.top, 12).padding(.bottom, 16)
        .background(Theme.ground.ignoresSafeArea())
        .preferredColorScheme(.dark)
        .task { await call.start(context: context) }
        .onChange(of: model.feed?.generatedAt) { call.update(context: context) }
        .onDisappear { call.end() }
    }

    private var header: some View {
        HStack {
            Button("Done") { call.end(); dismiss() }.font(.body).foregroundStyle(Theme.upText).frame(minHeight: 44)
            Spacer()
            if call.silent {
                Text("MORPHEUS").font(.footnote.weight(.semibold)).tracking(0.6).foregroundStyle(Theme.waitText)
            } else if let s = call.startedAt, call.state == .live {
                Text(timerInterval: s...Date.distantFuture, countsDown: false).font(.subheadline.monospacedDigit()).foregroundStyle(Theme.muted)
            }
            Spacer()
            Color.clear.frame(width: 44, height: 44)
        }
    }

    private var status: String {
        switch call.state {
        case .idle, .connecting: return "Connecting…"
        case .live: return call.silent ? "Listening · replies by text" : (call.micMuted ? "Mic muted" : "Listening…")
        case .ended(let why): return why
        }
    }

    private var orb: some View {
        VStack(spacing: 10) {
            ZStack {
                if !call.silent && call.state == .live {
                    Circle().fill(Theme.upText).frame(width: 120, height: 120)
                        .scaleEffect(pulse ? 1.12 : 1).opacity(pulse ? 0.15 : 0.45)
                        .animation(.easeInOut(duration: 1.2).repeatForever(autoreverses: true), value: pulse)
                }
                Circle()
                    .fill(call.silent ? AnyShapeStyle(Theme.raised) : AnyShapeStyle(RadialGradient(colors: [Color(red: 0.56, green: 0.94, blue: 0.77), Theme.upText, Theme.upBar], center: .init(x: 0.35, y: 0.3), startRadius: 4, endRadius: 60)))
                    .overlay(Circle().strokeBorder(call.silent ? Theme.hairline : .clear, lineWidth: 2))
                    .frame(width: 96, height: 96)
                Image(systemName: call.silent ? "speaker.slash.fill" : "waveform")
                    .font(.system(size: 34, weight: .bold))
                    .foregroundStyle(call.silent ? Theme.muted : Color(red: 0.024, green: 0.078, blue: 0.055))
            }
            .frame(height: 124)
            .onAppear { pulse = true }
            Text(call.silent ? "“Powering down, Mr Sheriff.”" : "Emma").font(.title3.weight(.bold)).foregroundStyle(Theme.text)
            Text(status).font(.subheadline).foregroundStyle(call.silent ? Theme.muted : Theme.upText).multilineTextAlignment(.center)
        }
        .accessibilityElement(children: .combine)
    }

    private var transcript: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 10) {
                    ForEach(call.lines) { line in
                        bubble(line).id(line.id)
                    }
                }
                .padding(.vertical, 4)
            }
            .scrollIndicators(.hidden)
            .onChange(of: call.lines.count) {
                if let last = call.lines.last { withAnimation { proxy.scrollTo(last.id, anchor: .bottom) } }
            }
        }
        .frame(maxHeight: .infinity)
    }

    @ViewBuilder private func bubble(_ line: EmmaCall.Line) -> some View {
        let mine = line.who == .me
        HStack {
            if mine { Spacer(minLength: 48) }
            Text(line.text)
                .font(.body).foregroundStyle(Theme.text)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(mine ? Theme.greenFill : Theme.raised, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(mine ? .clear : Theme.hairline, lineWidth: 1))
                .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
            if !mine { Spacer(minLength: 48) }
        }
    }

    private var typeBar: some View {
        HStack(spacing: 10) {
            TextField("Type to Emma", text: $draft)
                .textFieldStyle(.plain).font(.body).foregroundStyle(Theme.text)
                .padding(.horizontal, 16).frame(height: 48)
                .background(Theme.raised, in: Capsule())
                .overlay(Capsule().strokeBorder(Theme.hairline, lineWidth: 1))
                .submitLabel(.send)
                .onSubmit(sendDraft)
            Button(action: sendDraft) {
                Image(systemName: "arrow.right").font(.body.weight(.bold))
                    .foregroundStyle(Color(red: 0.024, green: 0.078, blue: 0.055))
                    .frame(width: 48, height: 48).background(Theme.upText, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Send")
        }
    }

    private func sendDraft() {
        call.type(draft)
        draft = ""
    }

    private var controls: some View {
        HStack(spacing: 14) {
            if call.isEnded {
                Button { Task { await call.start(context: context) } } label: {
                    Label("Call again", systemImage: "phone.fill").font(.body.weight(.semibold))
                        .foregroundStyle(Color(red: 0.024, green: 0.078, blue: 0.055))
                        .frame(maxWidth: .infinity, minHeight: 56).background(Theme.upText, in: Capsule())
                }
                .buttonStyle(.plain)
            } else {
                roundButton(call.micMuted ? "mic.slash.fill" : "mic.fill", label: call.micMuted ? "Unmute microphone" : "Mute microphone") { call.toggleMic() }
                Button { call.silent ? call.resume() : call.morpheus() } label: {
                    Label(call.silent ? "Resume voice" : "Morpheus", systemImage: call.silent ? "waveform" : "speaker.slash.fill")
                        .font(.body.weight(.semibold)).foregroundStyle(Theme.text)
                        .padding(.horizontal, 20).frame(height: 64)
                        .background(Theme.raised, in: Capsule())
                        .overlay(Capsule().strokeBorder(call.silent ? Theme.upBar : Theme.hairline, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .disabled(call.state != .live)
                Button { call.end(); dismiss() } label: {
                    Image(systemName: "phone.down.fill").font(.system(size: 24, weight: .bold)).foregroundStyle(.white)
                        .frame(width: 64, height: 64).background(Color(red: 0.898, green: 0.282, blue: 0.302), in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("End call")
            }
        }
    }

    private func roundButton(_ icon: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: 22, weight: .semibold)).foregroundStyle(Theme.text)
                .frame(width: 64, height: 64).background(Theme.raised, in: Circle())
                .overlay(Circle().strokeBorder(Theme.hairline, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}
