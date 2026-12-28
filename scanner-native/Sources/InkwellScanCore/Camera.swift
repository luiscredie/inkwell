#if os(iOS)
import AVFoundation
import UIKit

/// Camera -> newest frame -> Recognizer -> ScanSession, all off the main thread. Frames never leave this process: only
/// ids and corner positions come out. Late frames are dropped by AVFoundation, never queued.
public final class ScanCamera: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    public enum Problem: Error { case denied, noCamera }
    public let session = AVCaptureSession()
    public var onEvent: ((ScanSession.Event, Reading) -> Void)?     // on the main thread
    private let queue = DispatchQueue(label: "br.com.inkwell.scan", qos: .userInitiated), recognizer: Recognizer
    private var logic = ScanSession(), memory = ScoreMemory(), dimmed = false, device: AVCaptureDevice?, paused = false, lastSharp: Float = 0, skip = 0, beat = 0, framing = 0
    public init(recognizer: Recognizer) { self.recognizer = recognizer }

    public func start(_ done: @escaping (Result<Void, Error>) -> Void) {
        AVCaptureDevice.requestAccess(for: .video) { ok in
            guard ok else { DispatchQueue.main.async { done(.failure(Problem.denied)) }; return }
            self.queue.async { let r = Result { try self.configure(); self.session.startRunning() }; DispatchQueue.main.async { done(r) } }
        }
    }
    public func stop() { queue.async { self.session.stopRunning(); self.logic = ScanSession(); self.memory.clear(); self.dim(false) } }
    public func setPaused(_ p: Bool) { queue.async { self.paused = p } }
    /// The person may hold the phone lying down: frames must come out with the card upright.
    public func setOrientation(_ v: AVCaptureVideoOrientation) { queue.async { if let c = self.session.outputs.first?.connection(with: .video) { Self.turn(c, v) } } }
    public static func turn(_ c: AVCaptureConnection, _ v: AVCaptureVideoOrientation) {
        if #available(iOS 17, *) { let a: CGFloat = v == .landscapeRight ? 0 : v == .landscapeLeft ? 180 : v == .portraitUpsideDown ? 270 : 90; if c.isVideoRotationAngleSupported(a), c.videoRotationAngle != a { c.videoRotationAngle = a } }
        else if c.isVideoOrientationSupported, c.videoOrientation != v { c.videoOrientation = v }
    }
    /// A lamp on the sleeve: a darker picture keeps the drawing under the reflection. Only while a burnt card stays unsure.
    private func dim(_ on: Bool) {
        guard dimmed != on, let d = device, (try? d.lockForConfiguration()) != nil else { return }
        dimmed = on; d.setExposureTargetBias(on ? max(d.minExposureTargetBias, -1) : 0, completionHandler: nil); d.unlockForConfiguration()
    }
    public func setTorch(_ on: Bool) { queue.async { guard let d = self.device, d.hasTorch, (try? d.lockForConfiguration()) != nil else { return }; d.torchMode = on ? .on : .off; d.unlockForConfiguration() } }

    private func configure() throws {
        guard session.inputs.isEmpty else { return }
        // the virtual camera switches to the ultra-wide by itself when the card is too close for the main lens to focus
        let kinds: [AVCaptureDevice.DeviceType] = [.builtInTripleCamera, .builtInDualWideCamera, .builtInWideAngleCamera]
        guard let d = AVCaptureDevice.DiscoverySession(deviceTypes: kinds, mediaType: .video, position: .back).devices.first else { throw Problem.noCamera }
        session.beginConfiguration(); defer { session.commitConfiguration() }
        session.sessionPreset = session.canSetSessionPreset(.hd4K3840x2160) ? .hd4K3840x2160 : .hd1920x1080     // the collector line needs the pixels
        let i = try AVCaptureDeviceInput(device: d); guard session.canAddInput(i) else { throw Problem.noCamera }; session.addInput(i)
        let o = AVCaptureVideoDataOutput(); o.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]; o.alwaysDiscardsLateVideoFrames = true; o.setSampleBufferDelegate(self, queue: queue)
        guard session.canAddOutput(o) else { throw Problem.noCamera }; session.addOutput(o)
        if let c = o.connection(with: .video) { Self.turn(c, .portrait) }
        try d.lockForConfiguration(); defer { d.unlockForConfiguration() }
        d.videoZoomFactor = min(max(d.minAvailableVideoZoomFactor, Self.zoom(d)), d.maxAvailableVideoZoomFactor)
        if d.isFocusModeSupported(.continuousAutoFocus) { d.focusMode = .continuousAutoFocus }
        if d.isAutoFocusRangeRestrictionSupported { d.autoFocusRangeRestriction = .near }
        if d.isExposureModeSupported(.continuousAutoExposure) { d.exposureMode = .continuousAutoExposure }
        device = d
    }

    /// Zoom 1 of a virtual camera is its ULTRA-WIDE lens (small, dark, soft), not the main one: that is where build 26.2 and
    /// earlier read from. This starts on the main lens, plus the zoom that makes a card fill the frame at the shortest distance
    /// that lens focuses. Closer than that, iOS still changes to the ultra-wide by itself (macro).
    static func zoom(_ d: AVCaptureDevice) -> CGFloat {
        let main = d.virtualDeviceSwitchOverVideoZoomFactors.first.map { CGFloat(truncating: $0) } ?? 1
        let wide = d.constituentDevices.first { $0.deviceType == .builtInWideAngleCamera } ?? d
        return main * CGFloat(startZoom(focus: Double(wide.minimumFocusDistance), fov: Double(wide.activeFormat.videoFieldOfView)))
    }

    public func captureOutput(_ output: AVCaptureOutput, didOutput b: CMSampleBuffer, from c: AVCaptureConnection) {
        guard !paused, let pb = CMSampleBufferGetImageBuffer(b) else { return }
        beat += 1; if ProcessInfo.processInfo.thermalState.rawValue >= ProcessInfo.ThermalState.serious.rawValue, beat % 3 != 0 { return }   // hot phone: a third of the frames
        if device?.isAdjustingFocus == true, skip < 6 { skip += 1; return }; skip = 0
        autoreleasepool {
            let number = logic.wantsNumber, again = logic.wantsSecondLook; if !logic.wantsMemory { memory.clear() }; let past = logic.wantsMemory ? memory : nil
            guard let r = (try? Frame.with(pb) { try recognizer.read($0, ocr: number, second: again, memory: past, framing: framing) }) ?? nil else { return }
            if r.outcome == .none || r.outcome == .unsure { framing = (framing + 1) % Framing.count }      // stays on the part that works
            let e = logic.feed(r); if case .logged = e { memory.clear() }
            if !dimmed, logic.isStruggling, r.glare > 0.015 { dim(true) } else if dimmed, !logic.isStruggling { dim(false) }
            DispatchQueue.main.async { self.onEvent?(e, r) }
        }
    }
}
#endif
