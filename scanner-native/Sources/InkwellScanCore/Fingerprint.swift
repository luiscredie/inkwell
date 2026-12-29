import Foundation
import Accelerate

/// Engine E's two fingerprints. Same numbers as scanner-lab/recog.py (Fixtures/golden.json proves it): change both or neither.
/// Input: the straightened card with a 10% margin, 300 × 420.
public enum Fingerprint {
    public static let cropW = 300, cropH = 420, cardW = 250.0, cardH = 350.0, margin = 0.10
    static let box = (x: 6.0, y: 8.0, w: 238.0, h: 334.0)
    public static let colourGrid = (x: 16, y: 22), localGrid = (x: 24, y: 33)
    public static let colourDims = 16 * 22 * 3, localDims = 24 * 33

    /// Where the card may sit inside the crop: size, and offset as a part of the card.
    public struct Placement: Codable, Equatable { public let s, dx, dy: Double }
    public static let placements: [Placement] = [0.92, 0.96, 1, 1.04].flatMap { s in [-0.025, 0, 0.025].flatMap { dx in [-0.02, 0, 0.02].map { Placement(s: s, dx: dx, dy: $0) } } }

    /// Summed-area table of the crop, 3 channels.
    static func integral(_ a: RGB) -> [Int32] {
        let w = a.width + 1; var I = [Int32](repeating: 0, count: w * (a.height + 1) * 3)
        for y in 0..<a.height { var r: Int32 = 0, g: Int32 = 0, b: Int32 = 0
            for x in 0..<a.width { let p = (y * a.width + x) * 3, o = ((y + 1) * w + x + 1) * 3, u = (y * w + x + 1) * 3
                r += Int32(a.px[p]); g += Int32(a.px[p + 1]); b += Int32(a.px[p + 2]); I[o] = I[u] + r; I[o + 1] = I[u + 1] + g; I[o + 2] = I[u + 2] + b } }
        return I
    }
    static let linear: [Float] = (0..<4096).map { let c = Double($0) / 4095; return Float(c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)) }
    @inline(__always) static func lin(_ v: Float) -> Float { let t = v * (4095 / 255), i = min(4094, Int(t)), f = t - Float(i); return linear[i] * (1 - f) + linear[i + 1] * f }
    @inline(__always) static func fl(_ t: Float) -> Float { t > 0.008856 ? cbrtf(t) : 7.787 * t + 16 / 116 }

    /// Mean colour of every cell, in Lab. out: gx·gy·3.
    static func cells(_ I: [Int32], _ gx: Int, _ gy: Int, _ p: Placement) -> [Float] {
        let ox = Double(cropW) / 2 - cardW / 2 * p.s + p.dx * cardW, oy = Double(cropH) / 2 - cardH / 2 * p.s + p.dy * cardH, w1 = cropW + 1
        func edges(_ o: Double, _ b0: Double, _ len: Double, _ n: Int, _ top: Int) -> [Int] {
            let e = (0...n).map { max(0, min(top, Int((o + p.s * (b0 + Double($0) * len / Double(n))).rounded(.toNearestOrEven)))) }
            return e.indices.map { $0 == 0 ? e[0] : min(top, max(e[$0], e[$0 - 1] + 1)) }
        }
        let xs = edges(ox, box.x, box.w, gx, cropW), ys = edges(oy, box.y, box.h, gy, cropH)
        var out = [Float](repeating: 0, count: gx * gy * 3)
        for j in 0..<gy { for i in 0..<gx {
            let a = (ys[j + 1] * w1 + xs[i + 1]) * 3, b = (ys[j] * w1 + xs[i + 1]) * 3, c = (ys[j + 1] * w1 + xs[i]) * 3, d = (ys[j] * w1 + xs[i]) * 3
            let k = 1 / Float(max(1, (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j])))
            let r = lin(Float(I[a] - I[b] - I[c] + I[d]) * k), g = lin(Float(I[a + 1] - I[b + 1] - I[c + 1] + I[d + 1]) * k), bl = lin(Float(I[a + 2] - I[b + 2] - I[c + 2] + I[d + 2]) * k)
            let X = fl((r * 0.4124 + g * 0.3576 + bl * 0.1805) / 0.95047), Y = fl(r * 0.2126 + g * 0.7152 + bl * 0.0722), Z = fl((r * 0.0193 + g * 0.1192 + bl * 0.9505) / 1.08883), o = (j * gx + i) * 3
            out[o] = 116 * Y - 16; out[o + 1] = 500 * (X - Y); out[o + 2] = 200 * (Y - Z)
        } }
        return out
    }
    static func unit(_ v: inout [Float]) { var q: Float = 0; vDSP_svesq(v, 1, &q, vDSP_Length(v.count)); var k = 1 / max(1e-9, q.squareRoot()); vDSP_vsmul(v, 1, &k, &v, 1, vDSP_Length(v.count)) }

    /// Colour print: every Lab channel standardised over the card.
    static func colour(_ I: [Int32], _ p: Placement) -> [Float] {
        var v = cells(I, colourGrid.x, colourGrid.y, p); let n = v.count / 3
        for c in 0..<3 { var m: Float = 0, q: Float = 0; for k in 0..<n { m += v[k * 3 + c] }; m /= Float(n); for k in 0..<n { let d = v[k * 3 + c] - m; q += d * d }
            let sd = (q / Float(n)).squareRoot() + 1e-6; for k in 0..<n { v[k * 3 + c] = (v[k * 3 + c] - m) / sd } }
        unit(&v); return v
    }
    static let kernel: [Float] = { let k = (-10...10).map { exp(-Float($0 * $0) / (2 * 2.5 * 2.5)) }, s = k.reduce(0, +); return k.map { $0 / s } }()
    static func blur(_ a: [Float], _ w: Int, _ h: Int) -> [Float] {   // Gaussian 2.5, mirrored edges (OpenCV BORDER_REFLECT_101)
        func at(_ i: Int, _ n: Int) -> Int { var k = abs(i); let p = 2 * (n - 1); k %= p; return k < n ? k : p - k }
        var t = [Float](repeating: 0, count: a.count), o = t
        for y in 0..<h { for x in 0..<w { var s: Float = 0; for k in 0..<21 { s += kernel[k] * a[y * w + at(x + k - 10, w)] }; t[y * w + x] = s } }
        for y in 0..<h { for x in 0..<w { var s: Float = 0; for k in 0..<21 { s += kernel[k] * t[at(y + k - 10, h) * w + x] }; o[y * w + x] = s } }
        return o
    }
    /// Local print: lightness against its own neighbourhood.
    static func local(_ I: [Int32], _ p: Placement) -> [Float] {
        let (w, h) = localGrid, c = cells(I, w, h, p), L = (0..<(w * h)).map { c[$0 * 3] }, m = blur(L, w, h)
        let s = blur(zip(L, m).map { ($0 - $1) * ($0 - $1) }, w, h); var v = L.indices.map { (L[$0] - m[$0]) / (max(s[$0], 1e-3).squareRoot() + 2) }
        unit(&v); return v
    }
}

