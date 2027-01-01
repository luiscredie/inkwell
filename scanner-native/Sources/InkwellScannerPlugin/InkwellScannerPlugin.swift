import Foundation
import AVFoundation
import UIKit
import Capacitor
import InkwellScanCore

/// JS: const S = Capacitor.registerPlugin("InkwellScanner")
///   S.available() -> { available, cards, version }       S.start() / S.stop() / S.pause({ paused }) / S.torch({ on })
///   S.place({ glass: [{ x, y, w, h, r }], guide: { x, y, w, h, turns }, idle })   system glass under the page's controls; the frame where
///                                                        the card goes (turns: quarter turns clockwise); idle: the frame is being moved
///   S.addListener("card", ({ id, choose, lang, ms }) => …)  a card to put on the list (choose: printings left to the person;
///                                                        lang: read on the card, or absent)
///   S.addListener("state", ({ state, id }) => …)         searching | confirming | unsure | glare | waiting, when it changes
/// The camera fills the screen UNDER the web page, which turns transparent while it is on: camera, then glass, then page.
/// Paused hides the picture (the page is showing its review there). The page vibrates, not this plugin.
///   S.start({ page: true })                              a binder page: nothing is read by itself, a real photo is taken with
///   S.shoot() -> { image, width, height, quad, k }       a JPEG of at most 2400 px for the page's review; quad: the guide's corners in it;
///                                                        k: how much larger the photo kept here is
///   S.readPage({ image | last: true, quad: [[x, y] × 4], cols, rows }) -> { pockets: [{ status, id, choose, lang, score, gap, top }], page: [[x, y] × 4], ms }
///                                                        a binder page: a JPEG in base64, or the last photo, and the page's corners in its pixels
/// No camera frame crosses the bridge; a page photo comes from the page itself and stays on the phone. Nothing is written to the collection here: the page's review still does that.
@objc(InkwellScannerPlugin)
public class InkwellScannerPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "InkwellScannerPlugin", jsName = "InkwellScanner"
    public let pluginMethods: [CAPPluginMethod] = ["available", "start", "stop", "pause", "place", "torch", "readPage", "shoot"].map { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }
    private static var shared: Recognizer?          // model and catalog: loaded once, kept while the app lives
    private static let reading = DispatchQueue(label: "br.com.inkwell.scan.page", qos: .userInitiated)
    private static let loading = DispatchQueue(label: "br.com.inkwell.scan.load")
    private var camera: ScanCamera?, preview: PreviewView?, state = "", guide: ScreenGuide?, cells = (3, 3), photo: Data?, early: (quad: Quad, page: PageReader.Result, ms: Double)?      // early: read by `reading` right after the photo, before the page asks
    private var look: (opaque: Bool, back: UIColor?, scroll: UIColor?)?

    /// Resources of this package: InkwellCorners.mlmodelc, card-index.bin, limits.json (made by scanner-lab/export_native.py).
    private static func recognizer() throws -> Recognizer {
        try loading.sync {
            if let r = shared { return r }
            func url(_ n: String, _ e: String) throws -> URL { if let u = Bundle.module.url(forResource: n, withExtension: e) { return u }; throw CocoaError(.fileNoSuchFile) }
            let lim = try JSONDecoder().decode(Limits.self, from: Data(contentsOf: url("limits", "json")))
            let r = Recognizer(index: try CardIndex(Data(contentsOf: url("card-index", "bin"), options: .mappedIfSafe)), finder: try ModelCornerFinder(compiled: url("InkwellCorners", "mlmodelc"), presence: lim.presence), limits: lim)
            shared = r; return r
        }
    }
    override public func load() { NotificationCenter.default.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main) { [weak self] _ in if self?.camera == nil { Self.loading.async { Self.shared = nil } } } }

    @objc func available(_ call: CAPPluginCall) {
        DispatchQueue.global(qos: .userInitiated).async {
            do { let r = try Self.recognizer(); call.resolve(["available": true, "cards": r.index.ids.count, "version": 1]) } catch { call.resolve(["available": false, "reason": "\(error)"]) }
        }
    }
    private static func page(_ d: Data, _ q: Quad, _ cols: Int, _ rows: Int) throws -> (PageReader.Result, Double)? {
        let R = try recognizer(), t = DispatchTime.now()
        guard let r = try Still.with(d, { try PageReader.read(R, $0, page: q, cols: cols, rows: rows) }) else { return nil }
        return (r, Double(DispatchTime.now().uptimeNanoseconds - t.uptimeNanoseconds) / 1e6)
    }
    @objc func shoot(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let g = self.guide else { call.reject("no frame", "busy"); return }
            let use: (Data?) -> Void = { [weak self] d in
                Self.reading.async {
                    autoreleasepool {
                        guard let self, let d, let im = Still.image(d, most: 2400), let full = Still.size(d), let j = UIImage(cgImage: im).jpegData(compressionQuality: 0.9) else { call.reject("no photo", "failed"); return }
                        let w = Double(im.width), h = Double(im.height), q: [[Double]] = g.quad(w, h).p.map { [$0.x, $0.y] }
                        let whole = g.quad(Double(full.0), Double(full.1)), (cols, rows) = self.cells; self.early = nil
                        DispatchQueue.main.async { self.photo = d; call.resolve(["image": "data:image/jpeg;base64," + j.base64EncodedString(), "width": im.width, "height": im.height, "quad": q, "k": Double(max(full.0, full.1)) / max(w, h)]) }
                        if let r = try? Self.page(d, whole, cols, rows) { self.early = (whole, r.0, r.1) }
                    }
                }
            }
            if let c = self.camera { c.shoot(use) } else { use(self.photo) }      // no camera: the simulator's still picture
        }
    }
    @objc func readPage(_ call: CAPPluginCall) {
        let last = call.getBool("last") ?? false, s = call.getString("image") ?? "", cols = call.getInt("cols") ?? 3, rows = call.getInt("rows") ?? 3
        let q: [SIMD2<Double>] = (call.getArray("quad") ?? []).compactMap { v in
            guard let a = v as? [Any], a.count == 2, let x = Self.num(a[0]), let y = Self.num(a[1]) else { return nil }
            return SIMD2<Double>(Double(x), Double(y))
        }
        guard q.count == 4, (1...6).contains(cols), (1...6).contains(rows), let d = last ? photo : Data(base64Encoded: s.components(separatedBy: ",").last ?? "") else { call.reject("bad page", "argument"); return }
        Self.reading.async {
            do {
                let page = Quad(q); var got: (PageReader.Result, Double)?
                if last, let e = self.early, self.cells == (cols, rows), zip(e.quad.p, page.p).allSatisfy({ abs($0.x - $1.x) < 3 && abs($0.y - $1.y) < 3 }) { got = (e.page, e.ms) } else { got = try Self.page(d, page, cols, rows) }
                guard let (found, ms) = got else { call.reject("no picture", "argument"); return }
                let pockets: [[String: Any]] = found.pockets.map { r in
                    var o: [String: Any] = ["status": r.outcome.rawValue, "choose": r.outcome == .choose ? r.printings : [], "score": Double(r.score), "gap": Double(r.gap), "top": r.top]
                    if let i = r.id ?? (r.outcome == .choose ? r.printings.first : nil) { o["id"] = i }; if let l = r.lang { o["lang"] = l }; return o
                }
                let corners: [[Double]] = found.page.p.map { [$0.x, $0.y] }; call.resolve(["pockets": pockets, "page": corners, "ms": ms])
            } catch { call.reject("page not read", "failed", error) }
        }
    }
    @objc func start(_ call: CAPPluginCall) {
        #if targetEnvironment(simulator)      // no camera there: a still picture, so the screen can be looked at in CI
        if let d = call.getString("demo").flatMap({ Data(base64Encoded: $0) }), let i = UIImage(data: d)?.cgImage {
            DispatchQueue.main.async {
                guard let v = self.show() else { call.reject("no view", "busy"); return }
                v.layer.contents = i; v.layer.contentsGravity = .resizeAspectFill; v.mark(true); self.photo = d; call.resolve()
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.notifyListeners("card", data: ["id": "LOR11-87", "choose": [String](), "lang": "en", "ms": 200]); self.notifyListeners("state", data: ["state": "glare"]) }
            }
            return
        }
        #endif
        DispatchQueue.global(qos: .userInitiated).async {
            do { let r = try Self.recognizer(); let page = call.getBool("page") ?? false; DispatchQueue.main.async { self.open(r, page, call) } } catch { call.reject("scanner resources missing", "unavailable", error) }
        }
    }
    private func turn() {      // the picture and the frames follow the way the screen is held
        guard let o = preview?.window?.windowScene?.interfaceOrientation ?? bridge?.webView?.window?.windowScene?.interfaceOrientation, let cam = camera else { return }
        let v: AVCaptureVideoOrientation = o == .landscapeLeft ? .landscapeLeft : o == .landscapeRight ? .landscapeRight : o == .portraitUpsideDown ? .portraitUpsideDown : .portrait
        if let c = preview?.video.connection { ScanCamera.turn(c, v) }; cam.setOrientation(v)
    }
    private func open(_ r: Recognizer, _ page: Bool, _ call: CAPPluginCall) {
        guard camera == nil, bridge?.webView?.superview != nil else { call.reject("already open or no view", "busy"); return }
        let cam = ScanCamera(recognizer: r, still: page); camera = cam
        cam.onEvent = { [weak self] e, r in self?.tell(e, r) }
        cam.start { [weak self] res in
            guard let self else { return }
            switch res {
            case .failure(let e): self.camera = nil; call.reject((e as? ScanCamera.Problem) == .denied ? "camera denied" : "no camera", (e as? ScanCamera.Problem) == .denied ? "denied" : "unavailable", e)
            case .success:
                guard self.camera === cam else { cam.stop(); call.reject("closed", "busy"); return }
                guard let v = self.show() else { self.camera = nil; cam.stop(); call.reject("no view", "busy"); return }
                v.video.session = cam.session; v.video.videoGravity = .resizeAspectFill; self.turn(); call.resolve(["lamp": ScanCamera.hasLamp])
            }
        }
    }
    private func show() -> PreviewView? {      // the picture right under the page, and the page transparent
        guard let web = bridge?.webView, let host = web.superview else { return nil }
        let v = PreviewView(frame: web.frame); v.autoresizingMask = [.flexibleWidth, .flexibleHeight]; v.backgroundColor = .black; v.clipsToBounds = true
        look = (web.isOpaque, web.backgroundColor, web.scrollView.backgroundColor)
        web.isOpaque = false; web.backgroundColor = .clear; web.scrollView.backgroundColor = .clear
        host.insertSubview(v, belowSubview: web); preview = v; return v
    }
    private func tell(_ e: ScanSession.Event, _ r: Reading) {
        guard camera != nil else { return }
        let done: Bool; switch e { case .logged, .waiting: done = true; default: done = false }
        preview?.mark(done)
        var s = "", id: String?
        switch e {
        case .logged(let i, let c): state = "waiting"
            var d: [String: Any] = ["id": i, "choose": c, "ms": r.ms.values.reduce(0, +)]; if let l = r.lang { d["lang"] = l }
            notifyListeners("card", data: d); return
        case .searching: s = r.outcome != .unsure ? "searching" : r.glare > 0.015 ? "glare" : "unsure"
        case .confirming(let i): s = "confirming"; id = i
        case .waiting: s = "waiting"
        }
        if s != state { state = s; notifyListeners("state", data: id.map { ["state": s, "id": $0] } ?? ["state": s]) }
    }
    private func close() {
        camera?.stop(); camera = nil; preview?.removeFromSuperview(); preview = nil; state = ""; guide = nil; photo = nil; Self.reading.async { self.early = nil }
        if let l = look, let web = bridge?.webView { web.isOpaque = l.opaque; web.backgroundColor = l.back; web.scrollView.backgroundColor = l.scroll }; look = nil
    }
    @objc func stop(_ call: CAPPluginCall) { DispatchQueue.main.async { self.close(); call.resolve() } }
    @objc func pause(_ call: CAPPluginCall) { let p = call.getBool("paused") ?? true; DispatchQueue.main.async { self.camera?.setPaused(p); self.preview?.isHidden = p; call.resolve() } }
    @objc func place(_ call: CAPPluginCall) {
        let g = (call.getArray("glass") ?? []).compactMap { v -> (CGRect, CGFloat)? in
            guard let o = v as? [String: Any], let x = Self.num(o["x"]), let y = Self.num(o["y"]), let w = Self.num(o["w"]), let h = Self.num(o["h"]), w > 0, h > 0 else { return nil }
            return (CGRect(x: x, y: y, width: w, height: h), min(Self.num(o["r"]) ?? 0, min(w, h) / 2))
        }
        let idle = call.getBool("idle") ?? false; var turns = 0
        var at: CGRect?; if let o = call.getObject("guide"), let x = Self.num(o["x"]), let y = Self.num(o["y"]), let w = Self.num(o["w"]), let h = Self.num(o["h"]), w > 20, h > 20 { at = CGRect(x: x, y: y, width: w, height: h); turns = Self.num(o["turns"]).map { Int($0) } ?? 0 }
        let o = call.getObject("guide"), cols = max(1, Self.num(o?["cols"]).map { Int($0) } ?? 1), rows = max(1, Self.num(o?["rows"]).map { Int($0) } ?? 1)
        DispatchQueue.main.async {
            self.preview?.glass(g); self.preview?.guide(at, cols, rows); self.turn(); if cols * rows > 1 { self.cells = (cols, rows) }
            if let v = self.preview?.bounds.size { self.guide = at.map { ScreenGuide(rect: [Double($0.minX), Double($0.minY), Double($0.width), Double($0.height)], view: [Double(v.width), Double(v.height)], turns: turns) }; self.camera?.setGuide(self.guide) }; self.camera?.setIdle(idle)
            call.resolve()
        }
    }
    private static func num(_ v: Any?) -> CGFloat? { (v as? NSNumber).map { CGFloat(truncating: $0) } }
    @objc func torch(_ call: CAPPluginCall) { camera?.setTorch(call.getBool("on") ?? false); call.resolve() }
}

