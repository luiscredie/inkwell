"""Testes do Inkwell Worlds 2026 (tools/worlds-2026/worlds.py). Fixtures abaixo são sintéticas, só para teste."""
import importlib.util
import json
import sys
import unittest
import urllib.error
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("worlds", HERE / "worlds-2026" / "worlds.py")
W = importlib.util.module_from_spec(spec)
spec.loader.exec_module(W)

T0, T1, T2 = "2026-12-04T18:00:00Z", "2026-12-04T19:00:00Z", "2026-12-04T20:00:00Z"


def phase(order, rounds=(), status="UPCOMING", n=None, rt="SWISS", wins=2, first=None):
    return dict(id=100 + order, phase_name=f"Phase {order}", order_in_phases=order, status=status, number_of_rounds=n,
                round_type=rt, first_round_type=first, rank_required_to_enter_phase=8 if rt != "SWISS" else None,
                effective_maximum_number_of_game_wins_per_match=wins, rounds=list(rounds))


EVENT = dict(id=1294131, name="Disney Lorcana World Championship", start_datetime="2026-12-04T18:00:00+00:00",
             timezone="Pacific/Honolulu", registered_user_count=38, tiebreakers=["opponent_match_win_percentage"],
             tournament_phases=[phase(1, n=3, first="DECKBUILDING"), phase(2, n=4), phase(3, n=4),
                                phase(4, rt="RANKED_SINGLE_ELIMINATION")])


def reg(uid, nick, short, cc=None, rid=None):
    return dict(id=rid or uid * 10, user=dict(id=uid, best_identifier=short, country_code=cc), best_identifier=nick,
                registration_status="COMPLETE")


def pm(pid, nick, inks=None):
    ues = dict(best_identifier=nick)
    if inks:
        ues["deck_descriptor_label"] = dict(parts=[dict(symbols=[dict(symbol_key=k) for k in inks])])
    return dict(player=dict(id=pid), user_event_status=ues)


def match(mid, a, b=None, status="COMPLETE", win=None, score=(2, 1), draw=False, bye=False, table=1):
    rel = [pm(*a)] + ([pm(*b)] if b else [])
    return dict(id=mid, player_match_relationships=rel, status=status, winning_player=win, table_number=table,
                games_won_by_winner=score[0] if score else None, games_won_by_loser=score[1] if score else None,
                match_is_bye=bye, match_is_intentional_draw=draw)


class Structure(unittest.TestCase):
    def setUp(self):
        self.t = W.normalize_event(EVENT, T0)

    def test_three_phases_and_eleven_swiss_rounds(self):
        ph = self.t["phases"]
        self.assertEqual([p["format"] for p in ph], ["super_sealed", "core", "infinity", "core"])
        self.assertEqual([p["rounds_planned"] for p in ph[:3]], [3, 4, 4])
        self.assertEqual(self.t["swiss_rounds"], 11)

    def test_bo3_swiss_bo5_top8_and_conflict_flag(self):
        ph = self.t["phases"]
        self.assertEqual([p["best_of"] for p in ph], [3, 3, 3, 5])
        self.assertFalse(any(p["best_of_conflict"] for p in ph[:3]))
        self.assertTrue(ph[3]["best_of_conflict"])  # Play Hub registra BO3; regulamento diz BO5
        self.assertEqual(ph[3]["best_of_api"], 3)

    def test_final_plan_by_format(self):
        plan = self.t["final"]["plan"]
        self.assertEqual([g["format"] for g in plan], ["super_sealed", "core", "infinity"])
        self.assertTrue(plan[2]["conditional"])
        self.assertTrue(all(g["best_of"] == 3 for g in plan))

    def test_super_sealed_rules(self):
        ss = self.t["super_sealed"]
        self.assertEqual(ss["total_boosters"], 18)
        self.assertEqual(set(ss["boosters"].values()), {6})
        self.assertEqual((ss["deck_min"], ss["max_inks"]), (50, 3))


