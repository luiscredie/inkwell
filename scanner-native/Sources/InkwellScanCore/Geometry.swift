import Foundation
import CoreVideo

/// Card corners in picture pixels: top-left, top-right, bottom-right, bottom-left.
public struct Quad: Codable, Equatable {
    public var p: [SIMD2<Double>]
    public init(_ p: [SIMD2<Double>]) { precondition(p.count == 4); self.p = p }
    public static func rect(_ x: Double, _ y: Double, _ w: Double, _ h: Double) -> Quad { Quad([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]) }
    public var width: Double { let d = p[1] - p[0], e = p[2] - p[3]; return ((d * d).sum().squareRoot() + (e * e).sum().squareRoot()) / 2 }
    public var center: SIMD2<Double> { (p[0] + p[1] + p[2] + p[3]) / 4 }
    /// A card seen by a phone: convex, turning one way, roughly 63 × 88.
    public var looksLikeCard: Bool {
        for i in 0..<4 { let a = p[i], b = p[(i + 1) % 4], c = p[(i + 2) % 4], u = b - a, v = c - b; if u.x * v.y - u.y * v.x <= 0 { return false } }
        let l = p[3] - p[0], r = p[2] - p[1], h = ((l * l).sum().squareRoot() + (r * r).sum().squareRoot()) / 2
        return h > 0 && (0.5...0.95).contains(width / h)
    }
}

/// 3 × 3 projective map sending the four `from` points to the four `to` points.
public struct Homography {
    let m: [Double]
    public init?(from s: Quad, to d: Quad) {
        var a = [[Double]](), n = 8
        for i in 0..<4 { let u = s.p[i].x, v = s.p[i].y, x = d.p[i].x, y = d.p[i].y
            a.append([u, v, 1, 0, 0, 0, -u * x, -v * x, x]); a.append([0, 0, 0, u, v, 1, -u * y, -v * y, y]) }
        n = 8
        for c in 0..<n {
            guard let r = (c..<n).max(by: { abs(a[$0][c]) < abs(a[$1][c]) }), abs(a[r][c]) > 1e-12 else { return nil }
            a.swapAt(c, r)
            for k in 0..<n where k != c { let f = a[k][c] / a[c][c]; if f != 0 { for j in c...n { a[k][j] -= f * a[c][j] } } }
        }
        m = (0..<n).map { a[$0][n] / a[$0][$0] } + [1]
    }
    @inline(__always) public func apply(_ q: SIMD2<Double>) -> SIMD2<Double> {
        let w = m[6] * q.x + m[7] * q.y + m[8]
        return [(m[0] * q.x + m[1] * q.y + m[2]) / w, (m[3] * q.x + m[4] * q.y + m[5]) / w]
    }
}

/// An RGB picture, 3 bytes a pixel, owned by us.
public struct RGB {
    public let width: Int, height: Int
    public var px: [UInt8]
    public init(width: Int, height: Int, px: [UInt8]) { precondition(px.count == width * height * 3); self.width = width; self.height = height; self.px = px }
}

/// A 32BGRA camera frame or decoded photo, read in place: nothing is copied but the few pixels asked for.
public struct Frame {
    public let base: UnsafePointer<UInt8>, width: Int, height: Int, rowBytes: Int
    public init(base: UnsafePointer<UInt8>, width: Int, height: Int, rowBytes: Int) { self.base = base; self.width = width; self.height = height; self.rowBytes = rowBytes }

