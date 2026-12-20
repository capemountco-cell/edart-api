import AVFoundation
import Foundation
import Observation

/// A live voice call with Emma over ElevenLabs' Conversational AI WebSocket: the phone streams the microphone as 16 kHz
/// PCM and plays Emma's replies. Morpheus mutes her voice; the microphone stays on and her replies show as text.
@Observable
@MainActor
final class EmmaCall {
    struct Line: Identifiable, Equatable {
        enum Who { case me, emma, note }
        let id = UUID()
        var who: Who
        var text: String
    }

    enum State: Equatable { case idle, connecting, live, ended(String) }

    private(set) var state: State = .idle
    private(set) var lines: [Line] = []
    /// Morpheus: Emma's voice is off; she still listens and replies by text.
    private(set) var silent = false
    private(set) var micMuted = false
    private(set) var startedAt: Date?

    private var socket: URLSessionWebSocketTask?
    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private var converter: AVAudioConverter?
    private var playFormat: AVAudioFormat?
    private var context = ""
    /// After "Emma Morpheus", her one spoken line ("Powering down, Mr Sheriff.") still plays; then the voice is cut.
    private var lastLineAllowed = false

    // MARK: Start and end

    func start(context: String) async {
        guard state == .idle || isEnded else { return }
        self.context = context
        lines = []
        silent = false
        micMuted = false
        state = .connecting
        guard await AVAudioApplication.requestRecordPermission() else {
            state = .ended("Emma needs the microphone. Turn it on in Settings › Monemetrics.")
            return
        }
        let task = URLSession.shared.webSocketTask(with: EmmaConfig.socketURL)
        socket = task
        task.resume()
        send(["type": "conversation_initiation_client_data", "dynamic_variables": ["app_context": context]])
        receive(on: task)
    }

    func end(_ why: String = "Call ended") {
        socket?.cancel(with: .normalClosure, reason: nil)
        socket = nil
        stopAudio()
        if !isEnded { state = .ended(why) }
    }

    var isEnded: Bool { if case .ended = state { return true } else { return false } }

    // MARK: Controls

    func toggleMic() { micMuted.toggle() }

    /// Same as saying it: Emma answers "Powering down, Mr Sheriff." and the app mutes her.
    func morpheus() {
        add(.me, "Emma Morpheus")
        goSilent()
        send(["type": "user_message", "text": "Emma Morpheus"])
    }

    func resume() {
        add(.me, "Emma, resume")
        goLoud()
        send(["type": "user_message", "text": "Emma, resume"])
    }

    func type(_ text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        add(.me, t)
        if let c = EmmaCommand.find(in: t) { c == .morpheus ? goSilent() : goLoud() }
        send(["type": "user_message", "text": t])
    }

    /// Fresh app numbers during a call (sent when the feed refreshes).
    func update(context new: String) {
        guard state == .live, new != context else { return }
        context = new
        send(["type": "contextual_update", "text": "Updated app snapshot:\n" + new])
    }

    private func goSilent() {
        guard !silent else { return }
        silent = true
        lastLineAllowed = true
    }

    private func goLoud() {
        silent = false
        lastLineAllowed = false
        player.volume = 1
    }

    private func cutVoice() {
        lastLineAllowed = false
        player.stop()
        player.volume = 0
        player.play()
    }

    // MARK: Socket

