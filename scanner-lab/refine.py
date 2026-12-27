"""Second look, only when the first is not sure: move the four corners so that the photo fits each of the best candidates,
keep the corners that fit best, and then search the WHOLE index again with them. The lead is measured as in the first look:
every card is judged on the same straightened picture, so a wrong card cannot win just by being the one that was fitted."""
import cv2, numpy as np
from detect import quad_ok
from common import H, W, rectify
from recog import CH, CW, GRID, M, cells, local, standard

ONE = [(1, 0, 0)]


def placed(q, place):
    """The corners meant by a placement of the search grid inside the straightened card."""
    s, dx, dy = place; ox, oy = CW / 2 - W / 2 * s + dx * W, CH / 2 - H / 2 * s + dy * H; m = M / (1 + 2 * M)
    T = cv2.getPerspectiveTransform(np.float32(np.float32([[m, m], [1 - m, m], [1 - m, 1 - m], [m, 1 - m]]) * [CW, CH]), np.float32(q))
    return cv2.perspectiveTransform(np.float32([[[ox, oy], [ox + W * s, oy], [ox + W * s, oy + H * s], [ox, oy + H * s]]]), T)[0]


def small(im, q):
    """The photo reduced so that the card is about 300 wide: hundreds of tries stay cheap."""
    k = min(1, 300 / max(1, np.linalg.norm(q[0] - q[1]))); return cv2.resize(im, None, fx=k, fy=k, interpolation=cv2.INTER_AREA), k


def fit(sm, q, C, L, j, steps=(.05, .05, .025, .0125)):
    f = lambda q: float((standard(cells(c := rectify(sm, q, CW, CH, M / (1 + 2 * M)), C.box, C.gx, C.gy, ONE)) @ C.R[j])[0] + (local(cells(c, L.box, L.gx, L.gy, ONE)) @ L.R[j])[0]) / 2
    q = np.float32(q); best = f(q); w = np.linalg.norm(q[0] - q[1])
    for st in steps:
        for i in range(4):
            for ax in (0, 1):
                for sg in (-1, 1):
                    p = q.copy(); p[i, ax] += sg * st * w; v = f(p)
                    if v > best: best, q = v, p; break
    return q, best


def look_again(im, q, C, L, G, at, s, n=3):
    """n: how many different arts to try. Returns corners, scores of every card, and each card's best placement."""
    sm, k = small(im, q); done, best = set(), (None, -1)
    for j in np.argsort(-s):
        if G[j] in done: continue
        done.add(G[j]); p, v = fit(sm, placed(q, GRID[at[j]]) * k, C, L, j)
        if v > best[1]: best = (p, v)
        if len(done) == n: break
    p = best[0] / k; crop = rectify(im, p, CW, CH, M / (1 + 2 * M)); (c, _), (l, a) = C.scores(crop), L.scores(crop); return p, (c + l) / 2, a, best[1]
