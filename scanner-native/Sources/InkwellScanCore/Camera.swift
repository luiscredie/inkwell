#if os(iOS)
import AVFoundation
import UIKit

/// Camera -> newest frame -> Recognizer -> ScanSession, all off the main thread. Frames never leave this process: only
/// ids and corner positions come out. Late frames are dropped by AVFoundation, never queued.
public final class ScanCamera: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, AVCapturePhotoCaptureDelegate {
    public enum Problem: Error { case denied, noCamera }
    public let session = AVCaptureSession()
    public var onEvent: ((ScanSession.Event, Reading) -> Void)?     // on the main thread
    private let queue = DispatchQueue(label: "br.com.inkwell.scan", qos: .userInitiated), recognizer: Recognizer
    private var logic = ScanSession(), memory = ScoreMemory(), dimmed = false, device: AVCaptureDevice?, paused = false, lastSharp: Float = 0, skip = 0, beat = 0, framing = 0, guide: ScreenGuide?, idle = false
    private let still: Bool, photo = AVCapturePhotoOutput(); private var taken: ((Data?) -> Void)?
    /// `still`: a binder page. Nothing is read from the video; `shoot` takes a real photo.
    public init(recognizer: Recognizer, still: Bool = false) { self.recognizer = recognizer; self.still = still }

