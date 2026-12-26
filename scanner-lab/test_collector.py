"""python3 scanner-lab/test_collector.py: the cases the Swift version runs too."""
import json, unittest
from pathlib import Path
from collector import decide

CASES = Path(__file__).resolve().parents[1] / "scanner-native/Tests/InkwellScanCoreTests/Fixtures/collector.json"


class T(unittest.TestCase):
    def test_cases(self):
        for c in json.loads(CASES.read_text()):
            with self.subTest(c): self.assertEqual(decide(c["texts"], c["group"]), c["want"])


if __name__ == "__main__":
    unittest.main()