/// The catalog on the phone: about 1.8 KB a card, searched exhaustively.
/// File: "INKS", version, n, colour dims, local dims (UInt32 LE); n × colour Int8; n × local Int8; JSON { ids, groups }.
public final class CardIndex {
    public let ids: [String], group: [Int]
    let n: Int, colour: [Float], local: [Float]
    public enum Failure: Error { case format }
    struct Meta: Codable { let ids: [String]; let groups: [Int] }

    public init(_ data: Data) throws {
        let b = [UInt8](data); func u(_ i: Int) -> Int { (0..<4).reduce(0) { $0 | Int(b[i * 4 + $1]) << (8 * $1) } }
        guard b.count > 20, Array(b[0..<4]) == Array("INKS".utf8), u(1) == 1, u(3) == Fingerprint.colourDims, u(4) == Fingerprint.localDims else { throw Failure.format }
        n = u(2); let a = 20 + n * u(3), e = a + n * u(4); guard b.count > e else { throw Failure.format }
        func unitRows(_ from: Int, _ d: Int, _ n: Int) -> [Float] {
            var o = [Float](repeating: 0, count: n * d)
            for i in 0..<n { var q: Float = 0; for k in 0..<d { let v = Float(Int8(bitPattern: b[from + i * d + k])); o[i * d + k] = v; q += v * v }; let z = 1 / max(1e-9, q.squareRoot()); for k in 0..<d { o[i * d + k] *= z } }
            return o
        }
        colour = unitRows(20, u(3), n); local = unitRows(a, u(4), n)
        let m = try JSONDecoder().decode(Meta.self, from: data.subdata(in: data.startIndex + e..<data.endIndex)); guard m.ids.count == n, m.groups.count == n else { throw Failure.format }
        ids = m.ids; group = m.groups
    }

