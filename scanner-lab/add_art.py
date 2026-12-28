#!/usr/bin/env python3
"""A second picture of a card the index already has (another art under the same id): one more row, same id, same group.
Only the two int8 prints are kept, never the picture.
    python3 scanner-lab/add_art.py card-index.bin LOR14-M01 straightened.png [more.png ...]     (the card alone, edge to edge; several are averaged)"""
import json, struct, sys
from pathlib import Path
import cv2, numpy as np
from recog import Local, Print
f, cid, pics = Path(sys.argv[1]), sys.argv[2], sys.argv[3:]
b = f.read_bytes(); v, n, a, c = struct.unpack("<4I", b[4:20]); assert b[:4] == b"INKS" and v == 1
A = np.frombuffer(b, np.int8, n * a, 20).reshape(n, a); B = np.frombuffer(b, np.int8, n * c, 20 + n * a).reshape(n, c); m = json.loads(b[20 + n * (a + c):])
im = np.mean([cv2.resize(cv2.imread(p)[:, :, ::-1], (250, 350), interpolation=cv2.INTER_AREA).astype(np.float32) for p in pics], 0).round().astype(np.uint8)[None]
q, l = Print(im, "card").q.astype(np.int8), Local(im).q.astype(np.int8); assert q.shape == (1, a) and l.shape == (1, c)
m["groups"].append(m["groups"][m["ids"].index(cid)]); m["ids"].append(cid)
f.write_bytes(b"INKS" + struct.pack("<4I", 1, n + 1, a, c) + np.vstack([A, q]).tobytes() + np.vstack([B, l]).tobytes() + json.dumps(m, separators=(",", ":")).encode()); print(cid, "rows", n, "->", n + 1)
