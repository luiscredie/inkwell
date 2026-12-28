#!/usr/bin/env python3
"""Detector checkpoint -> Core ML, in the precisions to be compared.   python3 scanner-lab/convert_coreml.py last.pt OUT_DIR
Float32, Float16 and 8-bit weights. Size is known here; accuracy and speed only where Core ML runs (the macOS job, the phone)."""
import sys, json
from pathlib import Path
import numpy as np, torch, coremltools as ct, coremltools.optimize.coreml as cto
from train_detector import IH, IW, Net

net = Net().eval(); net.load_state_dict(torch.load(sys.argv[1], map_location="cpu", weights_only=True)["net"]); out = Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
class Out(torch.nn.Module):
    def __init__(s): super().__init__(); s.n = net
    def forward(s, image): q, p, _ = s.n(image); return q.reshape(8), p
tr = torch.jit.trace(Out().eval(), torch.rand(1, 3, IH, IW) * 255); size = lambda p: sum(f.stat().st_size for f in p.rglob("*") if f.is_file()); rep = {}
for name, prec in (("InkwellCorners-f32", ct.precision.FLOAT32), ("InkwellCorners", ct.precision.FLOAT16)):
    m = ct.convert(tr, inputs=[ct.TensorType("image", (1, 3, IH, IW), dtype=np.float32)], outputs=[ct.TensorType("corners", dtype=np.float32), ct.TensorType("presence", dtype=np.float32)], compute_precision=prec, minimum_deployment_target=ct.target.iOS15, convert_to="mlprogram")
    m.author = "Inkwell"; m.license = "Backbone: EfficientNet-Lite0, Apache-2.0. Trained on code-drawn cards."; m.short_description = "Card corners (TL TR BR BL, 0..1) and presence logit."; m.save(str(out / f"{name}.mlpackage")); rep[name] = size(out / f"{name}.mlpackage")
q = cto.linear_quantize_weights(m, cto.OptimizationConfig(cto.OpLinearQuantizerConfig(mode="linear_symmetric", weight_threshold=512))); q.save(str(out / "InkwellCorners-w8.mlpackage")); rep["InkwellCorners-w8"] = size(out / "InkwellCorners-w8.mlpackage"); print(json.dumps(rep))
