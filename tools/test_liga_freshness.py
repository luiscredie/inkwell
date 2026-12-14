import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import liga_freshness as F  # noqa: E402

NOW = datetime(2026, 12, 14, 12, 0, tzinfo=timezone.utc)


class Freshness(unittest.TestCase):
    def test_recent_collection_is_fine(self):
        stale, msg = F.check({"ligalorcana_last_valid_at": {"A": {"normal": "2026-12-14T03:00:00Z"}, "B": {"foil": "2026-11-01T00:00:00Z"}}}, NOW, 36)
        self.assertFalse(stale)
        self.assertIn("há 9 h", msg)

    def test_old_collection_is_stale(self):
        stale, msg = F.check({"ligalorcana_last_valid_at": {"A": {"normal": "2026-12-12T03:00:00+00:00"}}}, NOW, 36)
        self.assertTrue(stale)
        self.assertIn("limite 36 h", msg)

    def test_no_dates_is_stale_and_bad_dates_are_ignored(self):
        self.assertTrue(F.check({}, NOW, 36)[0])
        self.assertTrue(F.check({"ligalorcana_last_valid_at": {"A": {"normal": "ontem"}}}, NOW, 36)[0])


if __name__ == "__main__":
    unittest.main()