class Roster(unittest.TestCase):
    RECON = {"players": {"1": {"historical_name": "Frank Karsten", "match": "confirmado",
                               "qualification": {"events": ["DLC Milwaukee", "Brazilian Championship"], "region": "NA + Brasil"}}}}

    def test_community_flag_never_makes_brazilian(self):
        rc = {"players": {}, "countries": {"9": {"code": "BR", "status": "comunidade", "source_url": "https://x", "evidence": "flag"}}}
        p = W.normalize_roster([reg(9, "a", "A")], rc, T0)[0]
        self.assertEqual(p["country"], "BR")
        self.assertEqual(p["brazil"]["nationality"], "desconhecida")
        rc["countries"]["9"]["status"] = "confirmado"
        self.assertEqual(W.normalize_roster([reg(9, "a", "A")], rc, T0)[0]["brazil"]["nationality"], "brasileira (confirmada)")

    def test_dedup_unknown_country_and_brazil_rules(self):
        ps = W.normalize_roster([reg(1, "Frank Karsten", "Frank K"), reg(1, "dup", "dup", rid=99), reg(2, "x", "X Y")],
                                self.RECON, T0)
        self.assertEqual(len(ps), 2)
        fk = next(p for p in ps if p["id"] == 1)
        self.assertIsNone(fk["country"])
        self.assertEqual(fk["country_status"], "desconhecido")
        self.assertTrue(fk["brazil"]["qualified_in_brazil"])
        self.assertEqual(fk["brazil"]["nationality"], "desconhecida")  # vaga no Brasil != brasileiro
        other = next(p for p in ps if p["id"] == 2)
        self.assertIsNone(other["qualification"])
        self.assertFalse(other["brazil"]["qualified_in_brazil"])

    def test_country_only_from_official_field(self):
        ps = W.normalize_roster([reg(3, "a", "A", cc="BR")], {"players": {}}, T0)
        self.assertEqual(ps[0]["country"], "BR")

    def test_reconciliation_file_is_consistent(self):
        rc = json.loads((HERE / "worlds-2026" / "reconciliation.json").read_text(encoding="utf-8"))
        self.assertEqual(len(rc["players"]), 30)
        self.assertEqual(len(rc["players"]) + len(rc["not_in_roster"]), 32)
        for v in rc["players"].values():
            self.assertIn(v["match"], ("confirmado", "provável"))
            self.assertNotIn("country", v)  # nunca deduzir país

    def test_snapshot_roster_matches_official_count(self):
        d = json.loads((HERE / "worlds-2026" / "snapshot.json").read_text(encoding="utf-8"))
        self.assertEqual(len(d["players"]), d["tournament"]["players"])
        self.assertEqual(len({p["id"] for p in d["players"]}), len(d["players"]))