    public func start(_ done: @escaping (Result<Void, Error>) -> Void) {
        AVCaptureDevice.requestAccess(for: .video) { ok in
            guard ok else { DispatchQueue.main.async { done(.failure(Problem.denied)) }; return }
            self.queue.async { let r = Result { try self.still ? self.configureStill() : self.configure(); self.session.startRunning() }; DispatchQueue.main.async { done(r) } }
        }
    }
    public func stop() { queue.async { self.session.stopRunning(); self.logic = ScanSession(); self.memory.clear(); self.dim(false) } }
    /// Where the page wants the card. Without it the whole frame is searched.
    public func setGuide(_ g: ScreenGuide?) { queue.async { self.guide = g } }
    /// While the person moves the frame nothing is read; afterwards the card under it counts as a new one.
    public func setIdle(_ on: Bool) { queue.async { guard on != self.idle else { return }; self.idle = on; self.logic = ScanSession(); self.memory.clear(); self.dim(false) } }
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
    /// Many iPads have no lamp: the page then shows no light button.
    public static var hasLamp: Bool { AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)?.hasTorch ?? false }
    /// iPad: the app may share the screen with another one; without this iOS stops the picture there.
    private func shareScreen() { if #available(iOS 16, *), session.isMultitaskingCameraAccessSupported { session.isMultitaskingCameraAccessEnabled = true } }
    public func setTorch(_ on: Bool) { queue.async { guard let d = self.device, d.hasTorch, (try? d.lockForConfiguration()) != nil else { return }; d.torchMode = on ? .on : .off; d.unlockForConfiguration() } }

    /// The main lens, whole field, the sensor's photo format. A page filling the screen is about 33 cm away, where that lens focuses.
    private func configureStill() throws {
        guard session.inputs.isEmpty else { return }
        guard let d = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) else { throw Problem.noCamera }
        session.beginConfiguration(); session.sessionPreset = .photo
        do {
            let i = try AVCaptureDeviceInput(device: d); guard session.canAddInput(i), session.canAddOutput(photo) else { throw Problem.noCamera }
            session.addInput(i); session.addOutput(photo)
        } catch { session.commitConfiguration(); throw error }
        shareScreen(); session.commitConfiguration()
        if #available(iOS 16, *) {      // up to 24 MP: 48 would take four times the memory for no more legible number
            let sizes = d.activeFormat.supportedMaxPhotoDimensions.filter { Int($0.width) * Int($0.height) <= 25_000_000 }
            if let best = sizes.max(by: { Int($0.width) * Int($0.height) < Int($1.width) * Int($1.height) }) { photo.maxPhotoDimensions = best }
        }
        if let c = photo.connection(with: .video) { Self.turn(c, .portrait) }
        try d.lockForConfiguration(); defer { d.unlockForConfiguration() }
        if d.isFocusModeSupported(.continuousAutoFocus) { d.focusMode = .continuousAutoFocus }
        if d.isExposureModeSupported(.continuousAutoExposure) { d.exposureMode = .continuousAutoExposure }
        device = d
    }
    /// The photo as a JPEG, turned by its EXIF orientation. nil: not a photo camera, one is already being taken, or it failed.
    public func shoot(_ done: @escaping (Data?) -> Void) {
        queue.async {
            guard self.still, self.taken == nil, self.session.isRunning, self.photo.connection(with: .video) != nil else { done(nil); return }
            self.taken = done
            let s = AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg]); s.flashMode = .off; s.photoQualityPrioritization = .balanced
            if #available(iOS 16, *) { s.maxPhotoDimensions = self.photo.maxPhotoDimensions }
            self.photo.capturePhoto(with: s, delegate: self)
        }
    }
    public func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto p: AVCapturePhoto, error: Error?) {
        let d = error == nil ? p.fileDataRepresentation() : nil
        queue.async { let t = self.taken; self.taken = nil; t?(d) }
    }
    public func photoOutput(_ output: AVCapturePhotoOutput, didFinishCaptureFor s: AVCaptureResolvedPhotoSettings, error: Error?) {
        queue.async { let t = self.taken; self.taken = nil; t?(nil) }      // nothing left to call when the photo came
    }

    private func configure() throws {
        guard session.inputs.isEmpty else { return }
        // one lens, never a virtual camera: that one jumps between lenses while a card is held (Luis's recording, 28/12/2026)
        guard let main = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) else { throw Problem.noCamera }
        let near = AVCaptureDevice.default(.builtInUltraWideCamera, for: .video, position: .back).flatMap { $0.isFocusModeSupported(.continuousAutoFocus) ? $0 : nil }
        let d = Hold.needsNearLens(mainFocus: Double(main.minimumFocusDistance)) ? near ?? main : main
        session.beginConfiguration(); defer { session.commitConfiguration() }
        session.sessionPreset = session.canSetSessionPreset(.hd4K3840x2160) ? .hd4K3840x2160 : .hd1920x1080     // the collector line needs the pixels
        let i = try AVCaptureDeviceInput(device: d); guard session.canAddInput(i) else { throw Problem.noCamera }; session.addInput(i)
        let o = AVCaptureVideoDataOutput(); o.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]; o.alwaysDiscardsLateVideoFrames = true; o.setSampleBufferDelegate(self, queue: queue)
        guard session.canAddOutput(o) else { throw Problem.noCamera }; session.addOutput(o); shareScreen()
        if let c = o.connection(with: .video) { Self.turn(c, .portrait) }
        try d.lockForConfiguration(); defer { d.unlockForConfiguration() }
        var z = Hold.zoom(at: d == main ? Hold.distance(mainFocus: Double(d.minimumFocusDistance)) : Hold.usual, fov: Double(d.activeFormat.geometricDistortionCorrectedVideoFieldOfView))
        // a 48 MP sensor has real pixels for a 4K picture at 2x, in some of its formats
        if abs(z - 2) < 0.45, #available(iOS 16, *), let f = Self.sharpAtTwo(d) { if f != d.activeFormat { d.activeFormat = f; d.activeVideoMinFrameDuration = CMTime(value: 1, timescale: 30) }; z = 2 }
        d.videoZoomFactor = min(max(d.minAvailableVideoZoomFactor, CGFloat(z)), d.maxAvailableVideoZoomFactor)
        if d.isFocusModeSupported(.continuousAutoFocus) { d.focusMode = .continuousAutoFocus }
        if d.isAutoFocusRangeRestrictionSupported { d.autoFocusRangeRestriction = .near }
        if d.isExposureModeSupported(.continuousAutoExposure) { d.exposureMode = .continuousAutoExposure }
        device = d
    }

    @available(iOS 16, *) static func sharpAtTwo(_ d: AVCaptureDevice) -> AVCaptureDevice.Format? {
        func ok(_ f: AVCaptureDevice.Format) -> Bool {
            let s = CMVideoFormatDescriptionGetDimensions(f.formatDescription), t = CMFormatDescriptionGetMediaSubType(f.formatDescription)
            return s.width == 3840 && s.height == 2160 && (t == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange || t == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange) && f.secondaryNativeResolutionZoomFactors.contains { abs($0 - 2) < 0.01 } && f.videoSupportedFrameRateRanges.contains { $0.minFrameRate <= 30 && $0.maxFrameRate >= 30 }
        }
        return ok(d.activeFormat) ? d.activeFormat : d.formats.first(where: ok)
    }

    public func captureOutput(_ output: AVCaptureOutput, didOutput b: CMSampleBuffer, from c: AVCaptureConnection) {
        guard !paused, !idle, let pb = CMSampleBufferGetImageBuffer(b) else { return }
        beat += 1; if ProcessInfo.processInfo.thermalState.rawValue >= ProcessInfo.ThermalState.serious.rawValue, beat % 3 != 0 { return }   // hot phone: a third of the frames
        if device?.isAdjustingFocus == true, skip < 6 { skip += 1; return }; skip = 0
        autoreleasepool {
            let number = logic.wantsNumber, again = logic.wantsSecondLook; if !logic.wantsMemory { memory.clear() }; let past = logic.wantsMemory ? memory : nil
            guard let r = (try? Frame.with(pb) { f in try recognizer.read(f, ocr: number, second: again, memory: past, guide: guide?.quad(Double(f.width), Double(f.height)), framing: framing) }) ?? nil else { return }
            if r.outcome == .none || r.outcome == .unsure { framing = (framing + 1) % Framing.count }      // stays on the way that works
            let e = logic.feed(r); if case .logged = e { memory.clear() }
            if !dimmed, logic.isStruggling, r.glare > 0.015 { dim(true) } else if dimmed, !logic.isStruggling { dim(false) }
            DispatchQueue.main.async { self.onEvent?(e, r) }
        }
    }
}
#endif