    public struct Match {
        public let id: String            // the closest printing
        public let score: Float          // -1...1, not a probability
        public let gap: Float            // lead over the closest DIFFERENT art: what the decision looks at
        public let printings: [(id: String, score: Float)]   // every printing with this art, closest first
        public let top: [String]
        public let placement: Fingerprint.Placement
        let closest: [(row: Int, placement: Fingerprint.Placement)]      // the best card of each of the best arts: where the second look starts
    }
    func prints(_ i: Int) -> (colour: [Float], local: [Float]) { let a = Fingerprint.colourDims, b = Fingerprint.localDims; return (Array(colour[i * a..<(i + 1) * a]), Array(local[i * b..<(i + 1) * b])) }

    /// Best score of every card over all placements, colour and local prints averaged. `hiding`: benchmark only (a card not indexed yet).
    public func match(_ crop: RGB, hiding: Set<String> = []) -> Match? { scores(crop, hiding: hiding).map { rank($0.s, $0.at) } }
    func scores(_ crop: RGB, hiding: Set<String> = []) -> (s: [Float], at: [Int])? {
        guard crop.width == Fingerprint.cropW, crop.height == Fingerprint.cropH, n > 0 else { return nil }
        let I = Fingerprint.integral(crop), P = Fingerprint.placements, m = P.count
        var A = [[Float]](repeating: [], count: m), B = A
        A.withUnsafeMutableBufferPointer { a in B.withUnsafeMutableBufferPointer { b in
            let pa = UncheckedBox(a), pb = UncheckedBox(b)
            DispatchQueue.concurrentPerform(iterations: m) { pa.v[$0] = Fingerprint.colour(I, P[$0]); pb.v[$0] = Fingerprint.local(I, P[$0]) }
        } }
        let (c, _) = best(colour, Fingerprint.colourDims, A), (l, at) = best(local, Fingerprint.localDims, B)
        var s = [Float](repeating: 0, count: n); vDSP_vadd(c, 1, l, 1, &s, 1, vDSP_Length(n)); var half: Float = 0.5; vDSP_vsmul(s, 1, &half, &s, 1, vDSP_Length(n))
        if !hiding.isEmpty { for i in 0..<n where hiding.contains(ids[i]) { s[i] = -1 } }
        return (s, at)
    }
    func rank(_ s: [Float], _ at: [Int]) -> Match {
        let P = Fingerprint.placements, order = s.indices.sorted { s[$0] > s[$1] }, k = order[0]
        let other = order.first { group[$0] != group[k] }.map { s[$0] } ?? -1
        var arts = [Int](), seen = Set<Int>(); for i in order { if s[i] <= -1 || arts.count == SecondLook.arts { break }; if seen.insert(group[i]).inserted { arts.append(i) } }
        var once = Set<String>()      // a card with two arts has two rows: it is still one printing
        return Match(id: ids[k], score: s[k], gap: s[k] - other, printings: order.filter { group[$0] == group[k] && s[$0] > -1 && once.insert(ids[$0]).inserted }.map { (ids[$0], s[$0]) }, top: order.prefix(5).map { ids[$0] }, placement: P[at[k]], closest: arts.map { ($0, P[at[$0]]) })
    }
    private func best(_ R: [Float], _ d: Int, _ Q: [[Float]]) -> ([Float], [Int]) {   // (cards × dims) · (dims × placements), then the best placement
        let m = Q.count; var T = [Float](repeating: 0, count: d * m), S = [Float](repeating: 0, count: n * m)
        for j in 0..<m { for k in 0..<d { T[k * m + j] = Q[j][k] } }
        cblas_sgemm(CblasRowMajor, CblasNoTrans, CblasNoTrans, Int32(n), Int32(m), Int32(d), 1, R, Int32(d), T, Int32(m), 0, &S, Int32(m))
        var v = [Float](repeating: -1, count: n), a = [Int](repeating: 0, count: n)
        for i in 0..<n { for j in 0..<m where S[i * m + j] > v[i] { v[i] = S[i * m + j]; a[i] = j } }
        return (v, a)
    }
}
struct UncheckedBox<T>: @unchecked Sendable { let v: UnsafeMutableBufferPointer<T>; init(_ v: UnsafeMutableBufferPointer<T>) { self.v = v } }