    private nonisolated func receive(on task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            Task { @MainActor in
                guard let self, self.socket === task else { return }
                switch result {
                case .success(let message):
                    switch message {
                    case .string(let s): self.handle(Data(s.utf8))
                    case .data(let d): self.handle(d)
                    @unknown default: break
                    }
                    self.receive(on: task)
                case .failure:
                    self.end(self.state == .connecting ? "Couldn't reach Emma. Check the connection and try again." : "Call ended")
                }
            }
        }
    }

    private func send(_ object: [String: Any]) {
        guard let task = socket, let data = try? JSONSerialization.data(withJSONObject: object),
              let s = String(data: data, encoding: .utf8) else { return }
        task.send(.string(s)) { _ in }
    }

    private func handle(_ data: Data) {
        guard let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let type = obj["type"] as? String else { return }
        switch type {
        case "conversation_initiation_metadata":
            let meta = obj["conversation_initiation_metadata_event"] as? [String: Any]
            let rate = Self.sampleRate(meta?["agent_output_audio_format"] as? String) ?? 16000
            do {
                try startAudio(outputRate: rate)
                state = .live
                startedAt = Date()
            } catch {
                end("Couldn't start the microphone.")
            }
        case "ping":
            let ev = obj["ping_event"] as? [String: Any]
            if let id = ev?["event_id"] { send(["type": "pong", "event_id": id]) }
        case "audio":
            let ev = obj["audio_event"] as? [String: Any]
            if let b64 = ev?["audio_base_64"] as? String, let pcm = Data(base64Encoded: b64) { play(pcm) }
        case "interruption":
            player.stop()
            player.play()
        case "user_transcript":
            let ev = obj["user_transcription_event"] as? [String: Any]
            guard let t = ev?["user_transcript"] as? String, !t.isEmpty else { return }
            add(.me, t)
            switch EmmaCommand.find(in: t) {
            case .morpheus: goSilent()
            case .resume: goLoud()
            case nil: break
            }
        case "agent_response":
            let ev = obj["agent_response_event"] as? [String: Any]
            guard let t = ev?["agent_response"] as? String, !t.isEmpty else { return }
            add(.emma, t)
            if silent && lastLineAllowed {
                // Let "Powering down, Mr Sheriff." finish playing, then cut her voice.
                let wait: Double = t.lowercased().contains("powering down") ? 3 : 0
                Task { @MainActor [weak self] in
                    try? await Task.sleep(for: .seconds(wait))
                    if let self, self.silent { self.cutVoice() }
                }
            }
        default:
            break
        }
    }

    nonisolated static func sampleRate(_ format: String?) -> Double? {
        guard let f = format, f.hasPrefix("pcm_"), let r = Double(f.dropFirst(4)) else { return nil }
        return r
    }

    private func add(_ who: Line.Who, _ text: String) {
        lines.append(Line(who: who, text: text))
    }

    // MARK: Audio

    private func startAudio(outputRate: Double) throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetooth])
        try session.setActive(true)

        let input = engine.inputNode
        // Echo cancellation, so Emma doesn't hear herself on speaker.
        try? input.setVoiceProcessingEnabled(true)
        let inFormat = input.outputFormat(forBus: 0)
        guard let micFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true),
              let conv = AVAudioConverter(from: inFormat, to: micFormat),
              let outFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: outputRate, channels: 1, interleaved: false)
        else { throw CocoaError(.featureUnsupported) }
        converter = conv
        playFormat = outFormat

        if player.engine == nil { engine.attach(player) }
        engine.connect(player, to: engine.mainMixerNode, format: outFormat)

        Self.tapMicrophone(input, format: inFormat, converter: conv, to: micFormat) { [weak self] chunk in
            Task { @MainActor in self?.sendMic(chunk) }
        }
        engine.prepare()
        try engine.start()
        player.play()
    }

    /// Runs on the audio thread, so it is built outside the main actor.
    private nonisolated static func tapMicrophone(_ input: AVAudioInputNode, format: AVAudioFormat, converter: AVAudioConverter,
                                                  to micFormat: AVAudioFormat, sink: @escaping @Sendable (Data) -> Void) {
        input.installTap(onBus: 0, bufferSize: 2048, format: format) { buffer, _ in
            if let chunk = convert(buffer, with: converter, to: micFormat) { sink(chunk) }
        }
    }

    private func sendMic(_ chunk: Data) {
        guard !micMuted, state == .live, let task = socket else { return }
        task.send(.string("{\"user_audio_chunk\":\"\(chunk.base64EncodedString())\"}")) { _ in }
    }

    private nonisolated static func convert(_ buffer: AVAudioPCMBuffer, with conv: AVAudioConverter, to format: AVAudioFormat) -> Data? {
        let ratio = format.sampleRate / buffer.format.sampleRate
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 64
        guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return nil }
        var fed = false
        var error: NSError?
        conv.convert(to: out, error: &error) { _, status in
            if fed {
                status.pointee = .noDataNow
                return nil
            }
            fed = true
            status.pointee = .haveData
            return buffer
        }
        guard error == nil, out.frameLength > 0, let p = out.int16ChannelData else { return nil }
        return Data(bytes: p[0], count: Int(out.frameLength) * MemoryLayout<Int16>.size)
    }

    private func play(_ pcm: Data) {
        guard let format = playFormat, !(silent && !lastLineAllowed) else { return }
        let n = pcm.count / MemoryLayout<Int16>.size
        guard n > 0, let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(n)),
              let out = buf.floatChannelData else { return }
        buf.frameLength = AVAudioFrameCount(n)
        pcm.withUnsafeBytes { raw in
            let samples = raw.bindMemory(to: Int16.self)
            for i in 0..<n { out[0][i] = Float(Int16(littleEndian: samples[i])) / 32768 }
        }
        player.scheduleBuffer(buf, completionHandler: nil)
        if !player.isPlaying { player.play() }
    }

    private func stopAudio() {
        if engine.isRunning {
            engine.inputNode.removeTap(onBus: 0)
            engine.stop()
        }
        player.stop()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
