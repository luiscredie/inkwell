#!/usr/bin/env python3
"""Detector checkpoint -> detector.onnx (opset 17). Needs torch < 2.9 (the converter used here), like convert_coreml.py.
    python3 scanner-lab/export_onnx.py last.pt detector.onnx"""
import sys, torch
from train_detector import IH, IW, Net
net = Net().eval(); net.load_state_dict(torch.load(sys.argv[1], map_location="cpu", weights_only=True)["net"])
class Out(torch.nn.Module):
    def __init__(s): super().__init__(); s.n = net
    def forward(s, image): q, p, _ = s.n(image); return q, p
torch.onnx.export(Out().eval(), torch.rand(1, 3, IH, IW) * 255, sys.argv[2], input_names=["image"], output_names=["corners", "presence"], opset_version=17, dynamo=False)