class Matches(unittest.TestCase):
    def setUp(self):
        self.ph = W.normalize_event(EVENT, T0)["phases"][0]

    def test_win_bye_draw_and_live(self):
        w = W.normalize_match(match(1, (1, "a", ["ruby", "amber", "steel"]), (2, "b"), win=1), self.ph, 1, T1)
        self.assertEqual((w["winner"], w["score"], w["status"]), (1, [2, 1], "COMPLETE"))
        self.assertEqual(w["players"][0]["inks"], ["amber", "ruby", "steel"])
        self.assertIsNone(w["players"][1]["inks"])
        b = W.normalize_match(match(2, (3, "c"), bye=True, score=None), self.ph, 1, T1)
        self.assertTrue(b["bye"])
        self.assertEqual(b["winner"], 3)
        d = W.normalize_match(match(3, (4, "d"), (5, "e"), draw=True, score=(1, 1)), self.ph, 1, T1)
        self.assertTrue(d["draw"])
        self.assertIsNone(d["winner"])
        live = W.normalize_match(match(4, (6, "f"), (7, "g"), status="IN_PROGRESS", score=None), self.ph, 1, T1)
        self.assertEqual(live["status"], "IN_PROGRESS")
        self.assertIsNone(live["winner"])
        self.assertEqual(w["format"], "super_sealed")

    def test_no_regression_out_of_order_and_corrections(self):
        done = W.normalize_match(match(1, (1, "a"), (2, "b"), win=1), self.ph, 1, T1)
        partial = W.normalize_match(match(1, (1, "a"), (2, "b"), status="IN_PROGRESS", score=None), self.ph, 1, T2)
        out, corr = W.merge_matches([done], [partial])
        self.assertEqual(out[0]["winner"], 1)
        old = W.normalize_match(match(1, (1, "a"), (2, "b"), win=2), self.ph, 1, T0)
        out, corr = W.merge_matches([done], [old])
        self.assertEqual(out[0]["winner"], 1)  # coleta mais antiga ignorada
        fixed = W.normalize_match(match(1, (1, "a"), (2, "b"), win=2, score=(2, 0)), self.ph, 1, T2)
        out, corr = W.merge_matches([done], [fixed])
        self.assertEqual(out[0]["winner"], 2)
        self.assertEqual(len(corr), 1)
        again, corr2 = W.merge_matches(out, [fixed])  # idempotente
        self.assertEqual(again, out)
        self.assertEqual(corr2, [])

    def test_phase_records_separate_formats(self):
        ev = W.normalize_event(EVENT, T0)["phases"]
        ms = [W.normalize_match(match(1, (1, "a"), (2, "b"), win=1), ev[0], 1, T1),
              W.normalize_match(match(2, (1, "a"), (2, "b"), win=2, score=(2, 0)), ev[1], 4, T1),
              W.normalize_match(match(3, (1, "a"), bye=True, score=None), ev[0], 2, T1),
              W.normalize_match(match(4, (1, "a"), (3, "c"), status="IN_PROGRESS", score=None), ev[2], 8, T1)]
        r = W.phase_records(ms)
        self.assertEqual(r["1"]["1"], dict(w=2, l=0, d=0, gw=2, gl=1, byes=1))
        self.assertEqual(r["1"]["2"], dict(w=0, l=1, d=0, gw=0, gl=2, byes=0))
        self.assertNotIn("3", r["1"])  # partida em andamento não conta


class Standings(unittest.TestCase):
    def setUp(self):
        self.ph = W.normalize_event(EVENT, T0)["phases"][1]

    def rows(self, pts):
        return [dict(player=dict(id=i), user_event_status=dict(best_identifier=f"p{i}"), rank=i, match_record=rec,
                     match_points=p, opponent_match_win_percentage=0.5) for i, (rec, p) in enumerate(pts, 1)]

    def test_official_rank_kept_and_tiebreakers(self):
        s = W.normalize_standings(self.rows([("3-1-0", 9), ("3-1-0", 9)]), self.ph, 4, T1)
        self.assertEqual([r["rank"] for r in s["rows"]], [1, 2])
        self.assertEqual(s["rows"][0]["tiebreakers"], {"opponent_match_win_percentage": 0.5})
        self.assertEqual((s["rows"][0]["w"], s["rows"][0]["l"], s["rows"][0]["d"]), (3, 1, 0))

    def test_snapshots_history_dedup_partial_and_order(self):
        a = W.normalize_standings(self.rows([("1-0-0", 3)]), self.ph, 4, T1)
        b = W.normalize_standings(self.rows([("1-0-0", 3)]), self.ph, 4, T2)
        self.assertEqual(len(W.merge_snapshots([a], [b])), 1)  # mesmo conteúdo
        empty = W.normalize_standings([], self.ph, 4, T2)
        self.assertEqual(W.merge_snapshots([a], [empty]), [a])  # publicação parcial vazia
        c = W.normalize_standings(self.rows([("0-1-0", 0)]), self.ph, 4, T0)
        self.assertEqual(W.merge_snapshots([a], [c]), [a])  # mais antigo
        d = W.normalize_standings(self.rows([("0-1-0", 0)]), self.ph, 4, T2)
        self.assertEqual(len(W.merge_snapshots([a], [d])), 2)  # histórico preservado
        self.assertEqual(W.latest_standings([a, d])["fetched_at"], T2)


