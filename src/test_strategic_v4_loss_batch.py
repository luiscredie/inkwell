import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import strategic_v4_sparring_loss_batch as batch


class LossBatchTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.folder = root / "perdas"
        self.cache = root / "cache"
        self.folder.mkdir()
        self.cache.mkdir()
        self.engine = root / "engine.mjs"
        self.engine.write_text("engine-A")
        self.reviewer = root / "strategic_v4_sparring_lab.mjs"
        for module in ("lab", "policy", "defense"):
            (root / f"strategic_v4_sparring_{module}.mjs").write_text(module)
        self.env = {"INKWELL_SPAR_ENGINE": str(self.engine)}
        self.key = hashlib.sha256(b"test").hexdigest() + ".json"
        (self.folder / self.key).write_bytes(b"test")

    def run_batch(self):
        return batch.review_batch(self.folder, self.cache, "node", self.reviewer, self.env)[0]

    def response(self, status, reproduced=True, branches=None):
        review = {"checkpoint": self.key, "status": status, "reproduced": reproduced,
                  "branches": branches or []}
        return subprocess.CompletedProcess([], 0, stdout=json.dumps(review))

    def test_legacy_inconclusive_and_versioned_inconclusive_each_execute_fresh(self):
        (self.cache / self.key).write_text(self.response("inconclusive").stdout)
        loss = [{"prefix": [{"answer": "x"}], "result": {"winner": 1, "executed": [["a"]]}}]
        with patch.object(batch.subprocess, "run", return_value=self.response("inconclusive", branches=loss)) as run:
            first, second = self.run_batch(), self.run_batch()
        self.assertEqual(run.call_count, 2)
        self.assertEqual(first["origem"], "executada")
        self.assertEqual(second["ramos"], 1)
        self.assertNotEqual(first["evidencia"], second["evidencia"])
        self.assertEqual(json.loads((self.folder / first["evidencia"]).read_text())["branches"], loss)

    def test_conclusive_can_be_cached_only_for_actual_engine_and_policy(self):
        win = [{"prefix": [{"answer": "x"}], "result": {"winner": 2, "executed": [["a"]]}}]
        answer = self.response("own_win", branches=win)
        with patch.object(batch.subprocess, "run", return_value=answer) as run:
            self.assertEqual(self.run_batch()["origem"], "executada")
            self.assertEqual(self.run_batch()["origem"], "memoria")
            self.engine.write_text("engine-B")
            self.assertEqual(self.run_batch()["origem"], "executada")
            self.reviewer.with_name("strategic_v4_sparring_policy.mjs").write_text("policy-B")
            self.assertEqual(self.run_batch()["origem"], "executada")
        self.assertEqual(run.call_count, 3)

    def test_no_comparison_for_empty_search_mismatch_or_unproven_positive(self):
        for status, reproduced, expected in [("inconclusive", True, "inconclusive"),
                                              ("replay_mismatch", False, "replay_mismatch"),
                                              ("survived_reply", True, "erro_revisao")]:
            with self.subTest(status=status), patch.object(batch.subprocess, "run",
                    return_value=self.response(status, reproduced=reproduced)):
                record = self.run_batch()
                self.assertEqual((record["origem"], record["status"]), ("tentada", expected))

    def test_wrong_checkpoint_or_unavailable_engine_does_not_claim_review(self):
        (self.folder / self.key).write_bytes(b"wrong checkpoint")
        with patch.object(batch.subprocess, "run") as run:
            self.assertEqual(self.run_batch()["status"], "checkpoint_invalido")
            self.engine.unlink()
            self.assertEqual(self.run_batch()["status"], "revisor_indisponivel")
            run.assert_not_called()
