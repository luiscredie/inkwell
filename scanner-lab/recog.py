"""Recognisers. All answer the same question from a straightened card (a 300 × 420 crop: the 250 × 350 card plus a 10%
margin, exactly what src/site/scanengine.js looks at): a score for every card in the index."""
import cv2, numpy as np
from common import H, W, index, srgb_to_lab

M = 0.10; CW, CH = 300, 420


def cells(crop, box, gx, gy, placements):
    """Mean colour of a gx × gy grid over `box` (x y w h, in 250 × 350 card units) for every placement (scale, dx, dy)."""
    I = cv2.integral(crop, sdepth=cv2.CV_64F); out = np.empty((len(placements), gy, gx, 3))
    for n, (s, dx, dy) in enumerate(placements):
        ox, oy = CW / 2 - W / 2 * s + dx * W, CH / 2 - H / 2 * s + dy * H
        x = np.clip(np.round(ox + s * (box[0] + np.arange(gx + 1) * box[2] / gx)).astype(int), 0, CW); y = np.clip(np.round(oy + s * (box[1] + np.arange(gy + 1) * box[3] / gy)).astype(int), 0, CH)
        x[1:] = np.maximum(x[1:], x[:-1] + 1).clip(max=CW); y[1:] = np.maximum(y[1:], y[:-1] + 1).clip(max=CH)
        G = I[np.ix_(y, x)]; a = (np.diff(x)[None, :] * np.diff(y)[:, None]).clip(1)[..., None]; out[n] = (G[1:, 1:] - G[:-1, 1:] - G[1:, :-1] + G[:-1, :-1]) / a
    return out


def standard(c):
    v = srgb_to_lab(c).reshape(len(c), -1, 3); v = (v - v.mean(1, keepdims=True)) / (v.std(1, keepdims=True) + 1e-6); v = v.reshape(len(c), -1)
    return np.float32(v / np.linalg.norm(v, axis=1, keepdims=True))


GRID = [(s, dx, dy) for s in (.92, .96, 1, 1.04) for dx in (-.025, 0, .025) for dy in (-.02, 0, .02)]


class Print:
    """Colour-grid fingerprint. art: the index in production. card: the same idea over the whole card (frame, name bar, symbols)."""
    def __init__(self, refs, kind):
        self.box, self.gx, self.gy = ((13, 26, 224, 168), 16, 12) if kind == "art" else ((6, 8, 238, 334), 16, 22)
        if kind == "art": self.R = index()[1].astype(np.float32)
        else:
            pad = lambda a: cv2.copyMakeBorder(a, 35, 35, 25, 25, cv2.BORDER_REPLICATE); self.R = np.concatenate([standard(cells(pad(a), self.box, self.gx, self.gy, [(1, 0, 0)])) for a in refs])
            q = np.clip(np.round(self.R * 127 * 5), -127, 127).astype(np.int8); self.q = q; self.bytes = q.nbytes; self.R = q32(q)
    def scores(self, crop, grid=GRID):
        S = standard(cells(crop, self.box, self.gx, self.gy, grid)) @ self.R.T; return S.max(0), S.argmax(0)


def local(c, sig=2.5):
    """Lightness against its own neighbourhood: what survives a foil's sheen, a shadow or a coloured lamp."""
    out = []
    for a in np.float32(srgb_to_lab(c)[..., 0]):
        m = cv2.GaussianBlur(a, (0, 0), sig); s = np.sqrt(np.maximum(cv2.GaussianBlur((a - m) ** 2, (0, 0), sig), 1e-3)); v = ((a - m) / (s + 2)).ravel(); out.append(v / np.linalg.norm(v))
    return np.float32(out)


class Local:
    """24 × 33 grid of local contrast over the whole card, int8 (792 bytes a card)."""
    box, gx, gy = (6, 8, 238, 334), 24, 33
    def __init__(self, refs):
        pad = lambda a: cv2.copyMakeBorder(a, 35, 35, 25, 25, cv2.BORDER_REPLICATE); R = np.concatenate([local(cells(pad(a), self.box, self.gx, self.gy, [(1, 0, 0)])) for a in refs])
        self.q = np.clip(np.round(R * 127 * 5), -127, 127).astype(np.int8); self.R = q32(self.q); self.bytes = self.q.nbytes
    def scores(self, crop, grid=GRID): S = local(cells(crop, self.box, self.gx, self.gy, grid)) @ self.R.T; return S.max(0), S.argmax(0)


def print_groups(ids, C, L):
    """The printings a picture alone may confuse: same art (the index's own test), or the same card's name with a clearly
    similar whole card (a reprint cropped or framed another way), or nearly equal cards whatever they are called."""
    import re
    from common import art_groups, catalog
    cat, g = catalog(), art_groups(); S = (C.R @ C.R.T + L.R @ L.R.T) / 2; name = np.array([re.sub(r"\s*\(.*?\)", "", cat[i]["name_en"]).strip().lower() for i in ids]); art = np.array([g[i] for i in ids])
    A = (art[:, None] == art[None]) | ((name[:, None] == name[None]) & (S >= .45)) | (S >= .85); lab = -np.ones(len(ids), int); n = 0
    for i in range(len(ids)):
        if lab[i] >= 0: continue
        st = [i]; lab[i] = n
        while st:
            for j in np.where(A[st.pop()] & (lab < 0))[0]: lab[j] = n; st.append(j)
        n += 1
    return lab


def q32(q):
    f = q.astype(np.float32); return f / np.linalg.norm(f, axis=1, keepdims=True)


class Net:
    """A network's embedding of the straightened card. The references go through the very same steps."""
    def __init__(self, run, R): self.run, self.R = run, R
    def scores(self, crop): return self.R @ self.run(crop[35:385, 25:275]), None


def lite0_embedder(weights, size=(256, 184), threads=1, out=None):
    """Generic ImageNet features (no training on cards): average of the last stage and of a 2 × 2 grid of stage 4, whitened on the catalog."""
    import torch; from backbone import lite0
    torch.set_num_threads(threads); m = lite0(weights, features_only=True, out_indices=(3, 4)); mu, sd = torch.tensor([.485, .456, .406]).view(3, 1, 1), torch.tensor([.229, .224, .225]).view(3, 1, 1)
    def f(batch):
        x = torch.stack([(torch.from_numpy(cv2.resize(a, size[::-1], interpolation=cv2.INTER_AREA)).permute(2, 0, 1).float() / 255 - mu) / sd for a in batch])
        with torch.no_grad(): a, b = m(x)
        n = torch.nn.functional; return torch.cat([n.normalize(b.mean((2, 3))), n.normalize(n.adaptive_avg_pool2d(a, (4, 3)).flatten(1))], 1).numpy()
    return f


def levels(a):
    """Stretch to the picture's own darkest and lightest 1% (ImageNet features fall apart in a dim room otherwise)."""
    lo, hi = np.percentile(a[::4, ::4], [1, 99]); return cv2.LUT(a, ((np.arange(256) - lo) * 245 / max(8, hi - lo)).clip(0, 255).astype(np.uint8))


def whiten(X, d=256, eps=.02):
    mu = X.mean(0); u, s, v = np.linalg.svd(X - mu, full_matrices=False); s = s[:d] / np.sqrt(len(X)); P = v[:d] / (s + eps * s[0])[:, None]; return mu, P
