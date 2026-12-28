import Foundation
import CoreGraphics
import ImageIO

/// A binder page (or cards laid out in rows) in one still picture. The guide is only the first guess of where the pockets are: a page 4%
/// off already loses a third of its cards. So: read the nine pockets of the guide; the sure ones say where their neighbours must be,
/// one after another; when that leaves cards out, the corner model looks for more over the whole photo. Then the numbers, all at once.
/// What stays unsure comes back as such: the person decides.
/// Measured in Python (28/12/2026): Luis's recording with the guide moved 4%, 24 -> 36 of 36 cards, moved 8%, 8 -> 33 of 36; 24 drawn pages 207 of
/// 208; 16 pages put together from his real card photos 139 of 142; no wrong or misplaced card in any of them.
public final class PageReader {
    public struct Result { public var pockets: [Reading], page: Quad }      // page: the grid as the cards really lie
    typealias P = SIMD2<Double>
    struct Cell: Hashable { var c: Int, r: Int }
    static let cardInPocket = 0.94, budget = 60, wanted = 8      // a card fills this much of its pocket · reads at most · enough cards to stop searching
    let R: Recognizer, f: Frame, page: Quad, cols: Int, rows: Int
    private var spent = 0
    init(_ R: Recognizer, _ f: Frame, _ page: Quad, _ cols: Int, _ rows: Int) { self.R = R; self.f = f; self.page = page; self.cols = cols; self.rows = rows }

    public static func read(_ R: Recognizer, _ f: Frame, page: Quad, cols: Int = 3, rows: Int = 3) throws -> Result { try PageReader(R, f, page, cols, rows).run() }

    static func pocket(_ page: Quad, _ i: Int, cols: Int, rows: Int) -> Quad? {
        guard let H = Homography(from: .rect(0, 0, Double(cols), Double(rows)), to: page) else { return nil }
        let x = Double(i % cols), y = Double(i / cols), k = cardInPocket, m = (1 - k) / 2
        let r = Quad.rect(x + m, y + m, k, k); return Quad(r.p.map { H.apply($0) })
    }
    static func length(_ v: P) -> Double { (v * v).sum().squareRoot() }

    /// Around the place with the corner model, then the place itself. No number yet.
    private func look(_ g: Quad, itselfFirst: Bool = false) throws -> Reading? {
        spent += 1
        for way in itselfFirst ? [0, 1] : [1, 0] {
            let r = try R.read(f, ocr: false, second: false, guide: g, framing: way)
            if r.outcome == .sure || r.outcome == .choose { return r }
        }
        return nil
    }

    private func run() throws -> Result {
        let n = cols * rows; var first = [Int: Reading](), found = [Reading]()
        for i in 0..<n { if let g = Self.pocket(page, i, cols: cols, rows: rows), let r = try look(g) { first[i] = r; found.append(r) } }
        var got = [Cell: Reading](), grid = Grid.straight(page, cols, rows)
        if first.count == n {
            for (i, r) in first { got[Cell(c: i % cols, r: i / cols)] = r }
            grid = Grid.fit(got, pull: grid)
        } else {
            if !found.isEmpty { (got, grid) = try grow(&found) }
            if got.count < min(Self.wanted, n) {
                for q in try seeds().prefix(24) {
                    if spent >= Self.budget { break }
                    let c = q.center
                    if found.contains(where: { Self.length($0.quad!.center - c) < 0.5 * q.width }) { continue }
                    guard let r = try look(q, itselfFirst: true) else { continue }
                    found.append(r); let (g2, m2) = try grow(&found)
                    if g2.count >= got.count { got = g2; grid = m2 }
                    if got.count >= min(Self.wanted, n) { break }
                }
            }
        }
        // the ones still missing, where the grid says they are: the slow second look
        let shape = Self.shape(Array(got.values)); var out = [Reading](repeating: Reading(), count: n)
        for i in 0..<n {
            let k = Cell(c: i % cols, r: i / cols)
            if let r = got[k] { out[i] = r; continue }
            let at: Quad? = shape.map { s in let p = grid.at(k); return Quad(s.map { p + $0 }) } ?? Self.pocket(page, i, cols: cols, rows: rows)
            guard let g = at, g.p.allSatisfy({ $0.x > -g.width && $0.y > -g.width && $0.x < Double(f.width) + g.width && $0.y < Double(f.height) + g.width }) else { continue }
            var r = try R.read(f, ocr: false, second: true, guide: g, framing: 0)
            if r.outcome != .sure && r.outcome != .choose { r.outcome = .unsure; r.id = nil }
            out[i] = r
        }
        numbers(&out)
        return Result(pockets: out, page: grid.outline(cols, rows))
    }

