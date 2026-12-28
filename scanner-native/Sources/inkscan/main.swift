// The native pipeline over a folder of photos (scanner-lab/synth.py or real ones), one JSON row per photo.
//   inkscan PHOTOS RESOURCES OUT.json [--detector model|vision|truth] [--units all|cpu|gpu|ane] [--limits tau,rho]
import Foundation
import CoreGraphics
import CoreML
import ImageIO
import InkwellScanCore

struct Truth: Codable { struct P: Codable { let file: String, cond: String, id: String?, group: [String], corners: [[Double]] }; let photos: [P] }
struct Row: Codable { let file: String, cond: String, truth: String?, group: [String], outcome: String, id: String?, printings: [String], top: [String], gap: Float, lead: Float?, texts: [String], quad: Quad?, err: Double?, looks: Int, ms: [String: Double], total: Double, unseen: String?, unseenGap: Float?, unseenId: String?, unseenLooks: Int? }
struct Out: Codable { let machine: String, os: String, detector: String, units: String, init_ms: Double, footprint_mb: Double, cards: Int, limits: Limits, rows: [Row] }

let a = CommandLine.arguments; func opt(_ k: String, _ d: String) -> String { a.firstIndex(of: k).map { a[$0 + 1] } ?? d }
guard a.count >= 4 else { print("inkscan PHOTOS RESOURCES OUT.json [--detector model|vision|truth] [--units all|cpu|gpu|ane]"); exit(2) }
let dir = URL(fileURLWithPath: a[1]), res = URL(fileURLWithPath: a[2]), det = opt("--detector", "model"), units = opt("--units", "all")
func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e6 }
func footprint() -> Double { var i = task_vm_info_data_t(), c = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / 4); _ = withUnsafeMutablePointer(to: &i) { $0.withMemoryRebound(to: integer_t.self, capacity: Int(c)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &c) } }; return Double(i.phys_footprint) / 1048576 }
func sysctl(_ n: String) -> String { var s = 0; sysctlbyname(n, nil, &s, nil, 0); var b = [CChar](repeating: 0, count: max(1, s)); sysctlbyname(n, &b, &s, nil, 0); return String(cString: b) }

func dist(_ a: SIMD2<Double>, _ b: SIMD2<Double>) -> Double { let d = a - b; return (d.x * d.x + d.y * d.y).squareRoot() }
/// Mean corner distance as a part of the card's width.
func cornerError(_ q: Quad, _ t: Quad) -> Double { var s = 0.0; for i in 0..<4 { s += dist(q.p[i], t.p[i]) }; return s / 4 / dist(t.p[0], t.p[1]) }

