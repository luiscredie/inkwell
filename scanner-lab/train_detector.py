#!/usr/bin/env python3
"""Card corner detector, trained only on cards DRAWN BY CODE and free (CC0 / public domain) textures: no Lorcana or other card art.

    python3 scanner-lab/train_detector.py LITE0.safetensors OUT_DIR [--steps 2400] [--batch 24] [--device cpu|cuda] [--resume]

Input 256 × 192 RGB (/255, normalised inside the network). Output: 4 corners TL TR BR BL in 0..1 and a presence logit.
EfficientNet-Lite0 stages up to stride 16 -> one skip at stride 8 -> 4 heatmaps -> soft-argmax. Seeded; checkpoint every
200 steps; writes detector.onnx, detector.json (hashes, seed, settings, validation on held-out drawn cards).
"""
import argparse, hashlib, json, math, os, subprocess, sys, time
from pathlib import Path
import cv2, numpy as np, torch, torch.nn as nn, torch.nn.functional as F
import synth
from backbone import lite0

IH, IW = 256, 192


# Free pictures shipped with scikit-image (CC0 / public domain according to its documentation)
FREE = ["chelsea", "coffee", "rocket", "brick", "grass", "gravel", "camera", "hubble_deep_field"]
_free = []


def fractal(r, w, h):
    """Cloudy shapes at every scale, coloured with a small random palette: the statistics of a painting, no painting."""
    a = np.zeros((h, w), np.float32); amp = 1.; k = 2; fall = r.uniform(.45, .8)
    while k < 70: a += cv2.resize(r.random((k * h // w + 2, k + 1), np.float32), (w, h), interpolation=cv2.INTER_CUBIC) * amp; amp *= fall; k = int(k * 2.1)
    lo, hi = np.percentile(a[::6, ::6], [2, 98]); n = int(r.integers(3, 7)); base = r.integers(0, 256, 3); sat = r.uniform(.1, 1)
    pal = np.clip(base + (r.integers(0, 256, (n, 3)) - base) * sat, 0, 255); pal = pal * np.linspace(r.uniform(.05, .6), 1, n)[:, None] if r.random() < .7 else pal
    lut = np.stack([np.interp(np.arange(256), np.linspace(0, 255, n), pal[:, c]) for c in range(3)], -1).astype(np.uint8)[None]
    g = ((a - lo) * 255 / max(1e-6, hi - lo)).clip(0, 255).astype(np.uint8); return cv2.LUT(cv2.merge([g, g, g]), lut)


def free_photo(r, w, h):
    if not _free:
        from skimage import data
        for n in FREE: p = getattr(data, n)(); _free.append(p if p.ndim == 3 else cv2.merge([p] * 3))
    p = _free[int(r.integers(0, len(_free)))]; H_, W_ = p.shape[:2]; k = r.uniform(.25, 1); cw = int(min(W_, H_ * w / h) * k); ch = int(cw * h / w); x, y = int(r.integers(0, W_ - cw + 1)), int(r.integers(0, H_ - ch + 1))
    a = cv2.resize(p[y:y + ch, x:x + cw], (w, h), interpolation=cv2.INTER_LINEAR); a = a[:, ::-1] if r.random() < .5 else a; a = synth.light(np.ascontiguousarray(a), r.uniform(.45, 1.35, 3), r.uniform(-20, 40)); return a[:, :, r.permutation(3)].copy()


def blocks(r, w, h):
    k = int(r.integers(3, 14)); return cv2.resize(r.integers(0, 256, (k, k, 3), np.uint8), (w, h), interpolation=int(r.choice([cv2.INTER_CUBIC, cv2.INTER_LINEAR, cv2.INTER_NEAREST])))


def texture(r, w, h):
    u = r.random(); a = fractal(r, w, h) if u < .5 else free_photo(r, w, h) if u < .87 else blocks(r, w, h)
    for _ in range(int(r.integers(0, 9))):      # figures: soft or hard shapes, some shaded with another texture's colours
        p = (int(r.integers(0, w)), int(r.integers(0, h))); col = tuple(int(v) for v in a[int(r.integers(0, h)), int(r.integers(0, w))]) if r.random() < .5 else tuple(int(v) for v in r.integers(0, 256, 3)); t = int(r.choice([-1, -1, -1, 3]))
        if r.random() < .6: cv2.ellipse(a, p, (int(r.integers(8, max(9, w // 3))), int(r.integers(8, max(9, h // 3)))), int(r.integers(0, 180)), 0, 360, col, t, cv2.LINE_AA)
        else: cv2.fillPoly(a, [np.stack([r.integers(0, w, 4), r.integers(0, h, 4)], -1).astype(np.int32)], col, cv2.LINE_AA)
    return cv2.GaussianBlur(a, (0, 0), r.uniform(.4, 2.5))


def drawn_card(r):
    """An invented card: frame, picture, name bar, text lines, a cost circle."""
    w, h = 367, 512; c = np.zeros((h, w, 3), np.uint8); u = r.random(); c[:] = r.integers(0, 26, 3) if u < .55 else r.integers(0, 256, 3)
    full = r.random() < .3; x0, y0, x1, y1 = (0, 0, w, h) if full else (int(r.integers(6, 24)), int(r.integers(8, 40)), w - int(r.integers(6, 24)), int(r.uniform(.42, .62) * h))
    c[y0:y1, x0:x1] = texture(r, x1 - x0, y1 - y0)
    if r.random() < .9:
        y = int(r.uniform(.5, .64) * h); bar = lambda s: tuple(int(v) for v in np.clip(r.integers(0, 256) + (r.integers(0, 256, 3) - 128) * s, 0, 255)); cv2.rectangle(c, (10, y), (w - 10, y + 44), bar(1), -1)
        col = (int(r.integers(200, 250)), int(r.integers(180, 235)), int(r.integers(140, 215))) if r.random() < .5 else bar(.6); foot = h - int(r.integers(12, 40))
        if full and r.random() < .6: lay = c.copy(); cv2.rectangle(lay, (14, y + 50), (w - 14, foot), col, -1); c = cv2.addWeighted(c, .5, lay, .5, 0)
        else: cv2.rectangle(c, (14, y + 50), (w - 14, foot), col, -1)
        ink = (20, 20, 20) if sum(col) > 330 else (235, 235, 235)
        for i in range(int(r.integers(2, 9))): cv2.line(c, (28, y + 66 + 14 * i), (int(r.integers(120, w - 28)), y + 66 + 14 * i), ink, int(r.integers(2, 5)))
        cv2.line(c, (24, y + 20), (int(r.integers(90, 230)), y + 20), (240, 240, 240), 11)
    if r.random() < .8: cv2.circle(c, (34, 34), 24, tuple(int(v) for v in r.integers(0, 90, 3)), -1, cv2.LINE_AA); cv2.circle(c, (34, 34), 24, (210, 190, 130), 3, cv2.LINE_AA)
    if r.random() < .2: cv2.rectangle(c, (0, 0), (w - 1, h - 1), tuple(int(v) for v in r.integers(150, 256, 3)), int(r.integers(4, 14)))
    return c


def place(cond, r):
    """Much wider than the test photos: 25-92% of the picture's height, ±35°, tilted, off centre."""
    W_, H_ = synth.FW, synth.FH; ch = r.uniform(.25, .92) * H_; cw = ch * 63 / 88
    q = np.array([[-cw / 2, -ch / 2], [cw / 2, -ch / 2], [cw / 2, ch / 2], [-cw / 2, ch / 2]]); q *= 1 + r.uniform(-.09, .09, q.shape)
    t = np.radians(r.uniform(-35, 35) if r.random() < .5 else r.uniform(-6, 6)); q = q @ np.array([[np.cos(t), np.sin(t)], [-np.sin(t), np.cos(t)]])
    lo, hi = q.min(0), q.max(0); m = .02 * W_
    c = np.array([r.uniform(min(m - lo[0], W_ / 2), max(W_ - m - hi[0], W_ / 2)), r.uniform(min(m - lo[1], H_ / 2), max(H_ - m - hi[1], H_ / 2))])
    return (q + c).astype(np.float32), None


# Card art (cleared by the project owner): only art groups that no calibration or test photo uses. Set by --art.
ART = {"refs": None, "rows": None, "share": 0.}


def art_rows(cache, calib_truth, others=()):
    import collections
    from common import art_groups, index, split_of
    ids, _ = index(); assert ids == json.loads((Path(cache) / "ids.json").read_text()); g = art_groups(); by = collections.defaultdict(list)
    for i in ids: by[g[i]].append(i)
    used = {g[p["id"]] for p in json.loads(Path(calib_truth).read_text())["photos"] if p["id"]}
    for f in others: used |= {g[t["id"]] for t in json.loads(Path(f).read_text()) if t["id"]}      # real photos' truth: their art is left out too
    return [k for k, i in enumerate(ids) if split_of(by[g[i]]) == "calib" and g[i] not in used]


def a_card(r):
    if ART["refs"] is None or r.random() >= ART["share"]: return drawn_card(r)
    return cv2.resize(np.array(ART["refs"][ART["rows"][int(r.integers(0, len(ART["rows"])))]]), (367, 512), interpolation=cv2.INTER_CUBIC)


SLEEVES = False      # --sleeves: opaque sleeves, fabric and neighbouring cards. Off: exactly the generator of the detector in models/


def sleeve(a, q, r):
    """An OPAQUE coloured sleeve painted under the card: its edge is a stronger line than the card's own, and is not the answer."""
    c = q.mean(0); k = np.array([r.uniform(1.03, 1.11), r.uniform(1.025, 1.09)]); ux, uy = (q[1] - q[0] + q[2] - q[3]) / 2, (q[3] - q[0] + q[2] - q[1]) / 2; off = ux * r.uniform(-.012, .012) + uy * r.uniform(-.015, .015)
    s = np.float32([c + (p - c) + ux * (k[0] - 1) / 2 * sx + uy * (k[1] - 1) / 2 * sy + off for p, sx, sy in zip(q, (-1, 1, 1, -1), (-1, -1, 1, 1))])
    u = r.random(); g = int(r.integers(4, 60)); col = (g, g, g) if u < .4 else tuple(int(v) for v in np.clip(np.array([.15, .6, .3]) * r.uniform(60, 200) + r.uniform(-15, 15, 3), 0, 255)) if u < .55 else tuple(int(v) for v in r.integers(0, 256, 3))
    poly = np.round(s * 16).astype(np.int32); sh = np.round((s + r.uniform(-4, 5, 2)) * 16).astype(np.int32); lay = a.copy(); cv2.fillConvexPoly(lay, sh, (0, 0, 0), cv2.LINE_AA, 4); cv2.addWeighted(a, .65, lay, .35, 0, a)
    cv2.fillConvexPoly(a, poly, col, cv2.LINE_AA, 4)
    if r.random() < .5: i = int(r.integers(0, 4)); cv2.line(a, tuple(int(v) for v in s[i]), tuple(int(v) for v in s[(i + 1) % 4]), tuple(int(v) for v in np.clip(np.array(col) + r.integers(40, 170), 0, 255)), int(r.integers(1, 3)), cv2.LINE_AA)
    return s


def cloth(r):
    """Quilted or creased fabric: one colour, soft folds, stitched seams."""
    w, h = synth.FW, synth.FH; base = r.integers(60, 240, 3) if r.random() < .6 else np.array([215, 170, 160]) * r.uniform(.6, 1.1); f = np.zeros((h // 8, w // 8), np.float32)
    for k in (3, 6, 12): f += cv2.resize(r.normal(0, 1, (k + 1, k)).astype(np.float32), (w // 8, h // 8), interpolation=cv2.INTER_CUBIC) * (14 / k ** .4)
    a = np.clip(base + cv2.resize(f, (w, h), interpolation=cv2.INTER_CUBIC)[..., None] * np.float32([1, .95, .9]), 0, 255).astype(np.uint8)
    if r.random() < .8:
        t = r.uniform(-.25, .25); st = r.uniform(70, 170); o = r.uniform(0, st)
        for ax in (0, 1):
            for i in range(-3, 12):
                pts = np.stack([np.linspace(-20, (w, h)[ax] + 20, 9), o + i * st + np.linspace(-20, (w, h)[ax] + 20, 9) * t * (1 if ax else -1) + r.normal(0, 3, 9)], -1); pts = pts if ax == 0 else pts[:, ::-1]
                cv2.polylines(a, [np.round(pts + 2).astype(np.int32)], False, tuple(int(v) for v in base * .72), 3, cv2.LINE_AA); cv2.polylines(a, [np.round(pts).astype(np.int32)], False, tuple(int(v) for v in np.clip(base * 1.12, 0, 255)), 1, cv2.LINE_AA)
    return cv2.add(cv2.GaussianBlur(a, (0, 0), .7), r.integers(0, 9, a.shape, np.uint8))


def neighbour(a, q, r):
    """Another card, partly out of the picture: only the whole card in the middle is the answer."""
    c, ux, uy = q.mean(0), q[1] - q[0], q[3] - q[0]; i = int(r.integers(0, 4)); n = q + (ux * r.choice([-1, 1]) * r.uniform(1.15, 1.35) + uy * r.uniform(-.3, .3) if i < 2 else uy * r.choice([-1, 1]) * r.uniform(1.15, 1.35) + ux * r.uniform(-.3, .3))
    m = n.mean(0); t = np.radians(r.uniform(-8, 8)); n = np.float32((n - m) @ np.array([[np.cos(t), np.sin(t)], [-np.sin(t), np.cos(t)]]) + m); inside = ((n > 0) & (n < [synth.FW, synth.FH])).all(1).sum()
    if inside > 2: return
    if r.random() < .7: sleeve(a, n, r)
    k = a_card(r); h, w = k.shape[:2]; cv2.warpPerspective(k, cv2.getPerspectiveTransform(np.float32([[0, 0], [w, 0], [w, h], [0, h]]), n), (synth.FW, synth.FH), a, cv2.INTER_LINEAR, cv2.BORDER_TRANSPARENT)


def dressed(bg, r, on):
    """synth.shoot asks for the card's place after taking the background: paint sleeve and neighbours under it then."""
    def f(cond, rr):
        q, g = place(cond, rr)
        if on:
            for _ in range(int(r.integers(1, 3)) if r.random() < .35 else 0): neighbour(bg, q, r)
            if r.random() < .5: sleeve(bg, q, r)
        return q, g
    return f


def sample(seed):
    r = np.random.default_rng(seed); synth.FW, synth.FH = 384, 512
    neg = r.random() < .15; cond = str(r.choice(synth.CONDS, p=np.array([1, 1, 1, 1, 1, 1, 2, 2, 1, 1, 1, 3, 3]) / 19)); bg = synth.background(r)
    if r.random() < .55:      # the same kinds of texture lie under the card as inside it: texture alone must not mean "card"
        bg = texture(r, synth.FW, synth.FH); bg = cv2.GaussianBlur(bg, (0, 0), r.uniform(.5, 4)) if r.random() < .5 else bg
        if r.random() < .5: g = cv2.cvtColor(bg, cv2.COLOR_RGB2GRAY); bg = cv2.addWeighted(bg, .35, cv2.merge([g, g, g]), .65, 0)
    synth.place = place
    if SLEEVES:
        if r.random() < .3: bg = cloth(r)
        bg = np.ascontiguousarray(bg); synth.place = dressed(bg, np.random.default_rng([7, *np.atleast_1d(seed)]), not neg)
    if neg: a, q, _ = synth.shoot(None, "clean", r, bg)
    else: a, q, _ = synth.shoot(a_card(r), cond if cond != "blur" else "clean", r, bg)
    if r.random() < .3: a = cv2.GaussianBlur(a, (0, 0), r.uniform(.4, 1.8))
    a = cv2.resize(a, (IW, IH), interpolation=cv2.INTER_AREA)
    return a, q / [synth.FW, synth.FH], 0. if neg else 1.


class Set(torch.utils.data.Dataset):
    def __init__(self, n, base): self.n, self.base = n, base
    def __len__(self): return self.n
    def __getitem__(self, i):
        cv2.setNumThreads(1); a, q, p = sample([self.base, i]); return torch.from_numpy(a.transpose(2, 0, 1).copy()), torch.from_numpy(np.float32(q)), torch.tensor(p, dtype=torch.float32)


class Net(nn.Module):
    def __init__(self, weights=None):
        super().__init__(); import timm
        kw = dict(features_only=True, out_indices=(2, 3)); self.b = lite0(weights, **kw) if weights else timm.create_model("tf_efficientnet_lite0", pretrained=False, **kw)
        cbr = lambda i, o, g=1, k=3: nn.Sequential(nn.Conv2d(i, o, k, padding=k // 2, groups=g, bias=False), nn.BatchNorm2d(o), nn.ReLU6())
        ds = lambda i, o: nn.Sequential(cbr(i, i, i, 5), cbr(i, o, 1, 1))
        self.top = nn.Sequential(ds(112, 96), ds(96, 96), ds(96, 64)); self.skip = cbr(40, 32, 1, 1); self.mix = nn.Sequential(ds(96, 64), ds(64, 64)); self.hm = nn.Conv2d(64, 4, 1)
        self.pres = nn.Linear(112, 1); self.register_buffer("mu", torch.tensor([.485, .456, .406]).view(1, 3, 1, 1)); self.register_buffer("sd", torch.tensor([.229, .224, .225]).view(1, 3, 1, 1))
        gh, gw = IH // 8, IW // 8          # the heatmap reaches a little past the picture, for corners at its edge
        self.register_buffer("gx", ((torch.arange(gw) + .5) / gw).view(1, 1, 1, gw)); self.register_buffer("gy", ((torch.arange(gh) + .5) / gh).view(1, 1, gh, 1))
    def forward(self, x):
        s8, s16 = self.b((x - self.mu) / self.sd); t = F.interpolate(self.top(s16), scale_factor=2.0, mode="nearest")
        h = self.hm(self.mix(torch.cat([t, self.skip(s8)], 1))); n, c, a, b = h.shape; p = h.flatten(2).softmax(-1).view(n, c, a, b)
        q = torch.stack([(p * self.gx).sum((2, 3)), (p * self.gy).sum((2, 3))], -1); return q, self.pres(s16.mean((2, 3)))[:, 0], h


def target(q, gh, gw):
    y, x = torch.meshgrid((torch.arange(gh) + .5), (torch.arange(gw) + .5), indexing="ij"); d = (x - q[..., 0, None, None].cpu() * gw) ** 2 + (y - q[..., 1, None, None].cpu() * gh) ** 2
    t = torch.exp(-d / 2 / .8 ** 2).flatten(2); return (t / t.sum(-1, keepdim=True).clamp(min=1e-6)).to(q.device)


def loss_of(net, x, q, p):
    k, s, h = net(x.float() / 255); on = p > .5; l = F.binary_cross_entropy_with_logits(s, p)
    if on.any():
        t = target(q[on], *h.shape[2:]); l = l + .25 * -(t * h[on].flatten(2).log_softmax(-1)).sum(-1).mean() + 20 * F.smooth_l1_loss(k[on], q[on], beta=.01)
    return l, k, s


@torch.no_grad()
def validate(net, dev, n=400):
    net.eval(); e, pr, y = [], [], []
    for x, q, p in torch.utils.data.DataLoader(Set(n, 990001), 40):
        k, s, _ = net(x.to(dev).float() / 255); k = k.cpu() * torch.tensor([IW, IH]); q = q * torch.tensor([IW, IH]); on = p > .5
        e += ((k - q).norm(dim=-1).mean(-1) / (q[:, 0] - q[:, 1]).norm(dim=-1))[on].tolist(); pr += s.cpu().sigmoid().tolist(); y += p.tolist()
    e, pr, y = np.array(e), np.array(pr), np.array(y)
    return {"photos": n, "corner_err_median": round(float(np.median(e)), 4), "corner_err_p95": round(float(np.percentile(e, 95)), 4), "presence_acc": round(float(((pr > .5) == (y > .5)).mean()), 4)}


def main():
    p = argparse.ArgumentParser(); p.add_argument("weights"); p.add_argument("out", type=Path); p.add_argument("--steps", type=int, default=2400); p.add_argument("--batch", type=int, default=24)
    p.add_argument("--device", default="cpu"); p.add_argument("--workers", type=int, default=1); p.add_argument("--seed", type=int, default=20261226); p.add_argument("--resume", action="store_true")
    p.add_argument("--art", help="refs cache (refs.py): mixes in real card art"); p.add_argument("--art-share", type=float, default=.65); p.add_argument("--calib-truth", help="truth.json of the calibration photos, whose art is left out"); p.add_argument("--sleeves", action="store_true"); p.add_argument("--leave-out", nargs="*", default=[], help="truth.json of real photo batches, whose art is left out too"); p.add_argument("--init", help="start from this checkpoint's weights"); p.add_argument("--lr", type=float, default=1.); a = p.parse_args()
    global SLEEVES; SLEEVES = a.sleeves
    if a.art: ART.update(refs=np.load(Path(a.art) / "refs250.npy", mmap_mode="r"), rows=art_rows(a.art, a.calib_truth, a.leave_out), share=a.art_share); print(len(ART["rows"]), "cards of art for training", flush=True)
    a.out.mkdir(parents=True, exist_ok=True); torch.manual_seed(a.seed); net = Net(a.weights).to(a.device).to(memory_format=torch.channels_last); ck = a.out / "last.pt"; start = 0
    if a.init: net.load_state_dict(torch.load(a.init, map_location=a.device, weights_only=True)["net"])
    head = [v for k, v in net.named_parameters() if not k.startswith("b.")]; opt = torch.optim.AdamW([{"params": net.b.parameters(), "lr": 2.5e-4}, {"params": head, "lr": 2e-3}], weight_decay=1e-4); base = [g["lr"] * a.lr for g in opt.param_groups]
    if a.resume and ck.exists():
        s = torch.load(ck, map_location=a.device, weights_only=True); net.load_state_dict(s["net"]); opt.load_state_dict(s["opt"]); start = s["step"]
    dl = torch.utils.data.DataLoader(torch.utils.data.Subset(Set(a.steps * a.batch, a.seed), range(start * a.batch, a.steps * a.batch)), a.batch, num_workers=a.workers, persistent_workers=a.workers > 0, prefetch_factor=4 if a.workers else None)
    net.train(); t0 = time.time(); log = []
    for i, (x, q, y) in enumerate(dl, start):
        f = min(1, (i + 1) / 100) * (.02 + .98 * .5 * (1 + math.cos(math.pi * i / a.steps)))
        for g, b in zip(opt.param_groups, base): g["lr"] = b * f
        l, *_ = loss_of(net, x.to(a.device, memory_format=torch.channels_last), q.to(a.device), y.to(a.device)); opt.zero_grad(); l.backward(); nn.utils.clip_grad_norm_(net.parameters(), 5.); opt.step()
        if (i + 1) % 200 == 0 or i + 1 == a.steps:
            v = validate(net, a.device, 160); net.train(); log.append({"step": i + 1, "loss": round(l.item(), 3), "s": round(time.time() - t0), **v}); print(json.dumps(log[-1]), flush=True)
            torch.save({"net": net.state_dict(), "opt": opt.state_dict(), "step": i + 1}, ck)
    net.eval().cpu(); v = validate(net, "cpu")
    f = a.out / "detector.onnx"; exporter = os.environ.get("EXPORT_PYTHON", sys.executable); subprocess.run([exporter, str(Path(__file__).parent / "export_onnx.py"), str(ck), str(f)], check=True)
    h = lambda q: hashlib.sha256(Path(q).read_bytes()).hexdigest(); here = Path(__file__).parent
    (a.out / "detector.json").write_text(json.dumps({"name": "inkwell-corners", "training_data": "cards drawn by code; textures: fractal noise and scikit-image sample photos (CC0 / public domain): " + ", ".join(FREE) + (f"; plus {len(ART['rows'])} Lorcana cards ({a.art_share:.0%} of the cards), none used by calibration or test photos" if a.art else ""), "init_sha256": hashlib.sha256(Path(a.init).read_bytes()).hexdigest() if a.init else None, "backbone": "EfficientNet-Lite0 ImageNet, Apache-2.0", "input": [1, 3, IH, IW], "seed": a.seed, "steps": a.steps, "batch": a.batch,
        "params": sum(x.numel() for x in net.parameters()), "bytes": f.stat().st_size, "sha256": h(f), "backbone_sha256": h(a.weights), "code_sha256": {n: h(here / n) for n in ("train_detector.py", "synth.py")}, "held_out_drawn_cards": v, "log": log}, indent=1)); print(v)


if __name__ == "__main__":
    main()