    /// The part of the picture inside `quad`, straightened to w × h. Every output pixel is the mean of n × n bilinear samples
    /// (n follows the shrink factor, up to 4), so a 12-megapixel card does not alias.
    public func rectify(_ quad: Quad, _ w: Int, _ h: Int) -> RGB? {
        guard let H = Homography(from: .rect(0, 0, Double(w), Double(h)), to: quad) else { return nil }
        let n = max(1, min(4, Int((quad.width / Double(w)).rounded(.up)))), m = H.m, W = Double(width) - 1.001, HH = Double(height) - 1.001, k = 1 / Float(n * n)
        var out = [UInt8](repeating: 0, count: w * h * 3)
        out.withUnsafeMutableBufferPointer { o in
            let dst = o.baseAddress!
            DispatchQueue.concurrentPerform(iterations: 4) { part in
                for y in (h * part / 4)..<(h * (part + 1) / 4) { for x in 0..<w {
                    var r: Float = 0, g: Float = 0, b: Float = 0
                    for j in 0..<n { for i in 0..<n {
                        let u = Double(x) + (Double(i) + 0.5) / Double(n), v = Double(y) + (Double(j) + 0.5) / Double(n), q = m[6] * u + m[7] * v + 1
                        let fx = min(W, max(0, (m[0] * u + m[1] * v + m[2]) / q - 0.5)), fy = min(HH, max(0, (m[3] * u + m[4] * v + m[5]) / q - 0.5))
                        let x0 = Int(fx), y0 = Int(fy), ax = Float(fx - Double(x0)), ay = Float(fy - Double(y0))
                        let p = base + y0 * rowBytes + x0 * 4, s = p + rowBytes
                        let c0 = (1 - ax) * (1 - ay), c1 = ax * (1 - ay), c2 = (1 - ax) * ay, c3 = ax * ay
                        b += Float(p[0]) * c0 + Float(p[4]) * c1 + Float(s[0]) * c2 + Float(s[4]) * c3
                        g += Float(p[1]) * c0 + Float(p[5]) * c1 + Float(s[1]) * c2 + Float(s[5]) * c3
                        r += Float(p[2]) * c0 + Float(p[6]) * c1 + Float(s[2]) * c2 + Float(s[6]) * c3
                    } }
                    let q = (y * w + x) * 3
                    dst[q] = UInt8(r * k + 0.5); dst[q + 1] = UInt8(g * k + 0.5); dst[q + 2] = UInt8(b * k + 0.5)
                } }
            }
        }
        return RGB(width: w, height: h, px: out)
    }

    /// Reads a 32BGRA pixel buffer while it is locked.
    public static func with<T>(_ pb: CVPixelBuffer, _ body: (Frame) throws -> T) rethrows -> T? {
        guard CVPixelBufferGetPixelFormatType(pb) == kCVPixelFormatType_32BGRA else { return nil }
        CVPixelBufferLockBaseAddress(pb, .readOnly); defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
        guard let b = CVPixelBufferGetBaseAddress(pb) else { return nil }
        return try body(Frame(base: b.assumingMemoryBound(to: UInt8.self), width: CVPixelBufferGetWidth(pb), height: CVPixelBufferGetHeight(pb), rowBytes: CVPixelBufferGetBytesPerRow(pb)))
    }
}

extension RGB {
    /// Part of the card (the crop without its margin) burnt to white by a lamp.
    var burnt: Float {
        var n = 0, all = 0
        for y in stride(from: height / 12, to: height * 11 / 12, by: 3) { for x in stride(from: width / 12, to: width * 11 / 12, by: 3) { let p = (y * width + x) * 3; all += 1; if px[p] > 244, px[p + 1] > 244, px[p + 2] > 240 { n += 1 } } }
        return all > 0 ? Float(n) / Float(all) : 0
    }
}

/// Where people hold the phone, and the lens and zoom that follow from it. Luis's screenshot (28/12/2026): about 145 mm. Recent main lenses
/// focus only from 200-240 mm, so there the ultra-wide one (which focuses from 20 mm) reads, zoomed until a 63 mm card fills the guide.
enum Hold {
    static let usual = 150.0      // mm
    static func needsNearLens(mainFocus: Double) -> Bool { mainFocus > usual * 1.1 }
    /// With the main lens: the usual distance, or a little beyond its shortest focus.
    static func distance(mainFocus: Double) -> Double { max(usual, mainFocus * 1.15) }
    /// `part`: the guide's width over the frame's short side.
    static func zoom(at distance: Double, fov: Double, part: Double = 0.59) -> Double {
        guard fov > 0 else { return 1.5 }
        return min(2.5, max(1, part * 2 * distance * tan(fov / 2 * .pi / 180) * 9 / 16 / 63))
    }
}

/// The guide as drawn on the screen (`rect`, points of a `view` filled by the picture, resizeAspectFill), in frame pixels.
public struct ScreenGuide: Equatable {
    public var rect: SIMD4<Double>, view: SIMD2<Double>      // x y w h · width height
    public var turns: Int      // quarter turns clockwise of the card inside it (a stand may see it lying on its side)
    public init(rect: SIMD4<Double>, view: SIMD2<Double>, turns: Int = 0) { self.rect = rect; self.view = view; self.turns = ((turns % 4) + 4) % 4 }
    public func quad(_ w: Double, _ h: Double) -> Quad {
        let k = max(view.x / w, view.y / h), ox = (view.x - w * k) / 2, oy = (view.y - h * k) / 2
        let s = Quad.rect((rect.x - ox) / k, (rect.y - oy) / k, rect.z / k, rect.w / k).p; return Quad((0..<4).map { s[($0 + turns) % 4] })      // the card's own top left first
    }
}
