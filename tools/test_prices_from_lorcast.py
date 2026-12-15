"""load_set asks Lorcast again when the answer is cut short (the 14-15/11/2026 daily-price failures)."""
import http.client
import io
import json
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import prices_from_lorcast as P  # noqa: E402


class _Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class _Cut:
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self):
        raise http.client.IncompleteRead(b"[{", 10)


def _ok(cards):
    return _Resp(json.dumps(cards).encode("utf-8"))


class LoadSetRetry(unittest.TestCase):
    def setUp(self):
        self.sleep = mock.patch.object(P.time, "sleep").start()
        self.addCleanup(mock.patch.stopall)

    def test_answer_cut_short_is_asked_again(self):
        with mock.patch.object(P.urllib.request, "urlopen", side_effect=[_Cut(), _ok([{"name": "Elsa"}])]) as u:
            self.assertEqual(P.load_set("1", None), [{"name": "Elsa"}])
            self.assertEqual(u.call_count, 2)

    def test_dropped_connection_and_5xx_are_asked_again(self):
        err = urllib.error.HTTPError("u", 503, "busy", None, None)
        with mock.patch.object(P.urllib.request, "urlopen", side_effect=[urllib.error.URLError("reset"), err, _ok([])]) as u:
            self.assertEqual(P.load_set("2", None), [])
            self.assertEqual(u.call_count, 3)

    def test_gives_up_after_the_last_try_without_writing_anything(self):
        with mock.patch.object(P.urllib.request, "urlopen", side_effect=[_Cut() for _ in range(P.RETRIES)]) as u:
            with self.assertRaises(RuntimeError):
                P.load_set("3", None)
            self.assertEqual(u.call_count, P.RETRIES)

    def test_a_404_is_not_retried(self):
        err = urllib.error.HTTPError("u", 404, "no such set", None, None)
        with mock.patch.object(P.urllib.request, "urlopen", side_effect=[err]) as u:
            with self.assertRaises(urllib.error.HTTPError):
                P.load_set("zz", None)
            self.assertEqual(u.call_count, 1)

    def test_saved_folder_does_not_touch_the_network(self):
        with mock.patch.object(P.urllib.request, "urlopen") as u:
            self.assertEqual(P.load_set("1", Path("/nonexistent-folder")), [])
            u.assert_not_called()


if __name__ == "__main__":
    unittest.main()


class LigaAlwaysPreferred(unittest.TestCase):
    """Policy of 09/12/2026: an old Liga price beats a fresh TCGplayer one; TCGplayer only where Liga is missing or zero."""

    def run_main(self, liga, ages):
        import tempfile
        cards = json.loads((P.ROOT / "site" / "data" / "cards.json").read_text(encoding="utf-8-sig"))["cards"]
        code = P.SETS[0]
        lor = [c for c in cards if P.card_id(code, str(c.get("card_number") or "")) == c["card_id"]][:3]
        self.ids = [c["card_id"] for c in lor]
        api = [{"collector_number": str(c["card_number"]), "name": c["name_en"].split(" - ")[0],
                "version": c["name_en"].split(" - ", 1)[1] if " - " in c["name_en"] else None,
                "prices": {"usd": "2.00", "usd_foil": "4.00"}} for c in lor]
        with tempfile.TemporaryDirectory() as d:
            pf = Path(d) / "prices.json"
            pf.write_text(json.dumps({"prices": {}, "liga_prices": liga(self.ids), "ligalorcana_last_valid_at": ages(self.ids)}), encoding="utf-8")
            with mock.patch.object(P, "PRICES", pf), mock.patch.object(P, "MIN_TCG", 1), \
                    mock.patch.object(P, "LIGA_MAP", getattr(self, "liga_map", Path(d) / "no-map.json")), \
                    mock.patch.object(P, "load_set", lambda c, i: api if c == code else []), \
                    mock.patch.object(sys, "argv", ["x", "--rate", "5"]):
                P.main()
            return json.loads(pf.read_text(encoding="utf-8"))

    def test_aug_liga_collection_fills_what_the_daily_one_lacks(self):
        old = "2026-10-01T10:00:00Z"
        cards = json.loads((P.ROOT / "site" / "data" / "cards.json").read_text(encoding="utf-8-sig"))["cards"]
        a, b, c = [x["card_id"] for x in cards if P.card_id(P.SETS[0], str(x.get("card_number") or "")) == x["card_id"]][:3]
        arch = {"prices": {
            a: {"printings": [{"database_id": a, "match_status": "matched", "checked_at": "2026-08-15T18:00:00Z",
                               "normal": {"low": 1, "average": 2, "high": 3}, "foil": {"low": 7, "average": 8, "high": 9}}]},
            b: {"printings": [{"database_id": b, "match_status": "matched", "checked_at": "2026-08-15T18:00:00Z",
                               "normal": {"low": 0, "average": 2, "high": 3}}]},
            c: {"printings": [{"database_id": "OTHER-1", "match_status": "matched", "normal": {"low": 5, "average": 5, "high": 5}}]}}}
        with tempfile.TemporaryDirectory() as d:
            mf = Path(d) / "map.json"; mf.write_text(json.dumps(arch), encoding="utf-8")
            self.liga_map = mf
            try:
                out = self.run_main(lambda i: {i[0]: {"n": 30, "nl": 25, "nh": 40}}, lambda i: {i[0]: {"normal": old}})
            finally:
                del self.liga_map
        pa = out["prices"][self.ids[0]]
        self.assertEqual((pa["nl"], pa["fl"]), (25, 7))         # daily Liga normal kept; Aug Liga foil before TCGplayer
        # 15/12/2026: a card with no Liga price at all is "N/A" (out of prices), TCGplayer kept apart as a reference
        self.assertNotIn(self.ids[1], out["prices"])             # Aug Liga with a zero: no Liga price
        self.assertNotIn(self.ids[2], out["prices"])             # another printing's price is never used
        self.assertEqual(out["tcg_prices"][self.ids[2]]["nl"], 10.0)
        self.assertEqual(out["liga_archive_prices"], {a: {"fl": 7, "f": 8, "fh": 9}})
        self.assertEqual(out["liga_archive_at"], {a: {"foil": "2026-08-15T18:00:00Z"}})
        self.assertEqual(out["sources"]["ligalorcana_archive_finishes"], 1)
        self.assertEqual(out["liga_prices"][a], {"n": 30, "nl": 25, "nh": 40})   # the collector's data untouched

    def test_old_liga_wins_zero_or_missing_falls_back(self):
        old = "2026-10-01T10:00:00Z"
        out = self.run_main(
            lambda i: {i[0]: {"n": 30, "nl": 25, "nh": 40, "f": 0, "fl": 0, "fh": 0},
                       i[1]: {"n": 12, "nl": 11, "nh": 13}},
            lambda i: {i[0]: {"normal": old, "foil": old}, i[1]: {"normal": old}})
        a, b = (out["prices"][x] for x in self.ids[:2])
        c = out["tcg_prices"][self.ids[2]]                      # 15/12/2026: no Liga at all -> "N/A", TCGplayer only as a reference
        self.assertNotIn(self.ids[2], out["prices"])
        # 14/12/2026: a card the Liga prices keeps no TCGplayer foil (the page values a foil at the Liga normal, "estimado")
        self.assertEqual((a["nl"], a.get("fl")), (25, None))   # Liga normal 2 months old kept; Liga foil zero -> no TCGplayer foil
        self.assertEqual((b["nl"], b.get("fl")), (11, None))   # no Liga foil -> no TCGplayer foil
        self.assertEqual((c["nl"], c["fl"]), (10.0, 20.0))    # kept in tcg_prices
        self.assertEqual(out["sources"]["ligalorcana_active"], 0)
        self.assertEqual(out["sources"]["ligalorcana_used"], 2)


