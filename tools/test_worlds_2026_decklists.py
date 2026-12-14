"""Testes das decklists Core do Mundial 2026 (tools/worlds-2026/decklists.py)."""
import importlib.util
import json
import unittest
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("decklists", HERE / "worlds-2026" / "decklists.py")
M = importlib.util.module_from_spec(spec)
spec.loader.exec_module(M)

ROSTER = [{"id": 1, "nickname": "Alpha"}, {"id": 2, "nickname": "[OSA] Moluk🇵🇱🏔️"}, {"id": 3, "nickname": "MTM-Baoxsb"}]


def deck(player, cards, inks="Amber/Steel", total=None):
    return {"part": 1, "slide": 1, "player": player, "archetype": "Teste", "inks": inks,
            "cards": [{"quantity": q, "card": c} for q, c in cards], "total": total or sum(q for q, _ in cards)}


class Data(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads((HERE / "worlds-2026" / "decklists.json").read_text(encoding="utf-8"))
        cls.src = json.loads((HERE / "worlds-2026" / "decklists_transcricao.json").read_text(encoding="utf-8"))
        cls.roster = json.loads((HERE / "worlds-2026" / "snapshot.json").read_text(encoding="utf-8"))["players"]

    def test_38_decks_of_60_nothing_lost(self):
        ds = self.data["decks"]
        self.assertEqual(len(ds), 38)
        self.assertTrue(all(d["total"] == 60 for d in ds))
        self.assertEqual(sum(c["quantity"] for d in ds for c in d["cards"]), 2280)
        # cada linha da transcrição continua presente, na mesma quantidade
        for s, d in zip(self.src["decks"], ds):
            self.assertEqual([(c["quantity"], c["card"]) for c in s["cards"]], [(c["quantity"], c["card"]) for c in d["cards"]])

    def test_all_resolved_legal_and_ink_consistent(self):
        for d in self.data["decks"]:
            self.assertEqual(d["issues"], [], d["player"]["transcribed"])
            for c in d["cards"]:
                self.assertTrue(c.get("card_id"), c["card"])
                self.assertTrue(c["core_legal"], c["card"])

    def test_one_deck_per_roster_player(self):
        ids = Counter(d["player"]["id"] for d in self.data["decks"])
        self.assertEqual(set(ids), {p["id"] for p in self.roster})
        self.assertTrue(all(v == 1 for v in ids.values()))

    def test_expected_distribution(self):
        self.assertEqual(self.data["metagame"]["archetypes"], {
            "Detectives": 10, "Leviathan": 6, "Lilo & Stitch": 5, "Evasives": 4, "Circle of Life": 4,
            "Elinor / Aggro": 4, "Max Goof / Songs": 3, "Retro Evolution": 1, "Purple Steel": 1})

    def test_not_presented_as_official(self):
        pv = self.data["provenance"]
        self.assertFalse(pv["official"])
        self.assertEqual(pv["primary_source"], "não acessível")
        self.assertEqual([c["step"] for c in pv["chain"]][:2], ["coleta oficial", "primeira publicação pública localizada"])
        self.assertTrue(all("não validada" in d["verification"] for d in self.data["decks"]))

    def test_corrections_are_explicit(self):
        fixed = [c for d in self.data["decks"] for c in d["cards"] if c["status"] == "corrigido"]
        self.assertTrue(all(c["card"] in M.CORRECTIONS and c.get("correction") for c in fixed))


class Rules(unittest.TestCase):
    def test_detects_problems(self):
        src = {"decks": [
            deck("Alpha", [(5, "Strength of a Raging Fire"), (54, "Toulouse - Rough and Tumble")]),           # 5 cópias, 59 cartas
            deck("Ninguém", [(4, "Carta Inventada - Teste"), (56, "Toulouse - Rough and Tumble")]),            # carta e jogador
            deck("[OSA] Moluk", [(4, "Judy Hopps - Lead Detective"), (56, "Toulouse - Rough and Tumble")]),  # tinta fora
        ]}
        ds = M.validate(src, ROSTER)
        a, b, c = (d["issues"] for d in ds)
        self.assertTrue(any("mais de 4" in i for i in a))
        self.assertTrue(any("59 cartas" in i for i in a))
        self.assertTrue(any("não encontrada" in i for i in b))
        self.assertTrue(any("não casado" in i for i in b))
        self.assertTrue(any("tinta fora" in i for i in c))
        self.assertEqual(ds[2]["player"]["id"], 2)  # nickname casado mesmo com emojis

    def test_typography_only_normalization_and_alias(self):
        ds = M.validate({"decks": [deck("MTM-Booxsb", [(4, "Tod – All Alone"), (56, "Toulouse - Rough and Tumble")],
                                        inks="Emerald/Steel")]}, ROSTER)
        self.assertEqual(ds[0]["cards"][0]["status"], "ok (normalizado)")
        self.assertEqual(ds[0]["player"]["match"], "provável")
        self.assertEqual(ds[0]["player"]["id"], 3)

    def test_no_silent_fuzzy_fix(self):
        ds = M.validate({"decks": [deck("Alpha", [(4, "Toulose - Rough and Tumble"), (56, "Strength of a Raging Fire")])]}, ROSTER)
        self.assertEqual(ds[0]["cards"][0]["status"], "não resolvido")
        self.assertIn("Toulouse - Rough and Tumble", ds[0]["cards"][0]["candidates"])

    def test_identical_lists_and_overlap(self):
        a = deck("Alpha", [(4, "Toulouse - Rough and Tumble"), (56, "Strength of a Raging Fire")])
        ds = M.validate({"decks": [a, dict(a, player="MTM-Baoxsb")]}, ROSTER)
        meta = M.metagame(ds)
        self.assertEqual(len(meta["identical_lists"]), 1)
        self.assertEqual(M.overlap(ds[0], ds[1]), 1.0)


if __name__ == "__main__":
    unittest.main()
