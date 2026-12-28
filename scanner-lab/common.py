"""Shared pieces of the scanner lab: catalog, art groups, geometry, the current fingerprint and the splits."""
from __future__ import annotations
import hashlib, json, re, sys
from pathlib import Path
import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
IMAGES = ROOT / "site" / "lorcana-card-images" / "images"
DATA = ROOT / "site" / "data"
W, H = 250, 350            # card size every engine's rectified input is measured in (as src/site/scanengine.js)
CARD = np.float32([[0, 0], [1, 0], [1, 1], [0, 1]])


def catalog():
    return {c["card_id"]: c for c in json.loads((DATA / "cards.json").read_text(encoding="utf-8-sig"))["cards"]}


def image_files():
    out = {}
    for f in sorted(IMAGES.iterdir()):
        m = re.search(r"__([A-Z0-9]+-[0-9A-Za-z-]+)\.(jpg|jpeg|png|webp|avif)$", f.name)
        if m:
            out[m[1]] = f
    return out


def load_rgb(path):
    from PIL import Image
    if str(path).endswith("avif"):
        import pillow_avif  # noqa: F401
    im = Image.open(path)
    if im.mode in ("P", "RGBA", "LA"):
        im = im.convert("RGBA"); bg = Image.new("RGBA", im.size, (0, 0, 0, 255)); im = Image.alpha_composite(bg, im)
    return np.asarray(im.convert("RGB"))


def index():
    meta = json.loads((DATA / "scan-index.json").read_text())
    D = np.fromfile(DATA / "scan-index.bin", np.int8).reshape(len(meta["ids"]), meta["dims"]).astype(np.float32)
    return meta["ids"], D / np.linalg.norm(D, axis=1, keepdims=True)


def art_groups(thr=0.85):
    """Printings whose art is (nearly) the same: connected components of the current fingerprint. id -> group key."""
    ids, F = index()
    S = F @ F.T >= thr
    lab = -np.ones(len(ids), int); n = 0
    for i in range(len(ids)):
        if lab[i] >= 0:
            continue
        st = [i]; lab[i] = n
        while st:
            for j in np.where(S[st.pop()] & (lab < 0))[0]:
                lab[j] = n; st.append(j)
        n += 1
    return {i: int(g) for i, g in zip(ids, lab)}


def split_of(group_ids):
    """calib (30%) or test (70%), by the whole art group, so an illustration is never on both sides."""
    h = int(hashlib.sha256(min(group_ids).encode()).hexdigest(), 16) % 100
    return "calib" if h < 30 else "test"


def srgb_to_lab(rgb):
    c = rgb / 255.0
    c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    x = (c[..., 0] * 0.4124 + c[..., 1] * 0.3576 + c[..., 2] * 0.1805) / 0.95047
    y = c[..., 0] * 0.2126 + c[..., 1] * 0.7152 + c[..., 2] * 0.0722
    z = (c[..., 0] * 0.0193 + c[..., 1] * 0.1192 + c[..., 2] * 0.9505) / 1.08883
    f = lambda t: np.where(t > 0.008856, np.cbrt(t), 7.787 * t + 16 / 116)  # noqa: E731
    return np.stack([116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))], -1)


def rectify(img, quad, w, h, margin=0.0):
    """The card given by its 4 corners (TL TR BR BL, pixels) as an upright w × h picture."""
    m = margin
    dst = np.float32([[m, m], [1 - m, m], [1 - m, 1 - m], [m, 1 - m]]) if m else CARD
    M = cv2.getPerspectiveTransform(np.float32(quad), np.float32(dst * [w, h]))
    side = max(np.linalg.norm(quad[0] - quad[1]), np.linalg.norm(quad[3] - quad[2]))
    k = side / (w * (1 - 2 * m))
    if k > 1.6:            # shrink first: warpPerspective does not filter
        s = 1 / k * 1.25
        img = cv2.resize(img, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
        M = M @ np.diag([1 / s, 1 / s, 1.0])
    return cv2.warpPerspective(img, M, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
