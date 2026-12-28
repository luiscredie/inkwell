#!/usr/bin/env python3
"""Reproducible synthetic photos of single cards, with the true corners. NOT real photos.

    python3 scanner-lab/synth.py OUT [--per 50] [--neg 100] [--seed 7] [--split test|calib]

OUT/<name>.jpg (1440 × 1920) and OUT/truth.json: seed, generator hash, and per photo the card id, its art group size, the
condition, the true corners, and "guide": the on-screen frame a person would have lined up (used by the current engine,
which has no detector). Card art is read from the repository and written only to OUT; nothing here is committed.
Half of the cards come from art that exists in several printings (the hard case), half from the whole index.
"""
from __future__ import annotations
import argparse, collections, hashlib, json, random
from pathlib import Path
import cv2
import numpy as np
from common import art_groups, image_files, load_rgb, split_of

FW, FH = 1440, 1920
CONDS = ["clean", "tilt", "rotate", "warm", "dark", "over", "glare", "sleeve", "blur", "motion", "foil", "occluded", "hard"]
NEGS = ["playmat", "empty_sleeve", "card_back", "dice", "art_print", "other_card", "table"]


def background(r, kind=None):
    """A table, cloth or playmat: low-resolution colour noise plus, sometimes, shapes. No third-party artwork."""
    kind = kind or r.choice(["wood", "cloth", "mat", "dark", "light"])
    base = {"wood": (120, 86, 58), "cloth": (60, 74, 96), "mat": (70, 50, 110), "dark": (26, 27, 31), "light": (206, 202, 194)}[kind]
    a = np.full((FH // 8, FW // 8, 3), base, np.float32)
    n = r.normal(0, 1, (12, 9, 3)).astype(np.float32) * (16 if kind == "mat" else 4)
    a += cv2.resize(n, (FW // 8, FH // 8), interpolation=cv2.INTER_CUBIC)
    if kind == "wood":
        a += (np.sin(np.arange(FW // 8) / 3.1 + cv2.GaussianBlur(r.normal(0, 9, (FH // 8, FW // 8)).astype(np.float32), (0, 0), 9)) * 7)[..., None]
    a = cv2.resize(a.clip(0, 255).astype(np.uint8), (FW, FH), interpolation=cv2.INTER_CUBIC)
    if kind == "mat":
        for _ in range(int(r.integers(3, 9))):
            c = tuple(int(x) for x in r.integers(20, 235, 3)); p = (int(r.integers(0, FW)), int(r.integers(0, FH)))
            if r.random() < .5:
                cv2.circle(a, p, int(r.integers(60, 340)), c, int(r.choice([-1, 6, 14])), cv2.LINE_AA)
            else:
                cv2.rectangle(a, p, (p[0] + int(r.integers(80, 600)), p[1] + int(r.integers(80, 600))), c, int(r.choice([-1, 6, 14])), cv2.LINE_AA)
    g = cv2.resize(r.integers(0, 14, (FH // 2, FW // 2), np.uint8), (FW, FH), interpolation=cv2.INTER_LINEAR)
    return cv2.add(a, cv2.merge([g, g, g]))


def rounded(w, h, rad):
    m = np.zeros((h, w), np.uint8)
    cv2.rectangle(m, (rad, 0), (w - rad, h), 255, -1); cv2.rectangle(m, (0, rad), (w, h - rad), 255, -1)
    for x in (rad, w - rad - 1):
        for y in (rad, h - rad - 1):
            cv2.circle(m, (x, y), rad, 255, -1, cv2.LINE_AA)
    return m


def place(cond, r):
    """The card's 4 corners in the photo, and the frame the person lined it up with (about ±4% off, 82-104% of its size)."""
    ch = r.uniform(0.62, 0.76) * FH; cw = ch * 63 / 88
    c = np.array([FW / 2 + r.uniform(-.04, .04) * FW, FH / 2 + r.uniform(-.04, .04) * FH])
    q = np.array([[-cw / 2, -ch / 2], [cw / 2, -ch / 2], [cw / 2, ch / 2], [-cw / 2, ch / 2]])
    ang = {"rotate": r.uniform(6, 20) * r.choice([-1, 1]), "hard": r.uniform(-8, 8)}.get(cond, r.uniform(-2.5, 2.5))
    if cond in ("tilt", "hard"):
        k = r.uniform(.08, .16) * (1 if cond == "tilt" else .7); e = int(r.integers(0, 4))   # the far edge looks shorter
        i, j = e, (e + 1) % 4; mid = (q[i] + q[j]) / 2
        q[i] += (mid - q[i]) * k; q[j] += (mid - q[j]) * k
    else:
        q *= 1 + r.uniform(-.008, .008, q.shape)
    t = np.radians(ang); q = q @ np.array([[np.cos(t), np.sin(t)], [-np.sin(t), np.cos(t)]]) + c
    gh = ch / r.uniform(.82, 1.04); gw = gh * 250 / 350
    g = c + r.uniform(-.04, .04, 2) * [gw, gh]
    return q.astype(np.float32), [float(g[0] - gw / 2), float(g[1] - gh / 2), float(gw), float(gh)]


def light(a, k, off=0.0):
    """Per-channel gain (and offset) through a lookup table: stays uint8."""
    x = np.arange(256, dtype=np.float32)
    return cv2.LUT(a, np.stack([(x * g + off).clip(0, 255) for g in k], -1).astype(np.uint8)[None])


def blob(r, cx, cy, sx, sy, amp):
    y, x = np.mgrid[0:FH // 8, 0:FW // 8].astype(np.float32) * 8
    m = np.exp(-(((x - cx) / sx) ** 2 + ((y - cy) / sy) ** 2) / 2) * amp
    return cv2.resize((m * 255).astype(np.uint8), (FW, FH), interpolation=cv2.INTER_LINEAR)


def over(a, colour, alpha8):
    al = cv2.merge([alpha8] * 3)
    c = np.full_like(a, 0); c[:] = colour
    return cv2.add(cv2.multiply(a, 255 - al, scale=1 / 255), cv2.multiply(c, al, scale=1 / 255))


def shoot(card, cond, r, bg=None):
    """card: RGB picture (or None for an empty table). Returns photo, corners, guide."""
    a = background(r) if bg is None else bg
    q, guide = place(cond, r)
    if card is not None:
        h, w = card.shape[:2]
        k = np.linalg.norm(q[0] - q[1]) / w
        if k < .8:
            card = cv2.resize(card, None, fx=k * 1.1, fy=k * 1.1, interpolation=cv2.INTER_AREA); h, w = card.shape[:2]
        if cond in ("foil", "hard"):    # a rainbow sheen
            y, x = np.mgrid[0:h:8, 0:w:8].astype(np.float32); g = x / w * r.uniform(.6, 1.4) + y / h * r.uniform(.2, .9) + r.uniform(0, 1)
            rain = np.stack([np.sin(6.283 * g + p) * 127 + 128 for p in (0, 2.1, 4.2)], -1).astype(np.uint8)
            al = r.uniform(.18, .34) * (1 if cond == "foil" else .6)
            card = cv2.addWeighted(card, 1 - al, cv2.resize(rain, (w, h), interpolation=cv2.INTER_LINEAR), al, 0)
        src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
        M = cv2.getPerspectiveTransform(src, q)
        mask = rounded(w, h, max(2, int(w * .045)))
        if cond in ("sleeve", "hard") or (cond == "clean" and r.random() < .3):   # the sleeve: a border around the card, a haze over it
            c = q.mean(0); s = c + (q - c) * [1.055, 1.045]
            poly = np.round(s).astype(np.int32); lay = a.copy()
            cv2.fillConvexPoly(lay, poly, tuple(int(v) for v in r.integers(120, 230, 3)), cv2.LINE_AA); a = cv2.addWeighted(a, .72, lay, .28, 0)
            cv2.polylines(a, [poly], True, (225, 228, 232), 2, cv2.LINE_AA)
        sh = cv2.warpPerspective(cv2.resize(mask, (w // 8, h // 8)), np.diag([1 / 8, 1 / 8, 1]) @ M @ np.diag([8., 8, 1]), (FW // 8, FH // 8))
        sh = cv2.resize(cv2.GaussianBlur(np.roll(sh, (2, 1), (0, 1)), (0, 0), 3), (FW, FH)); a = over(a, (0, 0, 0), cv2.LUT(sh, (np.arange(256) * .45).astype(np.uint8)))
        wc = cv2.warpPerspective(card, M, (FW, FH), flags=cv2.INTER_LINEAR); wm = cv2.merge([cv2.warpPerspective(mask, M, (FW, FH), flags=cv2.INTER_LINEAR)] * 3)
        a = cv2.add(cv2.multiply(a, 255 - wm, scale=1 / 255), cv2.multiply(wc, wm, scale=1 / 255))
        if cond in ("sleeve", "hard"):
            a = cv2.addWeighted(a, .93, np.full_like(a, 235), .07, 0)
            p, d = q[0] + (q[1] - q[0]) * r.uniform(.1, .7), q[3] - q[0]     # a soft diagonal reflection
            m = np.zeros((FH // 8, FW // 8), np.uint8); u = (q[1] - q[0]) * r.uniform(.08, .2); s = (q[1] - q[0]) * r.uniform(-.2, .2)
            cv2.fillConvexPoly(m, np.round(np.array([p, p + u, p + u + d + s, p + d + s]) / 8).astype(np.int32), int(r.uniform(35, 85)))
            a = over(a, (255, 255, 255), cv2.resize(cv2.GaussianBlur(m, (0, 0), 3), (FW, FH)))
        if cond == "occluded":          # a finger over an edge or a corner: 6-20% of the card
            side = q[int(r.integers(0, 4))]; c = q.mean(0); L = np.linalg.norm(q[0] - q[1])
            tip = side + (c - side) * r.uniform(.25, .5); v = side - c; v /= np.linalg.norm(v)
            cv2.line(a, tuple(int(x) for x in tip), tuple(int(x) for x in tip + v * L * 1.5), (int(r.uniform(150, 225)), int(r.uniform(105, 165)), int(r.uniform(85, 135))), int(L * r.uniform(.17, .25)), cv2.LINE_AA)
    cx, cy = q.mean(0); L = float(np.linalg.norm(q[0] - q[1]))
    if cond in ("glare", "hard"):
        for _ in range(int(r.integers(1, 3))):
            s = r.uniform(.09, .2) * L * (1 if cond == "glare" else .7)
            a = over(a, (255, 255, 250), blob(r, cx + r.uniform(-.4, .4) * L, cy + r.uniform(-.55, .55) * L, s, s * r.uniform(.5, 1.2), r.uniform(.6, .95)))
    if cond == "warm":
        a = light(a, (1.06, r.uniform(.78, .9), r.uniform(.42, .62)))
    elif cond in ("dark", "hard"):
        g = r.uniform(.22, .4) if cond == "dark" else r.uniform(.4, .55); a = light(a, (g * 1.08, g, g * .82))
        n = np.empty_like(a, np.int8); cv2.randn(n, 0, 6); a = cv2.add(a, n, dtype=cv2.CV_8U)
    elif cond == "over":
        g = r.uniform(1.3, 1.65); a = light(a, (g, g, g), r.uniform(5, 25))
    else:                                # every room has some cast
        a = light(a, 1 + r.uniform(-.06, .06, 3))
    if cond == "blur":
        a = cv2.GaussianBlur(a, (0, 0), r.uniform(3, 6))
    if cond == "motion" or (cond == "hard" and r.random() < .5):
        k = int(r.integers(9, 24)) if cond == "motion" else 7; ker = np.zeros((k, k), np.float32); t = r.uniform(0, np.pi); c = (k - 1) / 2
        cv2.line(ker, (int(round(c - np.cos(t) * c)), int(round(c - np.sin(t) * c))), (int(round(c + np.cos(t) * c)), int(round(c + np.sin(t) * c))), 1); a = cv2.filter2D(a, -1, ker / ker.sum())
    return a, q, guide


def negative(kind, r, files, pool):
    """Things that are not a recognisable Lorcana card. Returns photo, corners of the card-like object, guide."""
    if kind in ("playmat", "table", "dice"):
        a, q, g = shoot(None, "clean", r, background(r, "mat" if kind == "playmat" else None))
        if kind == "dice":
            for _ in range(int(r.integers(1, 6))):
                x, y, s = int(r.integers(200, 1100)), int(r.integers(300, 1500)), int(r.integers(90, 220))
                cv2.rectangle(a, (x, y), (x + s, y + s), tuple(int(v) for v in r.integers(30, 240, 3)), -1, cv2.LINE_AA)
                for d in range(int(r.integers(1, 7))):
                    cv2.circle(a, (x + s // 4 + (d % 2) * s // 2, y + s // 6 + (d // 2) * s // 3), s // 12, (250, 250, 250), -1, cv2.LINE_AA)
        return a, q, g
    c = np.zeros((1024, 734, 3), np.uint8)
    if kind == "empty_sleeve":
        c[:] = r.integers(20, 210, 3); c = cv2.add(c, r.integers(0, 6, c.shape, np.uint8))
    elif kind == "card_back":            # an invented back: a frame and rings
        c[:] = r.integers(10, 90, 3); g = tuple(int(v) for v in r.integers(120, 230, 3)); cv2.rectangle(c, (40, 40), (694, 984), g, 8)
        for k in range(4):
            cv2.circle(c, (367, 512), 90 + 60 * k, g, 6, cv2.LINE_AA)
    elif kind == "art_print":            # only part of an illustration, enlarged (a poster, a playmat with the art)
        im = load_rgb(files[pool[int(r.integers(0, len(pool)))]]); h, w = im.shape[:2]; x, y = r.uniform(.08, .35) * w, r.uniform(.08, .2) * h
        c = cv2.resize(im[int(y):int(y + h * .3), int(x):int(x + w * .5)], (734, 1024))
    else:                                # a card of another game: name bar, art box, text lines
        c[:] = r.integers(20, 200, 3); art = cv2.resize(r.integers(0, 255, (9, 11, 3), np.uint8), (640, 440), interpolation=cv2.INTER_CUBIC); c[130:570, 47:687] = art
        cv2.rectangle(c, (47, 50), (687, 115), (225, 220, 205), -1); cv2.rectangle(c, (47, 620), (687, 960), (225, 220, 205), -1)
        for k in range(8):
            cv2.line(c, (75, 660 + 34 * k), (int(r.integers(350, 660)), 660 + 34 * k), (40, 40, 40), 7)
        cv2.putText(c, "Example Card", (65, 98), 0, 1.4, (30, 30, 30), 3, cv2.LINE_AA)
    return shoot(c, str(r.choice(["clean", "tilt", "glare", "sleeve"])), r)


def main():
    p = argparse.ArgumentParser(); p.add_argument("out", type=Path); p.add_argument("--per", type=int, default=50); p.add_argument("--neg", type=int, default=100)
    p.add_argument("--seed", type=int, default=7); p.add_argument("--split", default="test", choices=["test", "calib"]); a = p.parse_args()
    a.out.mkdir(parents=True, exist_ok=True); cv2.setNumThreads(1)
    files, grp = image_files(), art_groups(); by = collections.defaultdict(list)
    for i, g in grp.items():
        by[g].append(i)
    ids = sorted(i for i in grp if split_of(by[grp[i]]) == a.split); multi = [i for i in ids if len(by[grp[i]]) > 1]
    rnd = random.Random(f"{a.seed}-{a.split}"); rows = []; jobs = []
    for cond in CONDS:
        u, m = rnd.sample(ids, a.per - a.per // 2), rnd.sample(multi, a.per // 2)
        jobs += [(f"{cond}-{k:03d}", cond, i, "index" if k < len(u) else "reprint") for k, i in enumerate(u + m)]
    jobs += [(f"neg-{k:03d}", NEGS[k % len(NEGS)], None, "negative") for k in range(a.neg)]
    for n, (name, cond, cid, pool) in enumerate(jobs):
        r = np.random.default_rng([a.seed, int(a.split == "calib"), n])
        img, q, guide = shoot(load_rgb(files[cid]), cond, r) if cid else negative(cond, r, files, ids)
        cv2.imwrite(str(a.out / f"{name}.jpg"), img[:, :, ::-1], [cv2.IMWRITE_JPEG_QUALITY, int(r.integers(72, 92))])
        rows.append({"file": f"{name}.jpg", "cond": cond, "id": cid, "pool": pool, "group": sorted(by[grp[cid]]) if cid else [], "corners": q.tolist(), "guide": guide})
    h = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    (a.out / "truth.json").write_text(json.dumps({"synthetic": True, "seed": a.seed, "split": a.split, "generator_sha256": h, "photos": rows}))
    print(len(rows), "photos ->", a.out, "| index cards in split", len(ids), "| with reprints", len(multi))


if __name__ == "__main__":
    main()
