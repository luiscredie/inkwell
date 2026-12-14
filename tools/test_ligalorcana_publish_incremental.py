"""Fast isolated safety regression tests for LigaLorcana incremental publication."""
import json
import tempfile
import unittest
from pathlib import Path

from ligalorcana_publish_incremental import apply, completed_editions, valid_finish


def dump(path, obj):
    path.write_text(json.dumps(obj), encoding="utf-8")


def rec(code, number, name, normal=(100, 200, 300), foil=(50, 80, 100)):
    row = {"code": code, "num": str(number), "edition_id": "16",
           "idcard": str(number), "name": name,
           "captured_at": "2026-11-18T23:00:00Z"}
    for finish, data in (("normal", normal), ("foil", foil)):
        row[finish + "_status"] = "ok" if data else "missing"
        if data:
            for suffix, value in zip(("min", "med", "max"), data):
                row[finish + "_" + suffix + "_centavos"] = value
    return row


class PublishSafetyTest(unittest.TestCase):
    def test_complete_requires_count_and_no_failures(self):
        base = {"records": [rec("LOR10", 1, "Card A")],
                "editionAudit": {"LOR10": {"queued_urls": 1, "captured_urls": 1, "failed_urls": 0}}}
        accepted, excluded = completed_editions(base)
        self.assertIn("LOR10", accepted)
        base["editionAudit"]["LOR10"]["failed_urls"] = 1
        accepted, excluded = completed_editions(base)
        self.assertNotIn("LOR10", accepted)
        self.assertIn("LOR10", excluded)

    def test_large_edition_missing_one_accounted_card_is_published(self):
        rows = [rec("LOR2", n, "Card %d" % n) for n in range(1, 223)]
        snap = {"records": rows, "pending": [{"edition": "LOR2", "url": "u-34"}],
                "editionAudit": {"LOR2": {"queued_urls": 223, "captured_urls": 222, "failed_urls": 1, "skipped_urls": 0}}}
        partial = {}
        accepted, excluded = completed_editions(snap, partial)
        self.assertEqual(len(accepted["LOR2"]), 222)
        self.assertEqual(partial["LOR2"]["missing"], 1)
        self.assertEqual(partial["LOR2"]["pending_urls"], ["u-34"])
        # a missing card the collector did not report: never
        snap["editionAudit"]["LOR2"]["failed_urls"] = 0
        accepted, excluded = completed_editions(snap)
        self.assertIn("LOR2", excluded)
        # more than 1% missing: never
        snap["editionAudit"]["LOR2"].update(queued_urls=226, failed_urls=4)
        snap["pending"] = []
        accepted, excluded = completed_editions(snap)
        self.assertIn("LOR2", excluded)

    def test_small_edition_never_partial(self):
        rows = [rec("Q1", n, "Card %d" % n) for n in range(1, 39)]
        snap = {"records": rows, "pending": [],
                "editionAudit": {"Q1": {"queued_urls": 39, "captured_urls": 38, "failed_urls": 1}}}
        accepted, excluded = completed_editions(snap)
        self.assertIn("Q1", excluded)

    def test_reused_numbers_are_left_out_and_the_rest_published(self):
        rows = [rec("Q2", n, "Card %d" % n) for n in range(1, 41)]
        a, b = rec("Q2", 223, "Bolt - Superdog"), rec("Q2", 223, "Goofy - Groundbreaking Chef")
        b["idcard"] = str(b.get("idcard", "")) + "9"
        rows += [a, b]
        snap = {"records": rows, "pending": [],
                "editionAudit": {"Q2": {"queued_urls": 42, "captured_urls": 42, "failed_urls": 0}}}
        partial = {}
        accepted, excluded = completed_editions(snap, partial)
        self.assertEqual(len(accepted["Q2"]), 40)
        self.assertEqual(partial["Q2"]["left_out_numbers"], ["223"])

    def test_average_above_maximum_is_valid(self):
        row = rec("LOR10", 1, "Card A", normal=(89099, 98250, 97500))
        row["normal_status"] = "invalid_order"  # legacy collector
        values = valid_finish(row, "normal")
        self.assertEqual(values, {"nl": 890.99, "n": 982.5, "nh": 975.0})
        row["normal_status"] = "ok"  # corrected collector
        self.assertEqual(valid_finish(row, "normal"), values)

    def test_legacy_13_14_may_publish_only_exact_audited_snapshot(self):
        all_rows = []
        audits = {}
        for code, expected, edition_id in (("LOR13", 261, "19"), ("LOR14", 254, "9")):
            rows = []
            for index in range(1, expected + 1):
                row = rec(code, index, f"Card {index}")
                row["edition_id"] = edition_id
                row["idkey"] = f"{edition_id}_{index}"
                row["url"] = (f"https://www.ligalorcana.com.br/?view=cards/card"
                              f"&card=Card%20{index}&ed={code}&num={index}")
                rows.append(row)
            all_rows.extend(rows)
            audits[code] = {"queued_urls": None, "captured_urls": expected,
                            "recorded_at": "2026-11-18T03:13:52Z", "verified": False}
        snapshot = {"records": all_rows, "editionAudit": audits, "pending": []}
        ready, excluded = completed_editions(snapshot)
        self.assertEqual(set(ready), {"LOR13", "LOR14"})
        self.assertFalse(excluded)

        # A count mismatch, pending card, duplicate number or altered ID
        # must block the entire legacy edition, never force an empty price.
        snapshot["records"].pop()
        ready, excluded = completed_editions(snapshot)
        self.assertNotIn("LOR14", ready)
        snapshot["records"].append(dict(all_rows[-1]))
        snapshot["pending"] = [{"edition": "LOR13"}]
        ready, excluded = completed_editions(snapshot)
        self.assertNotIn("LOR13", ready)
        snapshot["pending"] = []
        snapshot["records"][-1]["idkey"] = "9_wrong"
        ready, excluded = completed_editions(snapshot)
        self.assertNotIn("LOR14", ready)

    def test_legacy_requires_known_edition_id_and_existing_audit(self):
        row = rec("LOR13", 1, "Unknown Card")
        snapshot = {"records": [row], "editionAudit": {
            "LOR13": {"queued_urls": None, "captured_urls": 1,
                      "recorded_at": "2026-11-18T03:13:52Z"}}}
        ready, excluded = completed_editions(snapshot)
        self.assertNotIn("LOR13", ready)
        self.assertIn("LOR13", excluded)

    def test_invalid_price_order_refused(self):
        row = rec("LOR10", 1, "Card A", normal=(300, 200, 100))
        self.assertIsNone(valid_finish(row, "normal"))

    def test_partial_preserves_existing_and_does_not_update(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            source = folder / "captures"
            source.mkdir()
            dump(folder / "cards.json", {"cards": [
                {"id": "LOR10-1", "name_en": "Card A"},
                {"id": "LOR10-2", "name_en": "Card B"},
                {"id": "LOR11-1", "name_en": "Card C"}]})
            dump(folder / "prices.json", {
                "schema_version": 2,
                "prices": {"LOR10-2": {"n": 50, "nl": 45, "nh": 55},
                           "LOR11-1": {"n": 33, "nl": 30, "nh": 35}},
                "liga_prices": {}})
            dump(folder / "history.json", {"schema_version": 1, "series": []})
            dump(source / "coleta_2026-11-18T23-00-00-000Z.json", {
                "schema": "inkwell-ligalorcana-local-v1",
                "exported_at": "2026-11-18T23:00:00Z",
                "total": 2,
                "records": [rec("LOR10", 1, "Card A"), rec("LOR11", 1, "Card C")],
                "editionAudit": {
                    "LOR10": {"queued_urls": 1, "captured_urls": 1, "failed_urls": 0},
                    "LOR11": {"queued_urls": 2, "captured_urls": 1, "failed_urls": 1}},
                "pending": []})
            report = apply(source, folder / "cards.json", folder / "prices.json",
                           folder / "history.json", folder / "report.json")
            result = json.loads((folder / "prices.json").read_text())
            self.assertEqual(result["prices"]["LOR10-1"]["n"], 2)
            self.assertEqual(result["prices"]["LOR10-2"]["n"], 50)
            self.assertEqual(result["prices"]["LOR11-1"]["n"], 33)
            self.assertIn("LOR11", report["excluded_editions"])
            self.assertEqual(report["changed_cards"], 1)

    def test_name_mismatch_is_not_published(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            source = folder / "captures"
            source.mkdir()
            dump(folder / "cards.json", {"cards": [{"id": "LOR10-1", "name_en": "Card A"}]})
            dump(folder / "prices.json", {"schema_version": 2, "prices": {}})
            dump(folder / "history.json", {"schema_version": 1, "series": []})
            dump(source / "coleta_2026-11-18T23-00-00-000Z.json", {
                "schema": "inkwell-ligalorcana-local-v1",
                "exported_at": "2026-11-18T23:00:00Z",
                "total": 1, "records": [rec("LOR10", 1, "Incorrect Card")],
                "editionAudit": {"LOR10": {"queued_urls": 1, "captured_urls": 1, "failed_urls": 0}},
                "pending": []})
            report = apply(source, folder / "cards.json", folder / "prices.json",
                           folder / "history.json", folder / "report.json")
            self.assertEqual(report["changed_cards"], 0)
            self.assertEqual(json.loads((folder / "prices.json").read_text())["prices"], {})


if __name__ == "__main__":
    unittest.main()