class LigaOnlyFoils(unittest.TestCase):
    def test_tcg_foil_dropped_when_liga_prices_the_card(self):
        combined = {"P1": {"nl": 20.0, "n": 20.0, "nh": 20.0, "fl": 3.45, "f": 3.45, "fh": 3.45},   # promo: Liga normal only
                    "R1": {"nl": 5.0, "n": 5.0, "nh": 5.0, "fl": 30.0, "f": 30.0, "fh": 30.0},       # Liga has its foil
                    "T1": {"nl": 1.0, "n": 1.0, "nh": 1.0, "fl": 2.0, "f": 2.0, "fh": 2.0},          # Liga doesn't have it
                    "A1": {"nl": 9.0, "n": 9.0, "nh": 9.0, "fl": 4.0, "f": 4.0, "fh": 4.0}}          # Aug Liga normal only
        liga = {"P1": {"nl": 20.0, "n": 20.0, "nh": 20.0}, "R1": {"nl": 5.0, "n": 5.0, "nh": 5.0, "fl": 30.0, "f": 30.0, "fh": 30.0}}
        arch = {"A1": {"nl": 9.0, "n": 9.0, "nh": 9.0}}
        self.assertEqual(P.liga_only_foils(combined, liga, arch), 2)
        self.assertEqual(combined["P1"], {"nl": 20.0, "n": 20.0, "nh": 20.0})
        self.assertEqual(combined["A1"], {"nl": 9.0, "n": 9.0, "nh": 9.0})
        self.assertEqual(combined["R1"]["fl"], 30.0)
        self.assertEqual(combined["T1"]["fl"], 2.0)


class TcgOnlyCards(unittest.TestCase):
    def test_card_with_no_liga_price_leaves_prices(self):
        combined = {"L1": {"nl": 5.0, "n": 5.0}, "A1": {"nl": 9.0, "n": 9.0}, "T1": {"nl": 1.0, "n": 1.0}, "Z1": {"nl": 3.0, "n": 3.0}}
        liga = {"L1": {"nl": 5.0, "n": 5.0, "nh": 5.0}, "Z1": {"nl": 0, "n": 0, "nh": 0}}   # Z1: a zero Liga price is no price
        arch = {"A1": {"nl": 9.0, "n": 9.0, "nh": 9.0}}
        self.assertEqual(P.drop_tcg_only(combined, liga, arch), 2)
        self.assertEqual(sorted(combined), ["A1", "L1"])
