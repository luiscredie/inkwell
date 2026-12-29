import Foundation
import CoreML
import Vision
import CoreVideo

/// Finds the card's corners. The app uses the Core ML model; Vision's own rectangle finder is the comparison.
public protocol CornerFinder: AnyObject { func corners(_ f: Frame, in part: Quad?) throws -> (quad: Quad, score: Float)? }
extension CornerFinder { public func corners(_ f: Frame) throws -> (quad: Quad, score: Float)? { try corners(f, in: nil) } }

/// How a frame is looked at when the person lines the card up with the frame drawn on the screen (the guide). The guide itself is
/// already a good guess of the corners, and it does not care about dark rooms or coloured sleeves; the corner model, shown only what is
/// around the guide, helps when the hand is off. An unsure frame makes the next one try another way: a frame takes no longer.
/// Smaller guides are tried too: people hold the phone farther away than the frame asks. A flat cloth or a card much smaller than the
/// guide can give a wrong card a lead, but never with a real likeness: with a guide, `floor` is asked besides the lead.
/// Luis's recording and photos (28/12/2026), guide up to 1.55x the card or beside it: 13 wrong leads without the floor, 0 with it, 97% of the right ones kept.
public enum Framing {
    enum Way { case corners(Double), model(Double) }      // the guide itself, scaled · the corner model around it
    static let ways: [Way] = [.corners(1), .model(1.15), .corners(0.88), .model(1), .corners(0.76)]
    public static let count = ways.count
    static let floor: Float = 0.45
    static func part(_ g: Quad, _ k: Double) -> Quad {      // 3:4, turned as the guide is
        typealias P = SIMD2<Double>
        let c: P = g.center, half: Double = k / 2
        let v: P = (g.p[3] - g.p[0]) * half, r: P = g.p[1] - g.p[0]
        let tall: Double = (v * v).sum().squareRoot(), wide: Double = (r * r).sum().squareRoot()
        let u: P = r * (0.75 * tall / wide)
        let top: P = c - v, bottom: P = c + v
        return Quad([top - u, top + u, bottom + u, bottom - u])
    }
    static func scaled(_ g: Quad, _ k: Double) -> Quad { let c = g.center; return Quad(g.p.map { c + ($0 - c) * k }) }
}

/// scanner-lab/train_detector.py, converted by scanner-lab/convert_coreml.py: 256 × 192 RGB in 0...255 -> 4 corners in 0...1, presence logit.
public final class ModelCornerFinder: CornerFinder {
    let model: MLModel, input: MLMultiArray, presence: Float
    public init(compiled url: URL, presence: Float, units: MLComputeUnits = .all) throws {
        self.presence = presence
        let c = MLModelConfiguration(); c.computeUnits = units; model = try MLModel(contentsOf: url, configuration: c)
        input = try MLMultiArray(shape: [1, 3, 256, 192], dataType: .float32)
    }
    public func corners(_ f: Frame, in part: Quad?) throws -> (quad: Quad, score: Float)? {
        let v = part ?? .rect(0, 0, Double(f.width), Double(f.height)), O = v.p[0], X = v.p[1] - O, Y = v.p[3] - O
        guard let a = f.rectify(v, 192, 256) else { return nil }
        let p = input.dataPointer.assumingMemoryBound(to: Float32.self), n = 192 * 256
        for i in 0..<n { p[i] = Float(a.px[i * 3]); p[n + i] = Float(a.px[i * 3 + 1]); p[2 * n + i] = Float(a.px[i * 3 + 2]) }
        let o = try model.prediction(from: MLDictionaryFeatureProvider(dictionary: ["image": MLFeatureValue(multiArray: input)]))
        guard let q = o.featureValue(for: "corners")?.multiArrayValue, let s = o.featureValue(for: "presence")?.multiArrayValue else { return nil }
        let pr = s[0].floatValue; guard pr >= presence else { return nil }
        let quad = Quad((0..<4).map { (i: Int) -> SIMD2<Double> in
            let x: Double = q[i * 2].doubleValue, y: Double = q[i * 2 + 1].doubleValue
            let along: SIMD2<Double> = X * x, down: SIMD2<Double> = Y * y
            return O + along + down
        })
        return quad.looksLikeCard ? (quad, pr) : nil
    }
}

public final class VisionCornerFinder: CornerFinder {
    public init() {}
    public func corners(_ f: Frame, in part: Quad?) throws -> (quad: Quad, score: Float)? {
        guard let cg = f.cgImage() else { return nil }
        let r = VNDetectRectanglesRequest(); r.minimumAspectRatio = 0.5; r.maximumAspectRatio = 0.95; r.minimumSize = 0.25; r.maximumObservations = 4; r.minimumConfidence = 0.4; r.quadratureTolerance = 25
        try VNImageRequestHandler(cgImage: cg).perform([r]); let W = Double(f.width), H = Double(f.height)
        func q(_ o: VNRectangleObservation) -> Quad { Quad([o.topLeft, o.topRight, o.bottomRight, o.bottomLeft].map { SIMD2(Double($0.x) * W, (1 - Double($0.y)) * H) }) }
        return (r.results ?? []).map { (q($0), $0.confidence) }.filter { $0.0.looksLikeCard }.max { $0.0.width < $1.0.width }.map { (quad: $0.0, score: $0.1) }
    }
}