class Network(unittest.TestCase):
    def test_backoff_429_then_ok(self):
        calls, waits = [], []

        class R:
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def read(self, *a): return b'{"ok": 1}'

        def opener(req, timeout):
            calls.append(1)
            if len(calls) == 1:
                raise urllib.error.HTTPError(req.full_url, 429, "too many", {"Retry-After": "30"}, None)
            return R()
        self.assertEqual(W.get("x", sleep=waits.append, opener=opener), {"ok": 1})
        self.assertEqual(waits, [30])

    def test_forbidden_stops_without_retry(self):
        calls = []

        def opener(req, timeout):
            calls.append(1)
            raise urllib.error.HTTPError(req.full_url, 403, "no", {}, None)
        with self.assertRaises(W.FetchError):
            W.get("x", sleep=lambda s: None, opener=opener)
        self.assertEqual(len(calls), 1)

    def test_failure_keeps_previous_data(self):
        import tempfile
        prev = dict(players=[{"id": 1}], matches=[], standings_snapshots=[], health=dict(ok=True, last_success_at=T0))
        with tempfile.TemporaryDirectory() as d:
            pp, out = Path(d) / "p.json", Path(d) / "o.json"
            pp.write_text(json.dumps(prev))

            def boom(path):
                raise W.FetchError("rede caiu")
            res = W.run_collect(str(pp), str(out), fetch=boom)
        self.assertEqual(res["players"], [{"id": 1}])
        self.assertFalse(res["health"]["ok"])
        self.assertEqual(res["health"]["last_success_at"], T0)
        self.assertEqual(res["health"]["consecutive_failures"], 1)


class Light(unittest.TestCase):
    def test_light_mode_skips_closed_rounds(self):
        ev = json.loads(json.dumps(EVENT))
        ev["tournament_phases"][0]["rounds"] = [dict(id=11, round_number=1, status="COMPLETE", round_type="PLAY_VS_OPPONENT")]
        calls = []

        def fetch(path):
            calls.append(path)
            if path.startswith("events/1294131/registrations"):
                return {"results": [], "next": None}
            if path.startswith("events/"):
                return ev
            if "matches" in path:
                return {"results": [match(1, (1, "a"), (2, "b"), win=1)], "next": None}
            return {"results": [dict(player=dict(id=1), rank=1, match_record="1-0-0", match_points=3)], "next": None}
        first = W.collect(fetch)
        prev = W.merge(None, first)
        calls.clear()
        W.collect(fetch, prev, refresh_all=False)
        self.assertFalse(any("tournament-rounds" in c for c in calls))
        calls.clear()
        W.collect(fetch, prev, refresh_all=True)
        self.assertTrue(any("tournament-rounds" in c for c in calls))


class Time(unittest.TestCase):
    def test_hst_utc_brt(self):
        start = datetime.fromisoformat("2026-12-04T18:00:00+00:00")
        self.assertEqual(start.astimezone(ZoneInfo("Pacific/Honolulu")).strftime("%d %H:%M"), "04 08:00")
        self.assertEqual(start.astimezone(ZoneInfo("America/Sao_Paulo")).strftime("%d %H:%M"), "04 15:00")


class Page(unittest.TestCase):
    def test_template_and_built_page(self):
        tpl = (HERE / "worlds-2026" / "template.html").read_text(encoding="utf-8")
        self.assertIn("__DATA__", tpl)
        for must in ("Super Sealed", "Desconhecido", "Deck Core do Mundial não divulgado", "Transcrição, não publicação oficial", "Ao vivo", "America/Sao_Paulo",
                     'name="viewport"', "connect-src 'self' https://raw.githubusercontent.com"):
            self.assertIn(must, tpl)
        page = (HERE.parent / "site" / "worlds-2026" / "index.html").read_text(encoding="utf-8")
        self.assertNotIn("__DATA__", page)
        # o adaptador de login do site (src/site/cloud.js) fala de tokens de sessão; o que não pode ter token são os dados coletados
        cloud = (HERE.parent / "src" / "site" / "cloud.js").read_text(encoding="utf-8")
        self.assertIn(cloud, page)
        rest = page.replace(cloud, "")
        self.assertNotIn("token", rest.lower().replace("tokens", ""))
        self.assertNotIn("service_role", page)
        self.assertNotIn("/*@CLOUD@*/", page)