/// The camera, the frame where the card goes (the rest a little darker), and the glass under the page's controls.
final class PreviewView: UIView {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
    var video: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    private let shade = CAShapeLayer(), line = CAShapeLayer(), grid = CAShapeLayer(); private var cells = (1, 1); private var panes: [UIVisualEffectView] = [], at: CGRect?, done = false
    override init(frame: CGRect) {
        super.init(frame: frame)
        shade.fillRule = .evenOdd; shade.fillColor = UIColor.black.withAlphaComponent(0.35).cgColor; layer.addSublayer(shade)
        line.fillColor = nil; line.lineWidth = 4; line.lineCap = .round; line.lineJoin = .round; line.strokeColor = UIColor.white.cgColor; line.zPosition = 1; layer.addSublayer(line)
        grid.fillColor = nil; grid.lineWidth = 1; grid.strokeColor = UIColor.white.withAlphaComponent(0.7).cgColor; layer.addSublayer(grid)
    }
    required init?(coder: NSCoder) { nil }

    func mark(_ on: Bool) { if on != done { done = on; line.strokeColor = (on ? UIColor.systemGreen : UIColor.white).cgColor } }
    func guide(_ r: CGRect?, _ cols: Int = 1, _ rows: Int = 1) {      // cols × rows: the pockets of a binder page
        CATransaction.begin(); CATransaction.setDisableActions(true); defer { CATransaction.commit() }
        at = r; cells = (cols, rows); guard let r else { shade.path = nil; line.path = nil; grid.path = nil; return }
        let lines = UIBezierPath()
        for i in 1..<max(cols, 1) where cols > 1 { let x = r.minX + r.width * CGFloat(i) / CGFloat(cols); lines.move(to: CGPoint(x: x, y: r.minY)); lines.addLine(to: CGPoint(x: x, y: r.maxY)) }
        for i in 1..<max(rows, 1) where rows > 1 { let y = r.minY + r.height * CGFloat(i) / CGFloat(rows); lines.move(to: CGPoint(x: r.minX, y: y)); lines.addLine(to: CGPoint(x: r.maxX, y: y)) }
        grid.path = lines.cgPath
        let e = min(r.width, r.height) / CGFloat(max(1, min(cols, rows))), c = e * 0.045, a = min(r.width, r.height) * 0.14, all = UIBezierPath(rect: bounds); all.append(UIBezierPath(roundedRect: r, cornerRadius: c)); shade.path = all.cgPath      // a card's own corner
        let p = UIBezierPath()
        for (x, y, dx, dy) in [(r.minX, r.minY, 1.0, 1.0), (r.maxX, r.minY, -1, 1), (r.maxX, r.maxY, -1, -1), (r.minX, r.maxY, 1, -1)] {
            p.move(to: CGPoint(x: x, y: y + a * dy)); p.addLine(to: CGPoint(x: x, y: y + c * dy)); p.addQuadCurve(to: CGPoint(x: x + c * dx, y: y), controlPoint: CGPoint(x: x, y: y)); p.addLine(to: CGPoint(x: x + a * dx, y: y))
        }
        line.path = p.cgPath
    }
    override func layoutSubviews() { super.layoutSubviews(); if let r = at { guide(r, cells.0, cells.1) } }
    func glass(_ g: [(CGRect, CGFloat)]) {
        while panes.count > g.count { panes.removeLast().removeFromSuperview() }
        while panes.count < g.count { let v = Self.pane(); v.layer.zPosition = 2; addSubview(v); panes.append(v) }
        for (v, (r, c)) in zip(panes, g) {
            v.frame = r
            if #available(iOS 26, *) { v.cornerConfiguration = .corners(radius: .fixed(Double(c))) } else { v.layer.cornerRadius = c; v.layer.cornerCurve = .continuous; v.clipsToBounds = true }
        }
    }
    private static func pane() -> UIVisualEffectView {
        let v: UIVisualEffectView
        if #available(iOS 26, *) { let e = UIGlassEffect(style: .regular); e.tintColor = UIColor.black.withAlphaComponent(0.5); v = UIVisualEffectView(effect: e) }      // Liquid Glass; darkened so white text reads on a white table
        else { v = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterialDark)) }
        v.overrideUserInterfaceStyle = .dark; v.isUserInteractionEnabled = false; return v
    }
}
