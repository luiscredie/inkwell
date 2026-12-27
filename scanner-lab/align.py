"""True corners of a real photo, without marking by hand: SIFT matches between the photo and the card's own reference picture."""
import cv2, numpy as np
from detect import quad_ok
from common import image_files, load_rgb
_f = {}


def corners(rgb, cid):
    """(4 corners, inliers) or (None, inliers)."""
    if not _f: _f.update(image_files())
    s = cv2.SIFT_create(6000); g = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY); r = load_rgb(_f[cid]); r = cv2.cvtColor(cv2.resize(r, (900, 1256), interpolation=cv2.INTER_AREA), cv2.COLOR_RGB2GRAY)
    cl = cv2.createCLAHE(3, (12, 16)); (a, da), (b, db) = s.detectAndCompute(cl.apply(r), None), s.detectAndCompute(cl.apply(g), None)
    m = [x for x, y in cv2.BFMatcher().knnMatch(da, db, k=2) if x.distance < .75 * y.distance]
    if len(m) < 12: return None, len(m)
    H, k = cv2.findHomography(np.float32([a[x.queryIdx].pt for x in m]), np.float32([b[x.trainIdx].pt for x in m]), cv2.RANSAC, 4); n = int(k.sum()) if k is not None else 0
    if n < 25: return None, n
    q = cv2.perspectiveTransform(np.float32([[[0, 0], [900, 0], [900, 1256], [0, 1256]]]), H)[0]; return (q if quad_ok(q, rgb.shape[0] * rgb.shape[1]) else None), n