let t0 = now(); let index = try CardIndex(Data(contentsOf: res.appendingPathComponent("card-index.bin")))
var lim = try JSONDecoder().decode(Limits.self, from: Data(contentsOf: res.appendingPathComponent("limits.json"))); let l = opt("--limits", "").split(separator: ",").compactMap { Float($0) }; if l.count == 2 { lim = Limits(tau: l[0], rho: l[1], presence: lim.presence, tau2: lim.tau2) }; if a.contains("--one-look") { lim.tau2 = nil }
let mu: MLComputeUnits = ["cpu": .cpuOnly, "gpu": .cpuAndGPU, "ane": .cpuAndNeuralEngine][units] ?? .all
let finder: CornerFinder = det == "model" ? try ModelCornerFinder(compiled: MLModel.compileModel(at: res.appendingPathComponent("InkwellCorners.mlpackage")), presence: lim.presence, units: mu) : VisionCornerFinder()
let R = Recognizer(index: index, finder: finder, limits: lim), initMs = now() - t0
if a.contains("--pages") {      // tools/pagescan_synth.py pages: every pocket settled, left to the person, or wrong
    struct Pages: Codable { struct P: Codable { let file: String, cond: String, cards: [String?], user: [[Double]] }; let pages: [P] }
    let all = try JSONDecoder().decode(Pages.self, from: Data(contentsOf: dir.appendingPathComponent("truth.json"))).pages; var bad = 0
    for off in [0.0, 0.05, 0.1] {      // the guide moved by this part of the page, down and to the right
    var n = 0, sure = 0, choose = 0, wrong = [String](), left = [String](), times = [Double]()
    for p in all {
        let d = try Data(contentsOf: dir.appendingPathComponent(p.file)), t = now()
        guard let got = try Still.with(d, { try PageReader.read(R, $0, page: Quad(p.user.map { (c: [Double]) -> SIMD2<Double> in SIMD2<Double>(c[0] + off * (p.user[1][0] - p.user[0][0]), c[1] + off * (p.user[3][1] - p.user[0][1])) })) }) else { fatalError(p.file) }
        times.append(now() - t)
        for (i, r) in got.pockets.enumerated() {
            let want = p.cards[i], name = "\(p.cond) \(want ?? "empty")"; if want != nil { n += 1 }
            switch r.outcome {
            case .sure: if r.id == want { sure += 1 } else { wrong.append("\(name) -> \(r.id ?? "?") \(r.texts)") }
            case .choose: if let w = want, r.printings.contains(w) { choose += 1 } else { wrong.append("\(name) -> choose \(r.printings)") }
            default: if want != nil { left.append("\(name) \(r.top.first ?? "-") \(String(format: "%.3f %.2f", r.gap, r.score)) \(r.texts.prefix(2))") }
            }
        }
    }
    times.sort(); print("PAGES off \(off) \(all.count) cards \(n) sure \(sure) choose \(choose) left \(left.count) wrong \(wrong.count) ms/page median \(Int(times[times.count / 2])) max \(Int(times.last ?? 0))")
    print("LEFT", left); print("WRONG", wrong); bad += wrong.count
    }
    exit(bad == 0 ? 0 : 1)
}
let truth = try JSONDecoder().decode(Truth.self, from: Data(contentsOf: dir.appendingPathComponent("truth.json"))); var rows = [Row](); var warm = false
for p in truth.photos {
    guard let src = CGImageSourceCreateWithURL(dir.appendingPathComponent(p.file) as CFURL, nil), let im = CGImageSourceCreateImageAtIndex(src, 0, nil) else { fatalError(p.file) }
    let w = im.width, h = im.height; var px = [UInt8](repeating: 0, count: w * h * 4)
    try px.withUnsafeMutableBytes { b in
        let c = CGContext(data: b.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: im.colorSpace ?? CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue)!
        c.draw(im, in: CGRect(x: 0, y: 0, width: w, height: h))
        let f = Frame(base: b.baseAddress!.assumingMemoryBound(to: UInt8.self), width: w, height: h, rowBytes: w * 4), tq = Quad(p.corners.map { SIMD2($0[0], $0[1]) })
        if !warm { for _ in 0..<3 { _ = try R.read(f) }; warm = true }
        let t = now(), r = try R.read(f, quad: det == "truth" ? tq : nil), el = now() - t
        var u: Reading?; if p.id != nil { u = try R.read(f, quad: r.quad ?? tq, hiding: Set(p.group)) }
        let e = r.quad.map { cornerError($0, tq) }
        rows.append(Row(file: p.file, cond: p.cond, truth: p.id, group: p.group, outcome: r.outcome.rawValue, id: r.id, printings: r.printings, top: r.top, gap: r.gap, lead: r.lead, texts: r.texts, quad: r.quad, err: e, looks: r.looks, ms: r.ms, total: el, unseen: u?.outcome.rawValue, unseenGap: u?.gap, unseenId: u?.id, unseenLooks: u?.looks))
    }
}
let o = Out(machine: sysctl("machdep.cpu.brand_string") + " (" + sysctl("hw.model") + ")", os: ProcessInfo.processInfo.operatingSystemVersionString, detector: det, units: units, init_ms: initMs, footprint_mb: footprint(), cards: index.ids.count, limits: lim, rows: rows)
try JSONEncoder().encode(o).write(to: URL(fileURLWithPath: a[3])); print("\(rows.count) photos, \(o.machine), init \(Int(initMs)) ms, footprint \(Int(o.footprint_mb)) MB")
