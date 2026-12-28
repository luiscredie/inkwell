"""python3 scanner-lab/test_collector.py: the cases the Swift version runs too."""
import json, unittest
from pathlib import Path
from collector import contradicts, decide, twins

F = Path(__file__).resolve().parents[1] / "scanner-native/Tests/InkwellScanCoreTests/Fixtures"


class T(unittest.TestCase):
    def test_decide(self):
        for c in json.loads((F / "collector.json").read_text()):
            with self.subTest(c): self.assertEqual(decide(c["texts"], c["group"]), c["want"])
    def test_twins_and_contradictions(self):
        P = json.loads((F / "printing.json").read_text())
        for g, w in P["twins"]:
            with self.subTest(g): self.assertEqual(twins(g), w)
        for t, i, w in P["contradicts"]:
            with self.subTest(t): self.assertEqual(contradicts(t, i), w)


if __name__ == "__main__":
    unittest.main()