    /// The collector lines of all the sure cards at once: corners are known, so nothing shared is touched.
    private func numbers(_ out: inout [Reading]) {
        let todo = out.indices.filter { out[$0].outcome == .sure || out[$0].outcome == .choose }, now = out
        var done = [Reading?](repeating: nil, count: out.count)
        done.withUnsafeMutableBufferPointer { b in
            let box = UncheckedBox(b)
            DispatchQueue.concurrentPerform(iterations: todo.count) { k in
                let i = todo[k]; guard let q = now[i].quad else { return }
                // a number not read, or read as another card's: small print, so two slightly different cuts get a say before the person does
                var first: Reading?
                for k in [1, 1.02, 0.98] {
                    guard let r = try? R.read(f, second: false, broad: true, quad: Framing.scaled(q, k)) else { continue }
                    if r.outcome == .sure || (r.outcome == .choose && CollectorLine.twins(r.printings)) { box.v[i] = r; return }      // twins: no number tells them apart
                    if first == nil || (first!.outcome == .unsure && r.outcome == .choose) { first = r }
                }
                box.v[i] = first
            }
        }
        for i in todo { if let r = done[i] { out[i] = r } }
    }

    // MARK: where the cards lie

    /// Centres of the pockets: o + c·u + r·v.
    struct Grid {
        var o: P, u: P, v: P
        func at(_ k: Cell) -> P { let a: P = u * Double(k.c), b: P = v * Double(k.r); return o + a + b }
        /// Column and row of a point, not rounded.
        func place(_ p: P) -> P { let d = p - o, det = u.x * v.y - u.y * v.x; guard abs(det) > 1e-9 else { return P(99, 99) }; return P((d.x * v.y - d.y * v.x) / det, (u.x * d.y - u.y * d.x) / det) }
        func outline(_ cols: Int, _ rows: Int) -> Quad {
            func q(_ c: Double, _ r: Double) -> P { let a: P = u * c, b: P = v * r; return o + a + b }
            let c = Double(cols) - 0.5, r = Double(rows) - 0.5; return Quad([q(-0.5, -0.5), q(c, -0.5), q(c, r), q(-0.5, r)])
        }
        static func straight(_ page: Quad, _ cols: Int, _ rows: Int) -> Grid {
            let p = page.p, a: P = p[1] - p[0], b: P = p[2] - p[3], c: P = p[3] - p[0], d: P = p[2] - p[1]
            let u: P = (a + b) / (2 * Double(cols)), v: P = (c + d) / (2 * Double(rows)), m: P = page.center
            let x: P = u * (Double(cols - 1) / 2), y: P = v * (Double(rows - 1) / 2); return Grid(o: m - x - y, u: u, v: v)
        }
        /// Least squares over the cards found, pulled a little towards `pull`, which decides alone what they do not say.
        static func fit(_ got: [Cell: Reading], pull: Grid) -> Grid {
            var A: [[Double]] = [[1e-6, 0, 0], [0, 0.15, 0], [0, 0, 0.15]], B: [P] = [pull.o * 1e-6, pull.u * 0.15, pull.v * 0.15]
            for (k, r) in got { let w: [Double] = [1, Double(k.c), Double(k.r)], c = r.quad!.center; for i in 0..<3 { B[i] += c * w[i]; for j in 0..<3 { A[i][j] += w[i] * w[j] } } }
            for i in 0..<3 {      // symmetric and positive: no pivoting needed
                for k in 0..<3 where k != i { let m = A[k][i] / A[i][i]; for j in 0..<3 { A[k][j] -= m * A[i][j] }; B[k] -= B[i] * m }
            }
            return Grid(o: B[0] / A[0][0], u: B[1] / A[1][1], v: B[2] / A[2][2])
        }
    }
    /// The usual card, as corners around its centre.
    static func shape(_ rs: [Reading]) -> [P]? {
        let qs = rs.compactMap(\.quad); guard !qs.isEmpty else { return nil }
        func mid(_ v: [Double]) -> Double { let s = v.sorted(), n = s.count; return n % 2 == 1 ? s[n / 2] : (s[n / 2 - 1] + s[n / 2]) / 2 }
        return (0..<4).map { i in P(mid(qs.map { $0.p[i].x - $0.center.x }), mid(qs.map { $0.p[i].y - $0.center.y })) }
    }

