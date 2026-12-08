"""Offline tests; no Chrome, upstream network or GitHub credentials needed."""
import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from ligalorcana_health import evaluate

NOW = datetime(2026, 12, 8, 12, 0, tzinfo=timezone.utc)


class HealthTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)

    def snapshot(self, dt, *, count=2, schema="inkwell-ligalorcana-local-v1", total=None):
        p = self.root / ("coleta_" + dt.strftime("%Y-%m-%dT%H-%M-%S-000Z") + ".json")
        rows = [{"idcard": i} for i in range(count)]
        p.write_text(json.dumps({"schema": schema, "exported_at": dt.isoformat(),
                                 "total": count if total is None else total,
                                 "editionAudit": {"LOR14": {"queued_urls": 2, "captured_urls": 2}},
                                 "records": rows}), encoding="utf-8")
        return p

    def test_missing(self):
        self.assertEqual(evaluate(self.root, NOW)["status"], "missing")

    def test_fresh_and_exact_deadline(self):
        self.snapshot(NOW - timedelta(hours=24))
        report = evaluate(self.root, NOW)
        self.assertEqual(report["status"], "fresh")
        self.assertEqual(report["total"], 2)
        self.assertEqual(report["completed_editions"], 1)

    def test_stale(self):
        self.snapshot(NOW - timedelta(hours=25))
        report = evaluate(self.root, NOW)
        self.assertEqual(report["status"], "stale")
        self.assertEqual(report["age_hours"], 25)

    def test_latest_lexicographically_not_stale_older(self):
        self.snapshot(NOW - timedelta(days=5))
        newer = self.snapshot(NOW - timedelta(hours=1))
        self.assertEqual(evaluate(self.root, NOW)["snapshot"], newer.name)
        self.assertEqual(evaluate(self.root, NOW)["status"], "fresh")

    def test_reject_count_mismatch(self):
        self.snapshot(NOW, total=3)
        self.assertEqual(evaluate(self.root, NOW)["status"], "invalid")

    def test_reject_empty_and_schema(self):
        self.snapshot(NOW, count=0)
        self.assertEqual(evaluate(self.root, NOW)["status"], "invalid")
        for item in self.root.glob("*.json"): item.unlink()
        self.snapshot(NOW, schema="different")
        self.assertEqual(evaluate(self.root, NOW)["status"], "invalid")

    def test_future_timestamp(self):
        self.snapshot(NOW + timedelta(hours=1))
        self.assertEqual(evaluate(self.root, NOW)["status"], "invalid")

    def test_error_without_leaking_records(self):
        self.snapshot(NOW - timedelta(hours=50))
        report = evaluate(self.root, NOW)
        self.assertNotIn("records", report)

    def test_threshold_validation(self):
        with self.assertRaises(ValueError):
            evaluate(self.root, NOW, 0)


if __name__ == "__main__":
    unittest.main()
