import Foundation
import CoreGraphics
import ImageIO

/// A binder page in one still picture: the corners of the whole page say where each pocket is, and each pocket is read like a card
/// inside the guide, one way after another until one is sure. What stays unsure comes back as such: the person decides.
/// Measured in Python (28/12/2026), pockets settled without the person, page reader of the site -> this one: 24 drawn pages, 172 -> 206 of
/// 208; 16 pages put together from Luis's real card photos, 121 -> 138 of 142; no wrong card in either.
public enum PageReader {
    static let cardInPocket = 0.94      // a card fills this much of its pocket
    static func pocket(_ page: Quad, _ i: Int, cols: Int, rows: Int) -> Quad? {
        guard let H = Homography(from: .rect(0, 0, Double(cols), Double(rows)), to: page) else { return nil }
        let x = Double(i % cols), y = Double(i / cols), k = cardInPocket, m = (1 - k) / 2
        let r = Quad.rect(x + m, y + m, k, k); return Quad(r.p.map { H.apply($0) })
    }
    public static func read(_ R: Recognizer, _ f: Frame, page: Quad, cols: Int = 3, rows: Int = 3) throws -> [Reading] {
        try (0..<(cols * rows)).map { i in
            guard let g = pocket(page, i, cols: cols, rows: rows) else { return Reading() }
            var best = Reading()
            for way in 0...Framing.count {      // the last one: the slow second look, from the pocket itself
                let r = try R.read(f, second: way == Framing.count, guide: g, framing: way % Framing.count)
                if r.outcome == .sure || r.outcome == .choose { return r }
                if r.gap > best.gap || best.top.isEmpty { best = r }
            }
            best.outcome = .unsure; best.id = nil; return best
        }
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
