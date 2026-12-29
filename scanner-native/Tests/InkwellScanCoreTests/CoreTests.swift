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
    // a blurry invented picture lies at `t` in a frame; from corners 5-8% off, the fit must come back to it
    func testSecondLookFindsTheCorners() throws {
        struct G: Codable { let rgb: String }; let card = [UInt8](Data(base64Encoded: try JSONDecoder().decode(G.self, from: fixture("golden")).rgb)!), W = 480, H = 640
        let t = Quad([[92, 88], [385, 100], [392, 520], [84, 508]]), back = try XCTUnwrap(Homography(from: t, to: .rect(0, 0, 300, 420))); var px = [UInt8](repeating: 200, count: W * H * 4)
        for y in 0..<H { for x in 0..<W { let c = back.apply([Double(x) + 0.5, Double(y) + 0.5]), u = Int(c.x.rounded(.down)), v = Int(c.y.rounded(.down)); if (0..<300).contains(u), (0..<420).contains(v) { for k in 0..<3 { px[(y * W + x) * 4 + k] = card[(v * 300 + u) * 3 + 2 - k] } } } }
        px.withUnsafeBufferPointer { b in
            let f = Frame(base: b.baseAddress!, width: W, height: H, rowBytes: W * 4), I = Fingerprint.integral(f.rectify(SecondLook.wide(t)!, 300, 420)!), one = Fingerprint.Placement(s: 1, dx: 0, dy: 0), c = Fingerprint.colour(I, one), l = Fingerprint.local(I, one)
            func err(_ q: Quad) -> Double { zip(q.p, t.p).map { let d = $0 - $1; return (d * d).sum().squareRoot() }.reduce(0, +) / 4 / t.width }
            let s = Quad([[78, 74], [402, 88], [376, 536], [84, 508]]), r = SecondLook.fit(f, s, colour: c, local: l)
            XCTAssertGreaterThan(err(s), 0.05); XCTAssertLessThan(err(r.quad), 0.025); XCTAssertGreaterThan(r.score, SecondLook.likeness(f, s, c, l)); XCTAssertGreaterThan(r.score, 0.9)
        }
        let p = try XCTUnwrap(SecondLook.placed(t, Fingerprint.Placement(s: 1, dx: 0, dy: 0))); for (a, b) in zip(p.p, t.p) { XCTAssertEqual(a.x, b.x, accuracy: 1e-6); XCTAssertEqual(a.y, b.y, accuracy: 1e-6) }
    }
    func testSecondLookIsRationed() {
        var u = Reading(); u.outcome = .unsure; u.top = ["A"]; u.quad = .rect(0, 0, 63, 88); var s = ScanSession(); for _ in 0..<2 { _ = s.feed(u); XCTAssertFalse(s.wantsSecondLook) }; _ = s.feed(u); XCTAssertTrue(s.wantsSecondLook)
        var two = card("A"); two.looks = 2; _ = s.feed(two); XCTAssertTrue(s.wantsSecondLook); XCTAssertEqual(s.feed(two), .logged(id: "A", choose: [])); XCTAssertFalse(s.wantsSecondLook)
        s = ScanSession(); var n = 0; for _ in 0..<40 { if s.wantsSecondLook { n += 1; u.looks = 2 }; _ = s.feed(u) }; XCTAssertEqual(n, 8); _ = s.feed(empty); XCTAssertFalse(s.wantsSecondLook)      // a table that looks like a card
        s = ScanSession(); for _ in 0..<5 { _ = s.feed(card("A")) }; XCTAssertFalse(s.wantsSecondLook)
    }
    func testLimitsWithoutTheSecondOneStillLoad() throws { XCTAssertNil(try JSONDecoder().decode(Limits.self, from: Data(#"{"tau":0.08,"rho":0.02,"presence":-3.5}"#.utf8)).tau2) }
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
    func testNextCardShownAtOnceCostsTwoFrames() {
        var s = ScanSession(); for _ in 0..<4 { _ = s.feed(card("A")) }; XCTAssertEqual(s.feed(card("B")), .waiting); XCTAssertTrue(s.wantsNumber); XCTAssertEqual(s.feed(card("B")), .logged(id: "B", choose: []))
        s = ScanSession(); for _ in 0..<4 { _ = s.feed(card("A")) }; _ = s.feed(card("B")); XCTAssertEqual(s.feed(card("C")), .confirming("C"))      // one frame each: nobody is logged
        XCTAssertEqual(run(Array(repeating: card("A"), count: 4) + [card("B"), card("A"), card("B"), card("A")]), ["A"])
    }
    func testMemoryNeverMixesTwoCards() {
        let m = ScoreMemory(), a = Quad.rect(0, 0, 63, 88); m.add([1, 0], a); m.add([0, 1], a); XCTAssertEqual(m.count, 2); XCTAssertEqual(m.mean(), [0.5, 0.5])
        for _ in 0..<9 { m.add([1, 1], a) }; XCTAssertEqual(m.count, ScoreMemory.frames); m.add([0, 1], .rect(40, 0, 63, 88)); XCTAssertEqual(m.count, 1); XCTAssertEqual(m.mean(), [0, 1])
        var s = ScanSession(); XCTAssertTrue(s.wantsMemory); _ = s.feed(card("A")); _ = s.feed(card("A")); XCTAssertFalse(s.wantsMemory)
    }
    func testLanguageComesOnlyFromThisCardsLine() {
        func l(_ t: [String], _ ids: [String] = ["LOR11-11"]) -> String? { CollectorLine.language(t, among: ids) }
        XCTAssertEqual(l(["Kiersten Hale", "11/204 • EN • 11"]), "en"); XCTAssertEqual(l(["11/204 · FR · 11"]), "fr"); XCTAssertEqual(l(["11/204 - JP - 11"]), "ja"); XCTAssertEqual(l(["22/P2 • DE • 7"], ["LOR7-133", "DLPC1-22-P2"]), "de")
        XCTAssertNil(l(["12/204 • EN • 11"])); XCTAssertNil(l(["11/204 • EN • 11", "11/204 • IT • 11"])); XCTAssertNil(l(["11/204 11"])); XCTAssertNil(l([])); XCTAssertNil(l(["11/204 • ENG"]))
    }
    func testGuideOnTheScreenIsTheSamePlaceInTheFrame() {
        let q = ScreenGuide(rect: [98.25, 226, 196.5, 275], view: [393, 852]).quad(2160, 3840), k = 852.0 / 3840      // the picture is wider than the screen: its sides are cut
        XCTAssertEqual(q.center.x, 1080, accuracy: 0.01); XCTAssertEqual(q.p[0].y, 226 / k, accuracy: 0.01); XCTAssertEqual(q.width, 196.5 / k, accuracy: 0.01)
        let p = Framing.part(q, 1.3); XCTAssertEqual(p.center.x, q.center.x, accuracy: 0.01); XCTAssertEqual((p.p[2].x - p.p[0].x) / (p.p[2].y - p.p[0].y), 0.75, accuracy: 1e-9)
    }
    func testTwoArtsOfOneCardAreOnePrinting() throws {
        let a = Fingerprint.colourDims, b = Fingerprint.localDims; var d = Data("INKS".utf8); for v in [1, 3, a, b] { withUnsafeBytes(of: UInt32(v).littleEndian) { d.append(contentsOf: $0) } }
        d.append(Data(repeating: 1, count: 3 * (a + b))); d.append(Data(#"{"ids":["A","B","A"],"groups":[0,1,0]}"#.utf8))
        let m = try CardIndex(d).rank([0.5, 0.3, 0.7], [0, 0, 0]); XCTAssertEqual(m.id, "A"); XCTAssertEqual(m.printings.map(\.id), ["A"]); XCTAssertEqual(m.gap, 0.4, accuracy: 1e-6)
    }
    func testTurnedGuideKeepsTheCardUpright() {
        let q = ScreenGuide(rect: [10, 20, 88, 63], view: [200, 400], turns: 1).quad(200, 400)      // lying on its side, its top to the right
        let want: [SIMD2<Double>] = [[98, 20], [98, 83], [10, 83], [10, 20]]; XCTAssertEqual(q.p, want); XCTAssertEqual(q.width, 63); XCTAssertTrue(q.looksLikeCard)
        let p = Framing.part(q, 1.15), d = p.p[3] - p.p[0], w = p.p[1] - p.p[0]; XCTAssertEqual((d * d).sum().squareRoot(), 88 * 1.15, accuracy: 1e-6); XCTAssertEqual((w * w).sum().squareRoot(), 88 * 1.15 * 0.75, accuracy: 1e-6)
        XCTAssertLessThan(d.x, 0); XCTAssertEqual(d.y, 0, accuracy: 1e-9); XCTAssertEqual(ScreenGuide(rect: [10, 20, 63, 88], view: [200, 400]).quad(200, 400), .rect(10, 20, 63, 88))
    }
    func testPocketsOfAPage() {
        let q = PageReader.pocket(.rect(0, 0, 300, 420), 5, cols: 3, rows: 3)!      // second row, last column
        XCTAssertEqual(q.center.x, 250, accuracy: 1e-6); XCTAssertEqual(q.center.y, 210, accuracy: 1e-6); XCTAssertEqual(q.width, 94, accuracy: 1e-6)
    }
    func testGridFollowsTheCards() {
        typealias C = PageReader.Cell; let g = PageReader.Grid.straight(.rect(0, 0, 300, 420), 3, 3); XCTAssertEqual(g.at(C(c: 2, r: 1)), [250, 210]); XCTAssertEqual(g.outline(3, 3), .rect(0, 0, 300, 420))
        func card(_ x: Double, _ y: Double) -> Reading { var r = Reading(); r.quad = .rect(x - 40, y - 56, 80, 112); return r }
        let f = PageReader.Grid.fit([C(c: 0, r: 0): card(80, 100), C(c: 1, r: 0): card(190, 100), C(c: 2, r: 0): card(300, 100), C(c: 0, r: 2): card(80, 400), C(c: 2, r: 2): card(300, 400)], pull: g)
        XCTAssertEqual(f.at(C(c: 1, r: 1)).x, 190, accuracy: 3); XCTAssertEqual(f.at(C(c: 1, r: 1)).y, 250, accuracy: 3); let p = f.place([300, 400]); XCTAssertEqual(p.x, 2, accuracy: 0.05); XCTAssertEqual(p.y, 2, accuracy: 0.05)
        XCTAssertEqual(PageReader.shape([card(1, 2), card(50, 60), card(9, 9)])!, [[-40, -56], [40, -56], [40, 56], [-40, 56]] as [SIMD2<Double>])
    }
    func testBlurDoesNotLogTheSameCardTwice() {
        var blur = Reading(); blur.outcome = .unsure; blur.quad = .rect(0, 0, 63, 88); blur.top = ["Z"]
        let a = Array(repeating: card("A"), count: 3); XCTAssertEqual(run(a + [blur, blur, blur] + a), ["A"]); XCTAssertEqual(run(a + [Reading(), Reading()] + a), ["A", "A"])
        XCTAssertEqual(run(a + Array(repeating: blur, count: 4) + [card("B"), card("B")]), ["A", "B"])
    }
    func testLensAndZoomFollowTheHand() {
        XCTAssertTrue(Hold.needsNearLens(mainFocus: 240)); XCTAssertFalse(Hold.needsNearLens(mainFocus: 150)); XCTAssertFalse(Hold.needsNearLens(mainFocus: -1))
        XCTAssertEqual(Hold.zoom(at: 150, fov: 106), 2.10, accuracy: 0.02); XCTAssertEqual(Hold.distance(mainFocus: -1), 150); XCTAssertEqual(Hold.distance(mainFocus: 240), 276, accuracy: 0.01)
        XCTAssertEqual(Hold.zoom(at: 150, fov: 70), 1.11, accuracy: 0.02); XCTAssertEqual(Hold.zoom(at: 900, fov: 72), 2.5); XCTAssertEqual(Hold.zoom(at: 150, fov: 0), 1.5)
    }
    func testPassingFramesLogNothing() { XCTAssertEqual(run([card("A"), card("B"), card("C"), empty, card("D")]), []) }
    func testMovingCardWaits() { XCTAssertEqual(run((0..<6).map { card("A", x: Double($0) * 20) }), []) }
    func testPrintingNeedsAgreement() {
        let g = ["A", "A2"]; XCTAssertEqual(run([card("A", g, settled: false), card("A2", g), card("A2", g)]), ["A2"])
        XCTAssertEqual(run([card("A", g), card("A2", g), card("A", g), card("A2", g), card("A", g), card("A", g)]), ["A?"])          // readings disagree: the person picks
        XCTAssertEqual(run(Array(repeating: card("A", g, settled: false), count: 8)), ["A?"])                                       // never read: kept, not lost
    }
}
