import XCTest
@testable import InkwellScanCore

final class CoreTests: XCTestCase {
    func fixture(_ n: String) throws -> Data { try Data(contentsOf: XCTUnwrap(Bundle.module.url(forResource: "Fixtures/\(n)", withExtension: "json"))) }

    // the Swift prints are the Python prints
    func testFingerprintsMatchTheLab() throws {
        struct G: Codable { let rgb: String, placements: [Int], grid: [[Double]], colour: [String], local: [String] }
        let g = try JSONDecoder().decode(G.self, from: fixture("golden")), im = RGB(width: 300, height: 420, px: [UInt8](Data(base64Encoded: g.rgb)!)), I = Fingerprint.integral(im)
        XCTAssertEqual(g.grid.count, Fingerprint.placements.count)
        for (a, b) in zip(g.grid, Fingerprint.placements) { XCTAssertEqual(a[0], b.s, accuracy: 1e-9); XCTAssertEqual(a[1], b.dx, accuracy: 1e-9); XCTAssertEqual(a[2], b.dy, accuracy: 1e-9) }
        func floats(_ s: String) -> [Float] { Data(base64Encoded: s)!.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) } }
        for (k, i) in g.placements.enumerated() {
            for (mine, theirs) in [(Fingerprint.colour(I, Fingerprint.placements[i]), floats(g.colour[k])), (Fingerprint.local(I, Fingerprint.placements[i]), floats(g.local[k]))] {
                XCTAssertEqual(mine.count, theirs.count); XCTAssertGreaterThan(zip(mine, theirs).map(*).reduce(0, +), 0.9999); XCTAssertLessThan(zip(mine, theirs).map { abs($0 - $1) }.max()!, 0.002)
            }
        }
    }
    func testCollectorCases() throws {
        struct C: Codable { let texts: [String], group: [String], want: String? }
        for c in try JSONDecoder().decode([C].self, from: fixture("collector")) { XCTAssertEqual(CollectorLine.decide(c.texts, among: c.group), c.want, "\(c.texts)") }
    }
    func testTwinsAndContradictions() throws {
        let j = try XCTUnwrap(JSONSerialization.jsonObject(with: fixture("printing")) as? [String: [[Any]]])
        for c in j["twins"]! { XCTAssertEqual(CollectorLine.twins(c[0] as! [String]), c[1] as! Bool, "\(c)") }
        for c in j["contradicts"]! { XCTAssertEqual(CollectorLine.contradicts(c[0] as! [String], c[1] as! String), c[2] as! Bool, "\(c)") }
    }
    func testNumberIsReadOnlyWhenACardIsAboutToSettle() {
        var s = ScanSession(); XCTAssertFalse(s.wantsNumber); _ = s.feed(card("A")); XCTAssertTrue(s.wantsNumber); _ = s.feed(card("A")); XCTAssertFalse(s.wantsNumber)
    }
    func testHomographyAndRectify() throws {
        let q = Quad([[10, 20], [110, 30], [105, 170], [5, 160]]), H = try XCTUnwrap(Homography(from: .rect(0, 0, 50, 70), to: q))
        for (a, b) in zip(Quad.rect(0, 0, 50, 70).p, q.p) { let c = H.apply(a); XCTAssertEqual(c.x, b.x, accuracy: 1e-6); XCTAssertEqual(c.y, b.y, accuracy: 1e-6) }
        var px = [UInt8](repeating: 0, count: 200 * 200 * 4); for y in 0..<200 { for x in 0..<200 { px[(y * 200 + x) * 4 + 2] = UInt8(x); px[(y * 200 + x) * 4 + 1] = UInt8(y) } }
        let r = try XCTUnwrap(px.withUnsafeBufferPointer { Frame(base: $0.baseAddress!, width: 200, height: 200, rowBytes: 800).rectify(.rect(20, 40, 100, 100), 50, 50) })
        XCTAssertEqual(Int(r.px[0]), 20, accuracy: 2); XCTAssertEqual(Int(r.px[1]), 40, accuracy: 2); XCTAssertEqual(Int(r.px[(49 * 50 + 49) * 3]), 118, accuracy: 2)
        XCTAssertFalse(Quad([[0, 0], [0, 100], [70, 100], [70, 0]]).looksLikeCard); XCTAssertTrue(Quad.rect(0, 0, 63, 88).looksLikeCard)
    }
    func testIndexRefusesGarbage() { XCTAssertThrowsError(try CardIndex(Data("INKSxxxxxxxxxxxxxxxxxxxxxxxx".utf8))); XCTAssertThrowsError(try CardIndex(Data())) }

    // ---- when a card is logged
    func card(_ id: String, _ group: [String]? = nil, settled: Bool = true, x: Double = 0) -> Reading {
        var r = Reading(); r.printings = group ?? [id]; r.top = [id]; r.quad = .rect(x, 0, 63, 88); r.outcome = group == nil || settled ? .sure : .choose; r.id = r.outcome == .sure ? id : nil; return r
    }
    let empty = Reading()
    func run(_ f: [Reading]) -> [String] { var s = ScanSession(); return f.compactMap { if case .logged(let id, let c) = s.feed($0) { return c.isEmpty ? id : id + "?" }; return nil } }

    func testOneCardLeftInViewCountsOnce() { XCTAssertEqual(run(Array(repeating: card("A"), count: 60)), ["A"]) }
    func testTwoCopiesInARowCountTwice() { let a = Array(repeating: card("A"), count: 5); XCTAssertEqual(run(a + [empty, empty] + a), ["A", "A"]) }
    func testOneBadFrameIsNotLeaving() { let a = Array(repeating: card("A"), count: 5); XCTAssertEqual(run(a + [empty] + a), ["A"]) }
    func testUnsureFramesOfTheSameCardAreNotLeaving() { var u = Reading(); u.outcome = .unsure; u.top = ["A", "B"]; u.quad = .rect(0, 0, 63, 88); let a = Array(repeating: card("A"), count: 4); XCTAssertEqual(run(a + Array(repeating: u, count: 6) + a), ["A"]) }
    func testNextCardWithoutAGap() { XCTAssertEqual(run(Array(repeating: card("A"), count: 4) + Array(repeating: card("B"), count: 5)), ["A", "B"]) }
    func testPassingFramesLogNothing() { XCTAssertEqual(run([card("A"), card("B"), card("C"), empty, card("D")]), []) }
    func testMovingCardWaits() { XCTAssertEqual(run((0..<6).map { card("A", x: Double($0) * 20) }), []) }
    func testPrintingNeedsAgreement() {
        let g = ["A", "A2"]; XCTAssertEqual(run([card("A", g, settled: false), card("A2", g), card("A2", g)]), ["A2"])
        XCTAssertEqual(run([card("A", g), card("A2", g), card("A", g), card("A2", g), card("A", g), card("A", g)]), ["A?"])          // readings disagree: the person picks
        XCTAssertEqual(run(Array(repeating: card("A", g, settled: false), count: 8)), ["A?"])                                       // never read: kept, not lost
    }
}
