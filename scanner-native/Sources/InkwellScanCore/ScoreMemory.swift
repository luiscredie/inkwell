import Foundation
import Accelerate

/// The scores of the last few frames of ONE card, averaged. Glare moves with the hand, the card does not: what one frame
/// hides the next one shows. Measured on synthetic glare (27/12/2026): 4 frames settle every card one frame could not, and
/// the largest false lead of cards missing from the index does not grow, so the ordinary limit `tau` applies.
/// Forgotten when the card jumps, when no card is seen, and after a card is logged: two cards are never mixed.
public final class ScoreMemory {
    static let frames = 4
    private var kept: [[Float]] = [], at: SIMD2<Double>?
    public init() {}
    public func clear() { kept = []; at = nil }
    var count: Int { kept.count }
    func add(_ s: [Float], _ q: Quad) {
        if let a = at { let d = q.center - a; if (d * d).sum().squareRoot() > 0.3 * q.width { clear() } }
        at = q.center; kept.append(s); if kept.count > Self.frames { kept.removeFirst() }
    }
    func mean() -> [Float] {
        var o = [Float](repeating: 0, count: kept.first?.count ?? 0), k = 1 / Float(max(1, kept.count))
        for s in kept { vDSP_vadd(o, 1, s, 1, &o, 1, vDSP_Length(o.count)) }
        vDSP_vsmul(o, 1, &k, &o, 1, vDSP_Length(o.count)); return o
    }
}
