"""Offline safety checks for cached inconclusive review selection.

Run: python3 -m unittest tools/test_strategic_v4_review_audit.py -v
"""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from strategic_v4_review_audit import audit


class AuditTests(unittest.TestCase):
    def test_isolated_rerun_does_not_modify_cache(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            checkpoints = root / "checkpoints"
            cache = root / "cache"
            checkpoints.mkdir()
            cache.mkdir()
            data = b'{"origin":"synthetic-benchmark"}'
            key = hashlib.sha256(data).hexdigest() + ".json"
            (checkpoints / key).write_bytes(data)
            cached = {"checkpoint": key, "reproduced": True, "status": "inconclusive"}
            (cache / key).write_text(json.dumps(cached))
            reviewer = root / "reviewer.mjs"
            reviewer.touch()
            output = root / "result.json"
            with patch.dict("os.environ", {"INKWELL_SPAR_ENGINE": str(root / "engine.mjs")}):
                with patch("strategic_v4_review_audit.review_batch") as batch:
                    batch.return_value = [{"checkpoint": key, "origem": "executada", "status": "inconclusive"}]
                    def fake_review(folder, fresh_cache, node, reviewer, env):
                        fresh_cache.mkdir(parents=True, exist_ok=True)
                        (fresh_cache / key).write_text(json.dumps({**cached, "cutoff": "branches", "branches": [{"n": 1}]}))
                        return batch.return_value
                    batch.side_effect = fake_review
                    result = audit(checkpoints, cache, "node", reviewer, output, 4)
            self.assertEqual(result["cached_inconclusive_selected"], 1)
            self.assertEqual(result["fresh_executed"], 1)
            self.assertEqual(result["classified"], 1)
            self.assertEqual(result["category_counts"], {"inconclusive_branch_budget": 1})
            self.assertTrue(result["complete"])
            self.assertEqual(json.loads((cache / key).read_text()), cached)
            self.assertTrue(output.is_file())

    def test_empty_cache_selects_nothing(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            checkpoints, cache = root / "checkpoints", root / "cache"
            checkpoints.mkdir()
            cache.mkdir()
            reviewer = root / "reviewer.mjs"
            reviewer.touch()
            with patch.dict("os.environ", {"INKWELL_SPAR_ENGINE": "engine.mjs"}):
                result = audit(checkpoints, cache, "node", reviewer, root / "result.json", 4)
            self.assertEqual(result["cached_inconclusive_selected"], 0)
            self.assertEqual(result["fresh_executed"], 0)


if __name__ == "__main__":
    unittest.main()
