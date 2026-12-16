import json
from pathlib import Path
import tempfile
import unittest

from rollback import FILES, rehearse, restore


class RollbackTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.live, self.backup = root/"live", root/"backup"
        self.live.mkdir(); self.backup.mkdir()
        for name in FILES:
            (self.backup/name).write_text(name + " old")
            (self.live/name).write_text(name + " new")
        (self.backup/"paths.json").write_text(json.dumps({n: str(self.live/n) for n in FILES}))

    def tearDown(self):
        self.tmp.cleanup()

    def test_rehearsal_does_not_touch_live(self):
        result = rehearse(self.backup)
        self.assertEqual(result["status"], "PASS")
        self.assertEqual((self.live/"entry.py").read_text(), "entry.py new")

    def test_restore_replaces_live(self):
        result = restore(self.backup)
        self.assertTrue(all(r["live_matches_backup"] for r in result["files"].values()))

    def test_incomplete_paths_rejected(self):
        (self.backup/"paths.json").write_text(json.dumps({"config.json": "x"}))
        with self.assertRaises(ValueError):
            rehearse(self.backup)


if __name__ == "__main__":
    unittest.main()
