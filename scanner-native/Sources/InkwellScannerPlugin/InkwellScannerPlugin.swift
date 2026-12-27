import Foundation
import AVFoundation
import UIKit
import Capacitor
import InkwellScanCore

/// JS: const S = Capacitor.registerPlugin("InkwellScanner")
///   S.available() -> { available, cards, version }       S.start(band) / S.stop() / S.pause({ paused }) / S.torch({ on })
///   band = { left, top, width, height } in page points; S.place(band) moves the picture (panel grew, phone turned)
///   S.addListener("card", ({ id, choose, ms }) => …)     a card to put on the list (choose: printings left to the person)
///   S.addListener("state", ({ state, id }) => …)         searching | confirming | waiting, only when it changes
/// Paused hides the picture too (the page is showing its review there). The page vibrates, not this plugin.
/// No picture ever crosses the bridge. Nothing is written to the collection here: the page's review still does that.
@objc(InkwellScannerPlugin)
public class InkwellScannerPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "InkwellScannerPlugin", jsName = "InkwellScanner"
    public let pluginMethods: [CAPPluginMethod] = ["available", "start", "stop", "pause", "place", "torch"].map { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }
    private static var shared: Recognizer?          // model and catalog: loaded once, kept while the app lives
    private static let loading = DispatchQueue(label: "br.com.inkwell.scan.load")
    private var camera: ScanCamera?, preview: PreviewView?, state = ""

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
    @objc func start(_ call: CAPPluginCall) {
        let band = Self.band(call)
        DispatchQueue.global(qos: .userInitiated).async {
            do { let r = try Self.recognizer(); DispatchQueue.main.async { self.open(r, band, call) } } catch { call.reject("scanner resources missing", "unavailable", error) }
        }
    }
    private static func band(_ c: CAPPluginCall) -> CGRect? {
        guard let t = c.getDouble("top"), let h = c.getDouble("height"), let w = c.getDouble("width"), w > 0, h > 0 else { return nil }
        return CGRect(x: c.getDouble("left") ?? 0, y: t, width: w, height: h)
    }
    private func turn() {      // the picture and the frames follow the way the screen is held
        guard let o = preview?.window?.windowScene?.interfaceOrientation ?? bridge?.webView?.window?.windowScene?.interfaceOrientation, let cam = camera else { return }
        let v: AVCaptureVideoOrientation = o == .landscapeLeft ? .landscapeLeft : o == .landscapeRight ? .landscapeRight : o == .portraitUpsideDown ? .portraitUpsideDown : .portrait
        if let c = preview?.video.connection { ScanCamera.turn(c, v) }; cam.setOrientation(v)
    }
    private func open(_ r: Recognizer, _ band: CGRect?, _ call: CAPPluginCall) {
        guard camera == nil, let web = bridge?.webView, let host = web.superview else { call.reject("already open or no view", "busy"); return }
        let cam = ScanCamera(recognizer: r); camera = cam
        cam.onEvent = { [weak self] e, r in self?.tell(e, r) }
        cam.start { [weak self] res in
            guard let self else { return }
            switch res {
            case .failure(let e): self.camera = nil; call.reject((e as? ScanCamera.Problem) == .denied ? "camera denied" : "no camera", (e as? ScanCamera.Problem) == .denied ? "denied" : "unavailable", e)
            case .success:      // the preview goes over the page, in the band the page reserved for it
                let v = PreviewView(frame: band ?? CGRect(x: 0, y: 0, width: host.bounds.width, height: host.bounds.height * 0.6)); v.isUserInteractionEnabled = false; v.layer.masksToBounds = true
                v.video.session = cam.session; v.video.videoGravity = .resizeAspectFill; web.addSubview(v); self.preview = v; self.turn(); call.resolve()
            }
        }
    }
    private func tell(_ e: ScanSession.Event, _ r: Reading) {
        guard camera != nil else { return }
        var s = "", id: String?
        switch e {
        case .logged(let i, let c): state = "waiting"
            notifyListeners("card", data: ["id": i, "choose": c, "ms": r.ms.values.reduce(0, +)]); return
        case .searching: s = r.outcome == .unsure ? "unsure" : "searching"
        case .confirming(let i): s = "confirming"; id = i
        case .waiting: s = "waiting"
        }
        if s != state { state = s; notifyListeners("state", data: id.map { ["state": s, "id": $0] } ?? ["state": s]) }
    }
    @objc func stop(_ call: CAPPluginCall) { DispatchQueue.main.async { self.camera?.stop(); self.camera = nil; self.preview?.removeFromSuperview(); self.preview = nil; self.state = ""; call.resolve() } }
    @objc func pause(_ call: CAPPluginCall) { let p = call.getBool("paused") ?? true; DispatchQueue.main.async { self.camera?.setPaused(p); self.preview?.isHidden = p; call.resolve() } }
    @objc func place(_ call: CAPPluginCall) { let b = Self.band(call); DispatchQueue.main.async { if let b { self.preview?.frame = b }; self.turn(); call.resolve() } }
    @objc func torch(_ call: CAPPluginCall) { camera?.setTorch(call.getBool("on") ?? false); call.resolve() }
}
final class PreviewView: UIView { override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }; var video: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer } }
