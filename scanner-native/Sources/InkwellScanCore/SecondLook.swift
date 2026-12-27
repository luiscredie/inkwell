import Foundation
import Accelerate

/// scanner-lab/refine.py. Only when the first look is not sure: move the four corners until the photo fits each of the best
/// arts, keep the corners that fit best, and search the WHOLE index again with them. Every card is then judged on the same
/// straightened picture. It has its own, stricter limit (`Limits.tau2`): fitting helps wrong candidates too.
enum SecondLook {
    static let steps = [0.05, 0.05, 0.025, 0.0125], arts = 3

    /// The 10% margin around the card, as every print expects it.
    static func wide(_ q: Quad) -> Quad? {
        let F = Fingerprint.self, w = Double(F.cropW), h = Double(F.cropH)
        return Homography(from: .rect(F.margin * F.cardW, F.margin * F.cardH, F.cardW, F.cardH), to: q).map { H in Quad(Quad.rect(0, 0, w, h).p.map { H.apply($0) }) }
    }
    /// The corners meant by a placement of the search grid.
    static func placed(_ q: Quad, _ p: Fingerprint.Placement) -> Quad? {
        let F = Fingerprint.self, w = Double(F.cropW), h = Double(F.cropH), ox = w / 2 - F.cardW / 2 * p.s + p.dx * F.cardW, oy = h / 2 - F.cardH / 2 * p.s + p.dy * F.cardH
        return Homography(from: .rect(F.margin * F.cardW, F.margin * F.cardH, F.cardW, F.cardH), to: q).map { H in Quad(Quad.rect(ox, oy, F.cardW * p.s, F.cardH * p.s).p.map { H.apply($0) }) }
    }
    static func likeness(_ f: Frame, _ q: Quad, _ colour: [Float], _ local: [Float]) -> Float {
        guard let w = wide(q), let crop = f.rectify(w, Fingerprint.cropW, Fingerprint.cropH) else { return -1 }
        let I = Fingerprint.integral(crop), one = Fingerprint.Placement(s: 1, dx: 0, dy: 0), a = Fingerprint.colour(I, one), b = Fingerprint.local(I, one); var x: Float = 0, y: Float = 0
        vDSP_dotpr(a, 1, colour, 1, &x, vDSP_Length(a.count)); vDSP_dotpr(b, 1, local, 1, &y, vDSP_Length(b.count)); return (x + y) / 2
    }
    static func fit(_ f: Frame, _ start: Quad, colour: [Float], local: [Float]) -> (quad: Quad, score: Float) {
        var q = start, best = likeness(f, q, colour, local); let w = start.width
        for s in steps { for i in 0..<4 { for ax in 0..<2 { for sign in [-1.0, 1.0] {
            var t = q; t.p[i][ax] += sign * s * w; let v = likeness(f, t, colour, local)
            if v > best { best = v; q = t; break }
        } } } }
        return (q, best)
    }
    /// `closest`: the best card of each of the best arts. Works on a copy of the photo where the card is about 300 pixels wide.
    static func corners(_ f: Frame, _ q: Quad, _ closest: [(row: Int, placement: Fingerprint.Placement)], _ index: CardIndex) -> Quad? {
        let k = min(1, 300 / max(1, q.width)), w = max(2, Int(Double(f.width) * k)), h = max(2, Int(Double(f.height) * k)), sx = Double(w) / Double(f.width), sy = Double(h) / Double(f.height)
        guard let a = f.rectify(.rect(0, 0, Double(f.width), Double(f.height)), w, h) else { return nil }
        var px = [UInt8](repeating: 255, count: w * h * 4); for i in 0..<(w * h) { px[i * 4] = a.px[i * 3 + 2]; px[i * 4 + 1] = a.px[i * 3 + 1]; px[i * 4 + 2] = a.px[i * 3] }
        return px.withUnsafeBufferPointer { b in
            let small = Frame(base: b.baseAddress!, width: w, height: h, rowBytes: w * 4); var best: (quad: Quad, score: Float)?
            for c in closest.prefix(arts) {
                guard let p = placed(q, c.placement) else { continue }; let r = index.prints(c.row), g = fit(small, Quad(p.p.map { [$0.x * sx, $0.y * sy] }), colour: r.colour, local: r.local)
                if g.score > best?.score ?? -2 { best = g }
            }
            return best.map { Quad($0.quad.p.map { [$0.x / sx, $0.y / sy] }) }
        }
    }
}
