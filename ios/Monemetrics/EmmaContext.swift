import Foundation

/// Dec 20, 2026 (the owner, /design: "Replace "lower to" as an ElevenLabs and Claude powered button"): Emma, a voice agent
/// (ElevenLabs Conversational AI, running on Claude) the owner can talk to about the current trade and the account.
enum EmmaConfig {
    /// The ElevenLabs agent "Emma (Monemetrics)". Not a secret: it only lets the app start a call with Emma.
    static let agentID = "agent_8201ma9hpspresybwq6fwdcz61h2"
    static var socketURL: URL { URL(string: "wss://api.elevenlabs.io/v1/convai/conversation?agent_id=\(agentID)")! }
}

/// The two spoken commands. "Emma Morpheus" mutes Emma's voice (she keeps listening and answers as text);
/// "Emma, resume" turns her voice back on.
enum EmmaCommand: Equatable {
    case morpheus
    case resume

    static func find(in transcript: String) -> EmmaCommand? {
        let words = transcript.lowercased()
            .components(separatedBy: CharacterSet.letters.inverted)
            .filter { !$0.isEmpty }
        let joined = " " + words.joined(separator: " ") + " "
        if joined.contains(" morpheus ") { return .morpheus }
        if joined.contains(" emma resume ") || joined.contains(" emma resumes ") { return .resume }
        return nil
    }
}

/// What Emma is told at the start of a call: the same numbers the app shows. The real balance is never included
/// (the owner may be on speaker).
enum EmmaContext {
    static func make(feed: Feed?, today: Analytics.Totals, liveRules: [Analytics.LiveRuleDay], now: Date) -> String {
        guard let f = feed else { return "The app has no data yet." }
        var lines: [String] = []
        lines.append("Now: \(Format.time(now)). App data from \(Format.time(f.generatedAt)).")
        lines.append("Today, all live rules (real money): \(Format.money(today.totalCents)), \(today.allWins) of \(today.allBets) won.")
        for r in liveRules {
            lines.append("Live rule \(r.rule.name): \(r.wins) of \(r.bets) won today, \(Format.money(r.profitCents)).")
        }
        let recent = f.trades.sorted { $0.closedAt > $1.closedAt }.prefix(5)
        if !recent.isEmpty {
            let s = recent.map { t in
                "\(Format.time(t.closedAt)) \(t.side.uppercased()) at \(Format.pct(t.boughtAtCents)) \(Format.money(t.profitCents))"
            }
            lines.append("Last real bets (newest first): " + s.joined(separator: "; ") + ".")
        }
        for p in f.paperRules ?? [] {
            var l = "Paper account \(p.name) (\(p.what)): \(p.wins) won, \(p.losses) lost, \(Format.money(p.balanceCents - p.startCents)) since it started"
            if p.bust { l += ", out of paper money" }
            if let o = p.open {
                l += ". Open bet: \(o.label) at \(Format.pct(o.priceCents)), settles \(Format.time(o.closeTime))"
            }
            if p.liveSince != nil { l += ". Betting real money now" }
            lines.append(l + ".")
        }
        return lines.joined(separator: "\n")
    }
}