class Fantasy(unittest.TestCase):
    def setUp(self):
        self.f = json.loads((HERE / "worlds-2026" / "fantasy.json").read_text(encoding="utf-8"))
        self.snap = json.loads((HERE / "worlds-2026" / "snapshot.json").read_text(encoding="utf-8"))

    def test_costs_cover_the_roster_and_cite_source(self):
        ids = {str(p["id"]) for p in self.snap["players"]}
        self.assertEqual(set(self.f["costs"]), ids)
        self.assertTrue(self.f["source"]["url"].startswith("https://databorn.ink/"))
        self.assertEqual((self.f["slots"], self.f["budget"]), (5, 95))

    def test_sql_seed_matches_json(self):
        sql = (HERE.parent / "supabase" / "worlds_fantasy.sql").read_text(encoding="utf-8")
        for pid, cost in self.f["costs"].items():
            self.assertIn(f"('{self.f['event_id']}', '{pid}', {cost})", sql)
        self.assertIn(f"'{self.f['event_id']}', {self.f['budget']}, {self.f['slots']}, '{self.f['locks_at']}'", sql)

    def test_databorn_reader(self):
        import io, contextlib
        sys.path.insert(0, str(HERE / "worlds-2026")); import worlds
        body = json.dumps({"standings": {"teams": [{"code": "ABC123", "name": "T", "username": "u", "place": 1, "now": 9, "max": 99,
                 "alive": True, "picks": [{"playhub_id": "37302", "record": "2-0-0", "now": 7}]}]}, "stats": {"provisional": True}}).encode()
        class R(io.BytesIO):
            def __enter__(self): return self
            def __exit__(self, *a): return False
        seen = []
        def opener(req, timeout=0): seen.append(req.full_url); return R(body)
        db = worlds.fetch_databorn(opener)
        self.assertEqual((db["total"], db["teams"][0]["picks"][0]["id"]), (1, "37302"))
        self.assertTrue(seen[0].startswith("https://databorn.ink/fantasy/api.php?action=live"))
        # dentro de 15 min não busca de novo; com erro mantém o anterior
        from datetime import datetime, timezone, timedelta
        t0 = datetime(2026, 12, 4, 21, 0, tzinfo=timezone.utc)
        prev = dict(db, fetched_at="2026-12-04T20:50:00Z")
        self.assertIs(worlds.refresh_databorn(prev, fetch=lambda: 1 / 0, now=t0), prev)
        late = worlds.refresh_databorn(prev, fetch=lambda: 1 / 0, now=t0 + timedelta(minutes=20))
        self.assertEqual((late["total"], "error" in late), (1, True))

    def test_page_has_fantasy_tab(self):
        page = (HERE.parent / "site" / "worlds-2026" / "index.html").read_text(encoding="utf-8")
        for must in ('data-t="fan"', "Sou do Brasil", "Brasileiros no databorn", "worlds_fantasy_claims", "databorn.ink", "my_worlds_fantasy_team", "sorefaetiaebmjploanp.supabase.co"):
            self.assertIn(must, page)


if __name__ == "__main__":
    unittest.main()