    /// From the card nearest the middle outwards: where the grid says a card must be, one is looked for, and what is found corrects the grid.
    private func grow(_ all: inout [Reading]) throws -> ([Cell: Reading], Grid) {
        var cards = [Reading]()
        for r in all where !cards.contains(where: { Self.length($0.quad!.center - r.quad!.center) < 0.5 * r.quad!.width }) { cards.append(r) }
        let s = Self.shape(cards)!, top: P = s[1] - s[0], foot: P = s[2] - s[3], left: P = s[3] - s[0], right: P = s[2] - s[1]
        let across: P = (top + foot) * 0.55, down: P = (left + right) * 0.54, W = Self.length(s[1] - s[0]), mid = page.center
        let start = cards.indices.min { Self.length(cards[$0].quad!.center - mid) < Self.length(cards[$1].quad!.center - mid) }!
        let base = Grid(o: cards[start].quad!.center, u: across, v: down); var got = [Cell(c: 0, r: 0): cards[start]], rest = cards, tried = [P](), grid = base
        rest.remove(at: start)
        func adopt() {      // nearest first: each one makes the grid surer for the next
            while true {
                grid = Grid.fit(got, pull: base); var best: (n: Int, k: Cell, i: Int)?
                for (i, r) in rest.enumerated() {
                    let x = grid.place(r.quad!.center), k = Cell(c: Int(x.x.rounded()), r: Int(x.y.rounded()))
                    guard abs(x.x) < 50, abs(x.y) < 50, got[k] == nil, max(abs(x.x - Double(k.c)), abs(x.y - Double(k.r))) < 0.3 else { continue }
                    let n = got.keys.map { abs($0.c - k.c) + abs($0.r - k.r) }.min()!
                    if best == nil || n < best!.n { best = (n, k, i) }
                }
                guard let b = best else { return }
                got[b.k] = rest.remove(at: b.i)
            }
        }
        adopt()
        while got.count < 16, spent < Self.budget {
            let cs = got.keys.map(\.c), rs = got.keys.map(\.r); var next: (n: Int, k: Cell, p: P)?
            let c0 = cs.max()! - cols + 1, c1 = cs.min()! + cols - 1, r0 = rs.max()! - rows + 1, r1 = rs.min()! + rows - 1
            if c0 <= c1, r0 <= r1 { for c in c0...c1 { for r in r0...r1 {
                let k = Cell(c: c, r: r), p = grid.at(k)
                if got[k] != nil || p.x <= 0 || p.y <= 0 || p.x >= Double(f.width) || p.y >= Double(f.height) || tried.contains(where: { Self.length($0 - p) < 0.06 * W }) { continue }
                let n = got.keys.map { abs($0.c - c) + abs($0.r - r) }.min()!
                if next == nil || n < next!.n { next = (n, k, p) }
            } } }
            guard let t = next else { break }
            tried.append(t.p)
            guard let z = try look(Quad(s.map { t.p + $0 })), let c = z.quad?.center else { continue }
            if Self.length(c - t.p) < 0.45 * W { got[t.k] = z; all.append(z); grid = Grid.fit(got, pull: base) }
            else if !got.values.contains(where: { Self.length($0.quad!.center - c) < 0.5 * W }), !rest.contains(where: { Self.length($0.quad!.center - c) < 0.5 * W }) { rest.append(z); all.append(z); adopt() }
        }
        // of all the cards, the cols × rows block with most of them; then the one nearest the guide
        let cs = got.keys.map(\.c), rs = got.keys.map(\.r); var best: (score: Double, c: Int, r: Int)?
        let ca = cs.max()! - cols + 1, cb = cs.min()!, ra = rs.max()! - rows + 1, rb = rs.min()!
        for c in min(ca, cb)...max(ca, cb) { for r in min(ra, rb)...max(ra, rb) {
            let n = got.keys.filter { $0.c >= c && $0.c < c + cols && $0.r >= r && $0.r < r + rows }.count
            let x: P = grid.u * (Double(c) + Double(cols - 1) / 2), y: P = grid.v * (Double(r) + Double(rows - 1) / 2), far = Self.length(grid.o + x + y - mid) / W
            let k = Double(n) - 0.4 * far; if best == nil || k > best!.score { best = (k, c, r) }
        } }
        let b = best!; var out = [Cell: Reading]()
        for (k, r) in got where k.c >= b.c && k.c < b.c + cols && k.r >= b.r && k.r < b.r + rows { out[Cell(c: k.c - b.c, r: k.r - b.r)] = r }
        return (out, Grid(o: grid.at(Cell(c: b.c, r: b.r)), u: grid.u, v: grid.v))
    }

