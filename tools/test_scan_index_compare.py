import json, tempfile, unittest
from pathlib import Path
from tools.scan_index_compare import compare


def index(d, rows):
    p = Path(tempfile.mkdtemp(dir=d))
    (p / "scan-index.json").write_text(json.dumps({"dims": 3, "ids": [i for i, _ in rows]}))
    (p / "scan-index.bin").write_bytes(b"".join(bytes(x & 255 for x in v) for _, v in rows))
    return p


class T(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory(); self.addCleanup(self.t.cleanup)
        self.old = index(self.t.name, [("A", (1, 2, -3)), ("B", (9, 0, 0))])

    def test_added_only_even_when_moved(self):
        r = compare(self.old, index(self.t.name, [("B", (9, 0, 0)), ("C", (2, 4, -6)), ("A", (1, 2, -3))]))
        self.assertTrue(r["ok"]); self.assertEqual(r["added"], ["C"]); self.assertEqual(r["identical"], 2)
        self.assertFalse(r["order_preserved"]); self.assertEqual(r["new_near_existing"]["C"][0]["id"], "A")

    def test_changed_lost_and_duplicated_fail(self):
        self.assertEqual(compare(self.old, index(self.t.name, [("A", (1, 2, -4)), ("B", (9, 0, 0))]))["changed"], ["A"])
        self.assertEqual(compare(self.old, index(self.t.name, [("A", (1, 2, -3))]))["lost"], ["B"])
        r = compare(self.old, index(self.t.name, [("A", (1, 2, -3)), ("B", (9, 0, 0)), ("B", (9, 0, 0))]))
        self.assertFalse(r["ok"]); self.assertEqual(r["duplicated"], ["B"])


if __name__ == "__main__":
    unittest.main()
