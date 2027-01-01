"""tools/new_cards.py: what goes in, what waits, what a person decides. No network, invented cards."""
import copy, io, sys, tempfile, unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import add_lorcast_cards as A  # noqa: E402
import new_cards as N  # noqa: E402

TODAY = date(2027, 2, 1)


def lc(num, name="New Hero", version="Of Tests", **k):
    return {"collector_number": num, "name": name, "version": version, "rarity": "Common", "inks": ["Emerald"], "cost": 3, "type": ["Character"],
            "inkwell": True, "strength": 1, "willpower": 2, "lore": 1, "text": "GO {E}, 1 {I} - Draw a card.", "image_uris": {"digital": {"large": f"https://x/{num}"}}, **k}


def have(cid, name="Old Hero - Of Tests"):
    return {"card_id": cid, "set_code": cid.split("-")[0], "name_en": name, "tags": "character", "inkable": 1, "ink_cost": 5, "abilities": [{"ability_id": cid + "-A1"}]}


def run(code, cards, released="2027-02-05", catalog=(), reviewed=None):
    return N.plan([{"code": code, "name": "Set", "released_at": released}], {code: cards}, list(catalog), reviewed or {}, TODAY)


def ids(p): return {k: [r["id"] for r in p[k]] for k in ("add", "waiting", "decide")}


class Plan(unittest.TestCase):
    def test_new_main_set(self):
        self.assertEqual(ids(run("15", [lc("1"), lc("2")])), {"add": ["LOR15-1", "LOR15-2"], "waiting": [], "decide": []})

    def test_far_release_waits(self):
        self.assertEqual(ids(run("15", [lc("1")], "2027-03-20"))["waiting"], ["LOR15-1"])
        self.assertEqual(ids(run("15", [lc("1")], None))["waiting"], ["LOR15-1"])

    def test_known_card_is_ignored(self):
        self.assertEqual(ids(run("15", [lc("1")], catalog=[have("LOR15-1")])), {"add": [], "waiting": [], "decide": []})

    def test_set_14_card_1_is_not_set_1_card_41(self):
        self.assertEqual(ids(run("15", [lc("1")], catalog=[have("LOR1-51")]))["add"], ["LOR15-1"])

    def test_late_number_in_an_old_set_is_not_guessed(self):
        self.assertEqual(ids(run("8", [lc("223")], "2025-05-30", [have("LOR8-1")]))["decide"], ["LOR8-223"])

    def test_promo_with_another_number_is_not_duplicated(self):
        p = run("P5", [lc("3", "Old Hero")], "2027-01-10", [have("DLPC1-1-P5")])
        self.assertEqual((ids(p)["add"], ids(p)["decide"]), ([], ["DLPC1-3-P5"]))

    def test_unknown_set_is_one_line(self):
        p = run("Coconut", [lc("1"), lc("2")])
        self.assertEqual((len(p["add"]), len(p["decide"])), (0, 1))

    def test_a_new_card_of_a_reviewed_unknown_set_is_seen(self):
        rv = {"Coconut": {"numbers": ["1"]}}
        self.assertEqual(run("Coconut", [lc("1")], reviewed=rv)["decide"], []); self.assertIn("(1 cartas)", run("Coconut", [lc("1"), lc("2")], reviewed=rv)["decide"][0]["name"])

    def test_reviewed(self):
        self.assertEqual(ids(run("P1", [lc("1")], "2023-08-18", reviewed={"P1": {"numbers": ["1"]}})), {"add": [], "waiting": [], "decide": []})

    def test_same_number_twice(self):
        self.assertEqual(ids(run("15", [lc("1"), lc("1", "Other")]))["add"], [])


class Apply(unittest.TestCase):
    def pic(self, seed, size=(600, 837)):
        from PIL import Image
        im = Image.effect_noise(size, 90).convert("RGB"); im.paste((seed * 40 % 255, 30, 200), (0, 0, size[0] // 2, size[1] // 2)); b = io.BytesIO(); im.save(b, "PNG"); return b.getvalue()

    def do(self, cards, pics, catalog=()):
        def get(url):
            v = pics[url.rsplit("/", 1)[1]]
            if isinstance(v, Exception): raise v
            return v
        data = {"sets": [], "cards": list(copy.deepcopy(catalog))}; m = {}; d = Path(tempfile.mkdtemp())
        p = run("15", cards, catalog=catalog); N.apply(p, data, m, d, get); return p, data, m, d

    def test_only_cards_with_a_good_picture(self):
        a = self.pic(1)
        p, data, m, d = self.do([lc("1"), lc("2"), lc("3"), lc("4"), lc("5")], {"1": a, "2": OSError("x"), "3": self.pic(3, (500, 500)), "4": b"<html>", "5": self.pic(2)})
        self.assertEqual(ids(p)["add"], ["LOR15-1", "LOR15-5"]); self.assertEqual(len(p["waiting"]), 3)
        self.assertEqual(len(list(d.iterdir())), 2); self.assertEqual(set(m), {"LOR15-1", "LOR15-5"}); self.assertEqual(data["sets"][0]["code"], "LOR15")

    def test_the_same_picture_twice_is_a_placeholder(self):
        a = self.pic(1); p, data, _, d = self.do([lc("1"), lc("2", "Other")], {"1": a, "2": a})
        self.assertEqual((p["add"], data["cards"], list(d.iterdir())), ([], [], []))

    def test_old_cards_do_not_change(self):
        old = [have("LOR1-1", "New Hero - Of Tests")]; p, data, _, _ = self.do([lc("1", inkwell=False)], {"1": self.pic(1)}, old)
        self.assertEqual(data["cards"][:1], old); new = data["cards"][1]
        self.assertEqual((new["ink_cost"], new["inkable"], new["tags"], new["abilities"]), (5, 0, "character; uninkable", [{"ability_id": "LOR15-1-A1"}]))

    def test_record_from_lorcast(self):
        c, _ = A.make_card(lc("7"), "LOR15-7", {}); self.assertEqual((c["color"], c["ink_color"], c["ability_text"]), ("M", "Emerald", "GO {e}, 1 {i} - Draw a card."))
        c, _ = A.make_card(lc("8", inks=["Ruby", "Amber"], type=["Action", "Song"]), "LOR15-8", {}); self.assertEqual((c["color"], c["ink_color"], c["card_type"]), ("D", "Amber, Ruby", "Song"))


if __name__ == "__main__":
    unittest.main()
