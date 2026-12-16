import Foundation

/// Display rules: money only for money won or lost (signed), prices as % chance, Las Vegas 12-hour times.
enum Format {
    static func money(_ cents: Double, signed: Bool = true) -> String {
        let dollars = abs(cents) / 100
        let body: String
        if dollars >= 1000 {
            body = String(format: "$%.0f", dollars)
        } else {
            body = String(format: "$%.2f", dollars)
        }
        guard signed else { return body }
        if cents.rounded() == 0 { return body }
        return (cents > 0 ? "+" : "−") + body
    }

    /// A bet size ("$10", "$1", "$14.30").
    /// A bet size. Dec 16 (the owner: "Adding .02 isn't important and is breaking the widget"): whole dollars from $10;
    /// cents only below $10, where they matter. Money won or lost uses money(_:), which keeps the cents.
    static func stake(_ cents: Double) -> String {
        let d = cents / 100
        if d >= 10 { return String(format: "$%.0f", d.rounded()) }
        return d == d.rounded() ? String(format: "$%.0f", d) : String(format: "$%.2f", d)
    }

    static func pct(_ v: Double) -> String { String(format: "%.0f%%", v) }
    static func pct1(_ v: Double) -> String { String(format: "%.1f%%", v) }
    /// A ladder width, cut (not rounded) to 2 decimals, so a width just under a line never shows as on it. Dec 16 (the owner:
    /// "Inconsistent ..."): 0.797% showed as "0.80%" with a $25 bet, while Choppy bets big only from 0.80%.
    static func width(_ v: Double) -> String { String(format: "%.2f%%", (v * 100).rounded(.down) / 100) }

    static func pct2(_ v: Double) -> String {
        let s = String(format: "%.2f", v)
        var t = s
        while t.hasSuffix("0") { t.removeLast() }
        if t.hasSuffix(".") { t.removeLast() }
        return t + "%"
    }

    static func dollars0(_ v: Double) -> String {
        let f = NumberFormatter()
        f.numberStyle = .decimal
        f.maximumFractionDigits = 0
        return "$" + (f.string(from: NSNumber(value: v)) ?? String(format: "%.0f", v))
    }

    private static func formatter(_ pattern: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = Analytics.lasVegas
        f.dateFormat = pattern
        return f
    }

    static func time(_ d: Date) -> String { formatter("h:mm a").string(from: d) }
    static func hourLabel(_ d: Date) -> String { formatter("h a").string(from: d) }
    static func day(_ d: Date) -> String { formatter("EEE MMM d").string(from: d) }
    static func shortDay(_ d: Date) -> String { formatter("EEE").string(from: d) }
    static func dayTime(_ d: Date) -> String { formatter("MMM d, h:mm a").string(from: d) }
}
