"""Offline preflight regression tests; no external dependencies."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ai_lab_offline_preflight import REQUIRED, atomic_json, inspect


class PreflightTests(unittest.TestCase):
    def test_empty_directory_is_not_ready(self):
        with tempfile.TemporaryDirectory() as folder:
            report = inspect(folder)
            self.assertFalse(report["ready_for_review"])
            self.assertIn("engine_bundle", report["missing"])
            self.assertEqual(report["source"], "local_preflight")

    def test_prepared_directory_and_hash(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for name in REQUIRED:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("test fixture")
            engine = root / ".sparring-rules/dist/index.mjs"
            engine.parent.mkdir(parents=True)
            engine.write_text("engine fixture")
            (root / "tools/ai_lab_engine_probe.mjs").write_text("// fixture")
            from subprocess import CompletedProcess
            fake = CompletedProcess(["node"], 0, stdout=json.dumps({"ready": True}), stderr="")
            with patch("ai_lab_offline_preflight.shutil.which", return_value="/usr/bin/node"):
                with patch("ai_lab_offline_preflight.subprocess.run", return_value=fake):
                    report = inspect(root)
            self.assertTrue(report["ready_for_review"])
            self.assertEqual(len(report["engine"]["sha256"]), 64)
            self.assertTrue(all(v["exists"] for v in report["files"].values()))

    def test_explicit_missing_engine_does_not_silently_fallback(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            existing = root / ".sparring-rules/dist/index.mjs"
            existing.parent.mkdir(parents=True)
            existing.write_text("engine")
            report = inspect(root, "missing/engine.mjs")
            self.assertIsNone(report["engine"])
            self.assertIn("engine_bundle", report["missing"])

    def test_atomic_json(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "nested" / "report.json"
            atomic_json(target, {"ready": False})
            self.assertEqual(json.loads(target.read_text()), {"ready": False})


if __name__ == "__main__":
    unittest.main()
