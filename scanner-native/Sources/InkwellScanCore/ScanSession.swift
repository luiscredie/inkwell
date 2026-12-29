import Foundation

/// One card at a time, no taps: decides WHEN a card is logged. Pure logic, fed one reading per analysed frame.
///  - a card is logged after `votes` steady frames with the same art;
///  - then nothing more is logged until it leaves: `away` frames in a row without that art. A card left in view counts once,
///    two copies shown one after the other count twice, and a single bad frame does not count as leaving;
///  - the next card's votes already count while the last one is leaving, so showing it at once costs no extra frame;
///  - a card that stays unsure for `hard` frames gets the slower second look, at most `secondTries` times until it leaves;
///  - printings: the votes of several frames add up; if they never settle, the card is still logged as "pick the printing".
public struct ScanSession {
    public enum Event: Equatable { case searching, confirming(String), logged(id: String, choose: [String]), waiting }
    public var votes = 2, away = 2, printingTries = 4, maxShift = 0.06, hard = 3, secondTries = 8
    private var struggling = 0
    private var key: [String] = [], n = 0, tries = 0, settled: [String: Int] = [:], last: SIMD2<Double>?, held: Set<String>?, gone = 0
    public init() {}
    /// The next frame may settle a card: worth reading its number.
    public var wantsNumber: Bool { n + 1 >= votes && (held == nil || gone + 2 >= 2 * away) }
    /// Frames of the card being looked for add up; those of a card already logged do not.
    public var wantsMemory: Bool { held == nil }
    /// Unsure for a while: worth changing the exposure too, if the card is burnt by a lamp.
    public var isStruggling: Bool { held == nil && struggling >= 2 }

    public var wantsSecondLook: Bool { held == nil && struggling >= hard && struggling < hard + secondTries }

    public mutating func feed(_ r: Reading) -> Event {
        // sure only thanks to the second look still counts as struggling: the next frame needs it too, to confirm
        struggling = r.outcome == .none ? 0 : r.outcome == .unsure || r.looks > 1 ? struggling + 1 : 0
        let art = r.outcome == .sure || r.outcome == .choose ? r.printings.sorted() : []
        if let h = held {
            if !h.isDisjoint(with: art) || (art.isEmpty && !h.isDisjoint(with: r.top.prefix(1))) { gone = 0; reset(); return .waiting }
            gone += r.outcome == .unsure ? 1 : 2; if gone < 2 * away {      // an unsure frame is half a proof that the card left: a blur must not log it twice
                if art.isEmpty { reset() } else { count(art, r) }; return .waiting }
            held = nil; gone = 0
        }
        guard !art.isEmpty, r.quad != nil else { reset(); return .searching }
        count(art, r)
        guard n >= votes else { return .confirming(r.printings[0]) }
        if art.count == 1 { return log(r.printings[0], []) }
        let s = settled.sorted { $0.value > $1.value }
        if s.count == 1, s[0].value >= votes { return log(s[0].key, []) }
        tries += 1
        return tries >= printingTries ? log(r.printings[0], r.printings) : .confirming(r.printings[0])
    }
    private mutating func count(_ art: [String], _ r: Reading) {
        guard let q = r.quad else { return }
        let c = q.center, moved = last.map { let d = c - $0; return (d * d).sum().squareRoot() / max(1, q.width) } ?? 0; last = c
        if art != key { key = art; n = 0; tries = 0; settled = [:] } else if moved > maxShift { n = 0 }
        n += 1; if let id = r.id { settled[id, default: 0] += 1 }
    }
    private mutating func log(_ id: String, _ choose: [String]) -> Event { held = Set(key); gone = 0; struggling = 0; let e = Event.logged(id: id, choose: choose); reset(); return e }
    private mutating func reset() { key = []; n = 0; tries = 0; settled = [:]; last = nil }
}
