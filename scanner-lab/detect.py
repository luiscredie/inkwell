"""Card corner detectors compared on the same photos. Each takes an RGB photo and returns (corners TL TR BR BL | None, score)."""
import cv2, numpy as np


def order(q):
    """TL TR BR BL for a card held roughly upright (up to about ±40°)."""
    q = np.float32(q).reshape(4, 2); c = q.mean(0); a = np.arctan2(q[:, 1] - c[1], q[:, 0] - c[0]); q = q[np.argsort(a)]
    return np.roll(q, -int(np.argmin(q.sum(1))), 0)


def quad_ok(q, area):
    e = [np.linalg.norm(q[i] - q[(i + 1) % 4]) for i in range(4)]
    if min(e) < 1: return False
    w, h = (e[0] + e[2]) / 2, (e[1] + e[3]) / 2; s = min(w, h) / max(w, h)
    return .55 < s < .88 and .6 < e[0] / e[2] < 1.67 and .6 < e[1] / e[3] < 1.67 and cv2.contourArea(np.float32(q)) > .08 * area


def classic(rgb):
    """Traditional vision only: edges at several thresholds, closed outlines, the best card-shaped quadrilateral."""
    s = 480 / rgb.shape[0]; a = cv2.resize(rgb, None, fx=s, fy=s, interpolation=cv2.INTER_AREA); h, w = a.shape[:2]
    lab = cv2.cvtColor(a, cv2.COLOR_RGB2LAB); lab = [cv2.GaussianBlur(cv2.normalize(c, None, 0, 255, cv2.NORM_MINMAX), (5, 5), 0) for c in cv2.split(lab)]
    best = (None, 0.)
    for ch in lab:
        for lo in (15, 40, 90):
            e = cv2.dilate(cv2.Canny(ch, lo, lo * 3), np.ones((3, 3), np.uint8))
            for c in cv2.findContours(e, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)[0]:
                if cv2.contourArea(c) < .08 * w * h: continue
                hull = cv2.convexHull(c); per = cv2.arcLength(hull, True)
                for eps in (.02, .04, .06):
                    p = cv2.approxPolyDP(hull, eps * per, True)
                    if len(p) == 4: break
                if len(p) != 4: continue
                q = order(p)
                if not quad_ok(q, w * h): continue
                fill = cv2.contourArea(hull) / cv2.contourArea(q); sc = (1 - abs(1 - fill)) * (cv2.contourArea(q) / (w * h)) ** .25
                if sc > best[1]: best = (q / s, sc)
    return best


class Cornelius:
    """CollectorVision's detector (AGPL-3.0): external reference, measured only."""
    def __init__(self, path, threads=1):
        import onnxruntime as ort
        o = ort.SessionOptions(); o.intra_op_num_threads = threads; self.s = ort.InferenceSession(path, o)
    def __call__(self, rgb):
        h, w = rgb.shape[:2]
        x = ((cv2.resize(rgb, (384, 384), interpolation=cv2.INTER_LINEAR) / np.float32(255) - np.float32([.485, .456, .406])) / np.float32([.229, .224, .225])).transpose(2, 0, 1)[None]
        c, _, sh = self.s.run(None, {"image": x}); sh = float(np.ravel(sh)[0])
        return (order(c.reshape(4, 2) * [w, h]) if sh >= .02 else None), sh


def corner_error(q, t):
    """Mean corner distance as a part of the card's width; None when not detected."""
    return None if q is None else float(np.linalg.norm(np.float32(q) - np.float32(t), axis=1).mean() / np.linalg.norm(np.float32(t[0]) - np.float32(t[1])))