class Community(unittest.TestCase):
    def setUp(self):
        self.rc = json.loads((HERE / "worlds-2026" / "reconciliation.json").read_text(encoding="utf-8"))
        self.snap = json.loads((HERE / "worlds-2026" / "snapshot.json").read_text(encoding="utf-8"))

    def test_community_names_map_to_roster(self):
        ids = {str(p["id"]) for p in self.snap["players"]}
        self.assertTrue(set(self.rc["community_names"]) <= ids)
        for p in self.snap["players"]:
            if p["community_name"]:
                self.assertEqual(p["community_name"]["source"], "instagram_illumineercarioca")

    def test_countries_have_tier_source_and_evidence(self):
        ids = {str(p["id"]) for p in self.snap["players"]}
        for k, c in self.rc["countries"].items():
            self.assertIn(k, ids)
            self.assertIn(c["status"], ("confirmado", "comunidade"))
            self.assertTrue(c["source_url"].startswith("https://"))
            self.assertTrue(c["evidence"])
            self.assertRegex(c["code"], r"^[A-Z]{2}$")
        for p in self.snap["players"]:
            if p["country"]:
                self.assertEqual(p["country_status"], p["country_info"]["status"])
            else:
                self.assertEqual(p["country_status"], "desconhecido")
            # nacionalidade brasileira só com confirmação; bandeira de comunidade não basta
            if p["brazil"]["nationality"] != "desconhecida":
                self.assertEqual(p["country"], "BR")
                self.assertIn(p["country_status"], ("oficial", "confirmado"))

    def test_brazil_slots_point_to_roster_and_cite_passdowns(self):
        ids = {p["id"] for p in self.snap["players"]}
        slots = self.snap["tournament"]["brazil_slots"]
        self.assertEqual(len(slots), 3)
        for b in slots:
            self.assertIn(b["used_by_id"], ids)
            if b["original"] != b["used_by"]:
                self.assertIn("pass-down", b["status"])
                self.assertIn(b["status_source"], self.snap["sources"])
        for p in self.snap["players"]:
            self.assertEqual(p["brazil"]["nationality"], "desconhecida")

    def test_live_data_keeps_static_guide(self):
        tpl = (HERE / "worlds-2026" / "template.html").read_text(encoding="utf-8")
        self.assertIn("function keepStatic", tpl)
        self.assertIn("keepStatic(j)", tpl)


class Champion(unittest.TestCase):
    """The congratulations block is the first thing on the page and appears only from a finished final."""
    def setUp(self):
        self.tpl = (HERE / "worlds-2026" / "template.html").read_text(encoding="utf-8")

    def test_first_on_the_page_and_hidden_until_there_is_a_champion(self):
        champ, hero = self.tpl.index('id="champ"'), self.tpl.index('class="w-hero"')
        self.assertLess(champ, hero)
        self.assertIn('id="champ" aria-labelledby="champT" hidden', self.tpl)

    def test_only_a_complete_final_between_two_players_names_the_champion(self):
        fn = self.tpl[self.tpl.index("function championInfo()"):self.tpl.index("function vChamp()")]
        for rule in ('last.status !== "COMPLETE" && ph.status !== "COMPLETE") return reported()', 'ms.some(m => m.status !== "COMPLETE")) return reported()',
                     "ids.length !== 2", "wins[ids[0]] === wins[ids[1]]"):
            self.assertIn(rule, fn)

    def test_photo_only_with_credit_from_the_data_and_decklist_from_the_published_lists(self):
        fn = self.tpl[self.tpl.index("function vChamp()"):]
        self.assertIn("champion_photo", fn)
        self.assertIn("Foto: ", fn)
        self.assertIn("deckOf(c.id)", fn)
        self.assertIn('"champion_photo", "champion"]', self.tpl)   # kept by keepStatic when the live JSON lacks them

    def test_reported_champion_until_the_play_hub_closes_the_final(self):
        recon = json.loads((HERE / "worlds-2026" / "reconciliation.json").read_text(encoding="utf-8"))
        self.assertEqual(recon["champion"]["player_id"], 30715)
        self.assertTrue(recon["champion"]["source"])
        fn = self.tpl[self.tpl.index("function championInfo()"):self.tpl.index("function vChamp()")]
        self.assertIn("(D.tournament || {}).champion", fn)
        self.assertIn('"champion"]', self.tpl)

    def test_finished_without_the_event_closing(self):
        """The Play Hub may never close the event: a decided final is enough to call the Worlds over."""
        self.assertIn("function finished()", self.tpl)
        self.assertIn("function liveRound(){ if (finished()) return null;", self.tpl)
        self.assertIn("Top 8: resultados", self.tpl)
        self.assertIn("const score = ms.length === 1 ? ms[0].score", self.tpl)   # games won by the winner first
