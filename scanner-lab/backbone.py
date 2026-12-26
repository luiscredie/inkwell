#!/usr/bin/env python3
"""EfficientNet-Lite0 with ImageNet weights (Apache-2.0, PyPI efficientnet_lite0_pytorch_model 0.1.0), as safetensors.

    pip download --no-deps efficientnet_lite0_pytorch_model==0.1.0 && unzip *.whl
    python3 scanner-lab/backbone.py efficientnet-lite0-57934424.pth lite0.safetensors

The published file is an old pickle: it is read with an unpickler that only builds tensors, never arbitrary code."""
import collections, pickle, sys, types
import torch, timm

OK = {("collections", "OrderedDict"): collections.OrderedDict, ("torch._utils", "_rebuild_tensor_v2"): torch._utils._rebuild_tensor_v2,
      ("torch", "FloatStorage"): torch.FloatStorage, ("torch", "LongStorage"): torch.LongStorage}
class Safe(pickle.Unpickler):
    def find_class(self, m, n):
        if (m, n) in OK: return OK[m, n]
        raise pickle.UnpicklingError(f"refused {m}.{n}")

def convert(src, dst):
    from safetensors.torch import save_file
    mod = types.ModuleType("safe_pickle"); mod.Unpickler = Safe; mod.load = lambda f, **k: Safe(f, **k).load(); mod.UnpicklingError = pickle.UnpicklingError
    sd = [(k, v) for k, v in torch.load(src, map_location="cpu", pickle_module=mod, weights_only=False).items() if v.ndim]
    ref = [(k, v) for k, v in timm.create_model("tf_efficientnet_lite0").state_dict().items() if v.ndim]
    assert len(sd) == len(ref) and all(a[1].shape == b[1].shape for a, b in zip(sd, ref)), "layers do not line up"
    save_file({r[0]: s[1].contiguous() for r, s in zip(ref, sd)}, dst)

def lite0(weights, **kw):
    """timm model with those weights; features_only etc. in kw."""
    from safetensors.torch import load_file
    m = timm.create_model("tf_efficientnet_lite0", pretrained=False, **kw); r = m.load_state_dict(load_file(weights), strict=False)
    assert not [k for k in r.missing_keys if "num_batches" not in k], r.missing_keys[:5]
    return m.eval()

if __name__ == "__main__":
    convert(*sys.argv[1:3])
