#!/usr/bin/env python3
"""References for every engine, all made from the Inkwell's own card images: refs250.npy (250 × 350 RGB) and, when a
CollectorVision checkout is given, Milo embeddings (AGPL-3.0: measured only, never shipped).
    python3 scanner-lab/refs.py CACHE [--milo path/to/milo.onnx]"""
import argparse, json
from pathlib import Path
import cv2, numpy as np
from common import W, H, image_files, index, load_rgb

MEAN, STD = np.float32([.485, .456, .406]), np.float32([.229, .224, .225])
def milo_input(rgb):
    return ((cv2.resize(rgb, (448, 448), interpolation=cv2.INTER_AREA if rgb.shape[1] > 448 else cv2.INTER_LINEAR) / np.float32(255) - MEAN) / STD).transpose(2, 0, 1)[None]

if __name__ == "__main__":
    p = argparse.ArgumentParser(); p.add_argument("cache", type=Path); p.add_argument("--milo"); a = p.parse_args(); a.cache.mkdir(parents=True, exist_ok=True)
    ids, _ = index(); f = image_files(); out = np.lib.format.open_memmap(a.cache / "refs250.npy", "w+", np.uint8, (len(ids), H, W, 3)); em = []
    if a.milo:
        import onnxruntime as ort
        o = ort.SessionOptions(); o.intra_op_num_threads = 2; s = ort.InferenceSession(a.milo, o)
    for k, i in enumerate(ids):
        im = load_rgb(f[i]); out[k] = cv2.resize(im, (W, H), interpolation=cv2.INTER_AREA)
        if a.milo:
            e = s.run(None, {"image": milo_input(im)})[0].ravel(); em.append(e / np.linalg.norm(e))
    out.flush(); (a.cache / "ids.json").write_text(json.dumps(ids))
    if a.milo:
        np.save(a.cache / "milo.npy", np.float32(em))