    /// Cards the corner model sees anywhere in the guide, likeliest first.
    private func seeds() throws -> [Quad] {
        guard let H = Homography(from: .rect(0, 0, 1, 1), to: page) else { return [] }
        var s = [(quad: Quad, score: Float)]()
        for k in [1.0, 0.7, 1.4] {
            let side = k / 3, n = Int(((1 - side) / (side / 2)).rounded(.up)) + 1, h = side / 2 * Self.cardInPocket, span = 1 - side
            for a in 0..<n { for b in 0..<n {
                let x = side / 2 + span * Double(b) / Double(n - 1), y = side / 2 + span * Double(a) / Double(n - 1)
                let g = Quad(Quad.rect(x - h, y - h, 2 * h, 2 * h).p.map { H.apply($0) })
                guard let c = try R.finder.corners(f, in: Framing.part(g, 1.15)) else { continue }
                let tall = Self.length(c.quad.p[3] - c.quad.p[0]) / max(1, c.quad.width); if tall > 1.2, tall < 1.6 { s.append((c.quad, c.score)) }
            } }
        }
        var out = [Quad]()
        for c in s.sorted(by: { $0.score > $1.score }) where !out.contains(where: { Self.length($0.center - c.quad.center) < 0.35 * $0.width }) { out.append(c.quad) }
        return out
    }
}

/// A JPEG or PNG as a frame, upright, valid only inside `body`.
public enum Still {
    /// Upright, no side longer than `most`.
    public static func image(_ data: Data, most: Int = 100_000) -> CGImage? {
        guard let src = CGImageSourceCreateWithData(data as CFData, nil), let p = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
              let w = (p[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue, let h = (p[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue else { return nil }
        let o: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: min(most, max(w, h))]
        return CGImageSourceCreateThumbnailAtIndex(src, 0, o as CFDictionary)
    }
    /// Width and height once upright.
    public static func size(_ data: Data) -> (Int, Int)? {
        guard let src = CGImageSourceCreateWithData(data as CFData, nil), let p = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
              let w = (p[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue, let h = (p[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue else { return nil }
        return ((p[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1) > 4 ? (h, w) : (w, h)
    }
    public static func with<T>(_ data: Data, _ body: (Frame) throws -> T) throws -> T? {
        guard let im = image(data) else { return nil }
        let w = im.width, h = im.height; guard w > 1, h > 1, w * h <= 50_000_000 else { return nil }
        var px = [UInt8](repeating: 0, count: w * h * 4)
        return try px.withUnsafeMutableBytes { (b: UnsafeMutableRawBufferPointer) -> T? in
            let info = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue
            guard let base = b.baseAddress, let c = CGContext(data: base, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: info) else { return nil }
            c.draw(im, in: CGRect(x: 0, y: 0, width: w, height: h))
            return try body(Frame(base: UnsafePointer(base.assumingMemoryBound(to: UInt8.self)), width: w, height: h, rowBytes: w * 4))
        }
    }
}