extension Frame {
    func cgImage() -> CGImage? {
        let info = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue
        guard let d = CFDataCreate(nil, base, rowBytes * height), let p = CGDataProvider(data: d) else { return nil }
        return CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: rowBytes, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGBitmapInfo(rawValue: info), provider: p, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }
}

/// Reads the collector line with Apple Vision, on the device, only when the art exists in several printings.
public enum CollectorReader {
    /// Cut from the full-resolution frame, where the card really is (`placement`), enlarged, light text turned dark.
    /// `broad`: the whole foot of the card, for corners that are a little off.
    static func strip(_ f: Frame, _ quad: Quad, _ p: Fingerprint.Placement, broad: Bool = false) -> CGImage? {
        let F = Fingerprint.self, cw = Double(F.cropW), ch = Double(F.cropH), mx = (cw - F.cardW) / 2, my = (ch - F.cardH) / 2
        guard let H = Homography(from: .rect(mx, my, F.cardW, F.cardH), to: quad) else { return nil }
        let ox = cw / 2 - F.cardW / 2 * p.s + p.dx * F.cardW, oy = ch / 2 - F.cardH / 2 * p.s + p.dy * F.cardH
        let a0 = broad ? -0.03 : 0.01, a1 = broad ? 0.50 : 0.40, b0 = broad ? 0.885 : 0.930, b1 = broad ? 1.035 : 0.998
        let x0 = ox + a0 * F.cardW * p.s, x1 = ox + a1 * F.cardW * p.s, y0 = oy + b0 * F.cardH * p.s, y1 = oy + b1 * F.cardH * p.s
        let q = Quad([[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map { H.apply($0) }), w = min(1400, max(500, Int(q.width * 3))), h = Int(Double(w) * (y1 - y0) / (x1 - x0))
        guard let a = f.rectify(q, w, h) else { return nil }
        var g = (0..<(w * h)).map { (299 * Int(a.px[$0 * 3]) + 587 * Int(a.px[$0 * 3 + 1]) + 114 * Int(a.px[$0 * 3 + 2])) / 1000 }
        var hist = [Int](repeating: 0, count: 256); for v in g { hist[v] += 1 }
        func pct(_ t: Double) -> Int { var s = 0; for i in 0..<256 { s += hist[i]; if Double(s) >= t * Double(g.count) { return i } }; return 255 }
        let lo = pct(0.05), hi = max(lo + 1, pct(0.99)); for i in g.indices { g[i] = max(0, min(255, (g[i] - lo) * 255 / (hi - lo))) }
        guard let p = CGDataProvider(data: Data(g.map { UInt8($0) }) as CFData) else { return nil }
        return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: [], provider: p, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }
    static func read(_ f: Frame, _ quad: Quad, _ p: Fingerprint.Placement, broad: Bool = false) -> [String] {
        guard let im = strip(f, quad, p, broad: broad) else { return [] }
        let r = VNRecognizeTextRequest(); r.recognitionLevel = .accurate; r.usesLanguageCorrection = false; r.recognitionLanguages = ["en-US"]; r.minimumTextHeight = broad ? 0.07 : 0.15
        try? VNImageRequestHandler(cgImage: im).perform([r])
        let lines = (r.results ?? []).map { $0.topCandidates(3).map(\.string) }
        return lines.flatMap { $0 } + [lines.compactMap(\.first).joined(separator: " ")]   // a line Vision split in two still reads whole
    }
}

/// Decision limits, from the calibration photos (scanner-lab/score.py). A lead, not a probability.
public struct Limits: Codable {
    public var tau: Float      // lead over any other art needed to accept the card
    public var rho: Float      // lead over the other printings of the same art needed for the picture alone to pick one
    public var presence: Float // detector logit below which there is no card in view
    public var tau2: Float?    // the same lead, asked of the second look; without it there is no second look
    public init(tau: Float, rho: Float, presence: Float, tau2: Float? = nil) { self.tau = tau; self.rho = rho; self.presence = presence; self.tau2 = tau2 }
}

public struct Reading {
    public enum Outcome: String, Codable { case none, unsure, choose, sure }   // no card · suggestions only · card sure, printing for the person · card and printing sure
    public var outcome: Outcome = .none
    public var id: String?                 // set only when sure
    public var printings: [String] = []    // same art, closest first
    public var top: [String] = []
    public var gap: Float = 0, score: Float = 0
    public var lead: Float?                // over the other printings of the same art
    public var quad: Quad?
    public var texts: [String] = []
    public var looks = 1                   // 2: decided on, or still unsure after, the second look
    public var lang: String?               // en fr de it ja zh, only when the line with this card's own number says it
    public var frames = 1                  // how many frames the decision rests on
    public var glare: Float = 0            // part of the card burnt to white
    public var size = SIMD2<Double>(0, 0)  // of the frame `quad` lives in
    public var ms: [String: Double] = [:]
}

/// Frame in, reading out. Holds the model and the catalog in memory; call it from one queue.
public final class Recognizer {
    public let index: CardIndex; public var limits: Limits
    let finder: CornerFinder
    public init(index: CardIndex, finder: CornerFinder, limits: Limits) { self.index = index; self.finder = finder; self.limits = limits }

    /// The art is matched on every frame; the collector line is read only when `ocr` is true (the frame that confirms a card).
    /// Without it a card with several printings is at most `choose`. `second`: may look again, a few tenths of a second, when not sure.
    public func read(_ f: Frame, ocr: Bool = true, second: Bool = true, memory: ScoreMemory? = nil, guide: Quad? = nil, framing: Int = 0, broad: Bool = false, quad given: Quad? = nil, hiding: Set<String> = []) throws -> Reading {
        var r = Reading(), t = DispatchTime.now(); func lap(_ k: String) { let n = DispatchTime.now(); r.ms[k] = Double(n.uptimeNanoseconds - t.uptimeNanoseconds) / 1e6; t = n }
        var own = given, part: Quad?      // own: corners that need no model
        if own == nil, let g = guide { switch Framing.ways[framing % Framing.count] { case .corners(let k): own = Framing.scaled(g, k); case .model(let k): part = Framing.part(g, k) } }
        let floor = guide == nil ? -1 : Framing.floor
        var q: Quad; if let g = own { q = g } else { let c = try finder.corners(f, in: part); lap("detect"); guard let c else { if guide == nil { memory?.clear() }; return r }; q = c.quad }
        r.quad = q; r.size = [Double(f.width), Double(f.height)]; let F = Fingerprint.self, mx = F.margin * F.cardW, my = F.margin * F.cardH
        guard let H = Homography(from: .rect(mx, my, F.cardW, F.cardH), to: q) else { return r }
        let wide = Quad([[0, 0], [Double(F.cropW), 0], [Double(F.cropW), Double(F.cropH)], [0, Double(F.cropH)]].map { H.apply($0) })
        guard let crop = f.rectify(wide, F.cropW, F.cropH) else { return r }; lap("rectify")
        guard let first = index.scores(crop, hiding: hiding) else { return r }
        var m = index.rank(first.s, first.at), needed = limits.tau; r.glare = crop.burnt
        if let memory { memory.add(first.s, q); if m.gap < limits.tau, memory.count > 1 { let a = index.rank(memory.mean(), first.at); if a.gap >= limits.tau, a.score >= floor { m = a; r.frames = memory.count } } }
        lap("match")
        if m.gap < limits.tau || m.score < floor, second, let t2 = limits.tau2 {
            r.looks = 2; needed = t2
            if let p = SecondLook.corners(f, q, m.closest, index), let w = SecondLook.wide(p), let c = f.rectify(w, F.cropW, F.cropH), let n = index.match(c, hiding: hiding) { q = p; m = n; r.quad = p }
            lap("second")
        }
        r.gap = m.gap; r.score = m.score; r.printings = m.printings.map(\.id); r.top = m.top
        guard m.gap >= needed, m.score >= floor else { r.outcome = .unsure; return r }
        if ocr {
            r.texts = CollectorReader.read(f, q, m.placement)
            if broad, m.printings.count > 1, !CollectorLine.twins(r.printings), CollectorLine.decide(r.texts, among: r.printings) == nil { r.texts += CollectorReader.read(f, q, m.placement, broad: true) }
            lap("ocr")
        }
        r.lang = CollectorLine.language(r.texts, among: r.printings)
        let wrong = ocr && CollectorLine.contradicts(r.texts, m.id)
        if m.printings.count == 1 {      // right art, another number, read twice: a printing the index does not have yet
            r.outcome = wrong ? .unsure : .sure; r.id = wrong ? nil : m.id; return r
        }
        let lead = m.printings[0].score - m.printings[1].score, clear = lead >= limits.rho * (broad ? 2 : 1);      // a pocket of a page has fewer pixels: the picture alone needs twice the lead
        r.lead = lead
        var pick: String?
        if ocr, !CollectorLine.twins(r.printings) {
            pick = CollectorLine.decide(r.texts, among: r.printings)
            if let p = pick { if clear, p != m.id { pick = nil } }      // number and picture disagree: the person decides
            else if clear, !wrong { pick = m.id }
        }
        r.outcome = pick == nil ? .choose : .sure; r.id = pick
        return r
    }
}
