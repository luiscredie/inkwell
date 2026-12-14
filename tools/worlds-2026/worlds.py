"""Inkwell Worlds 2026: coleta, normalização e fusão dos dados do Mundial (Play Hub, evento 1294131).

Uso:
  python tools/worlds-2026/worlds.py collect --prev X.json --out Y.json   (coleta incremental: usada pela Action)
  python tools/worlds-2026/worlds.py build [--data Y.json]                (gera site/worlds-2026/index.html)

Princípios (ver docs/worlds-2026.md):
- Fonte preferencial: a API pública que a própria página do Play Hub usa (a mesma do DLC Londres).
  robots.txt da API: "Allow: /" com Content-Signal "use=reference, ai-train=no" -> só exibição/referência;
  estes dados NÃO podem alimentar treinamento de IA.
- Nada é inventado: país fica null; formato de cada fase vem marcado com a fonte; decks só quando o Play Hub
  expõe as tintas.
- Fusão idempotente: resultado COMPLETE nunca é trocado por um incompleto; coleta mais antiga não sobrescreve
  coleta mais nova; correções de resultado ficam registradas.
- Falha de rede não apaga dados: a coleta mantém o arquivo anterior e só atualiza a saúde do coletor.
"""
from __future__ import annotations

import hashlib
import json
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

API = "https://api.cloudflare.ravensburgerplay.com/hydraproxy/api/v2"
EVENT_ID = 1294131
EVENT_URL = f"https://tcg.ravensburgerplay.com/events/{EVENT_ID}"
STREAM_URL = "https://www.twitch.tv/disneylorcana"
SCHEMA_VERSION = 1
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SNAPSHOT = HERE / "snapshot.json"
PAGE = ROOT / "site" / "worlds-2026" / "index.html"

# Estrutura oficial (regulamento publicado pela Takara Tomy, distribuidora japonesa oficial):
#   Dia 1: 3 suíças Super Sealed BO3 + 4 suíças Core BO3; Dia 2: 4 suíças Infinity BO3 + top 8 eliminatório Core BO5;
#   Dia 3: grande final em melhor de três confrontos (Super Sealed BO3, Core BO3, Infinity BO3 só se necessário).
# O Play Hub confirma 3+4+4 suíças e corte de 8, mas não diz o formato de cada fase e registra a fase 4 com
# no máximo 2 vitórias por partida (BO3), o que diverge do BO5 oficial: a divergência é exibida, não escondida.
OFFICIAL_RULES_URL = "https://www.takaratomy.co.jp/products/disneylorcana/event/world-championship/"
PHASE_FORMATS = {
    1: dict(format="super_sealed", label="Super Sealed", short="Sealed", day=1, best_of=3),
    2: dict(format="core", label="Core Constructed", short="Core", day=1, best_of=3),
    3: dict(format="infinity", label="Infinity Constructed", short="Infinity", day=2, best_of=3),
    4: dict(format="core", label="Top 8 · Core Constructed", short="Top 8", day=2, best_of=5),
}
PHASE_FORMAT_SOURCE = dict(
    url=OFFICIAL_RULES_URL, status="oficial",
    note="Formato e melhor-de de cada fase pelo regulamento oficial; a ordem das fases e o número de rodadas "
         "conferem com o Play Hub.",
)
SUPER_SEALED_RULES = dict(
    boosters={"Wilds Unknown": 6, "Attack of the Vine!": 6, "Hyperia City": 6}, total_boosters=18,
    deck_min=50, max_inks=3, build_minutes=60,
    sources=dict(boosters=OFFICIAL_RULES_URL, deck_min=OFFICIAL_RULES_URL, max_inks=OFFICIAL_RULES_URL,
                 build_minutes="https://lorcanaplayer.com/disney-lorcana-challenge-season-2-tracker/"),
    build_note="60 min de construção + 10 min para conferir o pool (Lorcana Player e relato no fórum r/Lorcana)",
    final_same_deck="mesmo deck no domingo, segundo relato no fórum r/Lorcana (não oficial)",
    unconfirmed=["tempo de construção (60 min: fontes secundárias, não consta da página oficial)",
                 "troca de cartas entre partidas (a Flow Games diz que pode; sem fonte oficial)",
                 "se o deck Super Sealed da final é o mesmo das rodadas suíças (só há relato de comunidade)"],
)
# Grande final (domingo): ainda não existe no Play Hub; fica como etapa planejada até ser publicada.
FINAL_PLAN = [dict(game=1, format="super_sealed", label="Super Sealed", best_of=3, conditional=False),
              dict(game=2, format="core", label="Core Constructed", best_of=3, conditional=False),
              dict(game=3, format="infinity", label="Infinity Constructed", best_of=3, conditional=True)]
# Cronograma por dia (horário local do Havaí; o início do dia 1 vem do Play Hub).
SCHEDULE = [dict(day=1, date="2026-12-04", stages=["Construção Super Sealed", "3 suíças Super Sealed", "4 suíças Core"]),
            dict(day=2, date="2026-12-05", stages=["4 suíças Infinity", "Corte para o top 8 (11 suíças)", "Quartas e semifinais Core BO5"]),
            dict(day=3, date="2026-12-06", stages=["Grande final: Super Sealed BO3", "Core BO3", "Infinity BO3 (se necessário)"])]


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ---------------------------------------------------------------- rede

class FetchError(Exception):
    pass


def get(path: str, tries: int = 4, sleep=time.sleep, opener=urllib.request.urlopen):
    """GET com backoff. Respeita Retry-After no 429; não contorna bloqueios (403 interrompe na hora)."""
    req = urllib.request.Request(f"{API}/{path}", headers={
        "Referer": "https://tcg.ravensburgerplay.com/", "User-Agent": "Inkwell (inkwell.com.br; inkwell.lorcana@gmail.com)"})
    last = None
    for i in range(tries):
        try:
            with opener(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            last = e
            if e.code in (401, 403, 404):
                raise FetchError(f"{e.code} em {path}") from e
            wait = 5 * (2 ** i)
            if e.code == 429:
                try:
                    wait = max(wait, int(e.headers.get("Retry-After") or 0))
                except ValueError:
                    pass
        except Exception as e:  # timeout, resposta cortada
            last = e
            wait = 5 * (2 ** i)
        if i < tries - 1:
            sleep(min(wait, 120))
    raise FetchError(f"falhou {path}: {last}")


def pages(path: str, fetch=get):
    out, page = [], 1
    while True:
        d = fetch(f"{path}?page={page}&page_size=100")
        out += d.get("results") or []
        if not d.get("next") or page > 50:
            return out
        page += 1


# ---------------------------------------------------------------- normalização

def best_of(max_wins):
    return 2 * max_wins - 1 if isinstance(max_wins, int) and max_wins > 0 else None


def normalize_event(ev: dict, fetched_at: str) -> dict:
    phases = []
    for ph in sorted(ev.get("tournament_phases") or [], key=lambda p: p.get("order_in_phases") or 0):
        order = ph.get("order_in_phases")
        fmt = PHASE_FORMATS.get(order, dict(format="desconhecido", label=ph.get("phase_name") or "Fase", short="?",
                                            day=None, best_of=None))
        api_bo = best_of(ph.get("effective_maximum_number_of_game_wins_per_match"))
        phases.append(dict(
            id=ph["id"], order=order, name=ph.get("phase_name"), format=fmt["format"], label=fmt["label"],
            short=fmt["short"], day=fmt["day"],
            round_type=ph.get("round_type"), first_round_type=ph.get("first_round_type"),
            rounds_planned=ph.get("number_of_rounds"), cut=ph.get("rank_required_to_enter_phase"),
            best_of=fmt["best_of"] or api_bo, best_of_api=api_bo,
            best_of_conflict=bool(fmt["best_of"] and api_bo and fmt["best_of"] != api_bo), status=ph.get("status"),
            rounds=[dict(id=r["id"], number=r.get("round_number"), status=r.get("status"), type=r.get("round_type"),
                         final=r.get("final_round_in_event", False)) for r in ph.get("rounds") or []],
        ))
    return dict(
        id=ev.get("id", EVENT_ID), name=ev.get("name"), source_url=EVENT_URL, timezone=ev.get("timezone"),
        start=ev.get("start_datetime"), end=ev.get("end_datetime"), end_estimated=ev.get("is_end_datetime_estimated"),
        address=ev.get("full_address"), status=ev.get("display_status"), event_status=ev.get("event_status"),
        players=ev.get("registered_user_count"), starting_players=ev.get("starting_player_count"),
        tiebreakers=ev.get("tiebreakers") or [], decklist_status=(ev.get("settings") or {}).get("decklist_status"),
        stream=STREAM_URL, phases=phases, phase_format_source=PHASE_FORMAT_SOURCE, fetched_at=fetched_at,
        swiss_rounds=sum(p["rounds_planned"] or 0 for p in phases if p["round_type"] == "SWISS"),
        super_sealed=SUPER_SEALED_RULES, final=dict(plan=FINAL_PLAN, status="não publicada no Play Hub"),
        schedule=SCHEDULE, rules_url=OFFICIAL_RULES_URL,
    )


def normalize_roster(regs: list, recon: dict, fetched_at: str) -> list:
    """Jogadores inscritos. Id estável = user.id do Play Hub. País só da fonte oficial (country_code)."""
    known = recon.get("players", {})
    seen, out = set(), []
    for r in regs:
        uid = (r.get("user") or {}).get("id")
        if uid is None or uid in seen:  # deduplicação pelo id oficial
            continue
        seen.add(uid)
        c = known.get(str(uid), {})
        cn = (recon.get("community_names") or {}).get(str(uid))
        cc = (r.get("user") or {}).get("country_code")
        cinfo = (recon.get("countries") or {}).get(str(uid))
        if cc:
            cinfo = dict(code=cc, status="oficial", source_url=EVENT_URL, evidence="Play Hub (country_code)")
        q = c.get("qualification")
        region = (q or {}).get("region") or ""
        out.append(dict(
            id=uid, registration_id=r.get("id"), nickname=r.get("best_identifier"),
            short_name=(r.get("user") or {}).get("best_identifier"), historical_name=c.get("historical_name"),
            community_name=cn,
            match=c.get("match"),
            country=(cinfo or {}).get("code"), country_info=cinfo,
            country_status=(cinfo or {}).get("status", "desconhecido"),
            qualification=q, qualification_source="lorcanaplayer_tracker" if q else None,
            brazil=dict(nationality="brasileira (confirmada)" if cinfo and cinfo["code"] == "BR" and cinfo["status"] in ("oficial", "confirmado")
                        else "desconhecida", qualified_in_brazil="Brasil" in region,
                        qualified_in_brazil_source="lorcanaplayer_tracker" if "Brasil" in region else None),
            team=r.get("player_team_name") or r.get("team_name"), status=r.get("registration_status"),
            source="rph_roster", fetched_at=fetched_at,
        ))
    return sorted(out, key=lambda p: (p["nickname"] or "").lower())


def inks_of(ues: dict):
    lab = (ues or {}).get("deck_descriptor_label") or {}
    ks = sorted(s.get("symbol_key") for p in lab.get("parts") or [] for s in p.get("symbols") or [] if s.get("symbol_key"))
    return ks or None


def normalize_match(m: dict, phase: dict, round_number: int, fetched_at: str) -> dict:
    rel = m.get("player_match_relationships") or []
    ps = []
    for pm in rel:
        pid = (pm.get("player") or {}).get("id")
        ues = pm.get("user_event_status") or {}
        ps.append(dict(id=pid, nickname=ues.get("best_identifier"), inks=inks_of(ues)))
    bye = bool(m.get("match_is_bye")) or len(ps) == 1
    status = m.get("status")
    complete = status == "COMPLETE" or (bye and status != "IN_PROGRESS")
    draw = complete and not bye and (bool(m.get("match_is_intentional_draw")) or bool(m.get("match_is_unintentional_draw"))
                                     or m.get("winning_player") is None)
    winner = ps[0]["id"] if bye and ps else (None if draw or not complete else m.get("winning_player"))
    score = None
    if complete and not bye and m.get("games_won_by_winner") is not None:
        score = [m["games_won_by_winner"], m.get("games_won_by_loser") or 0]
    return dict(
        id=m.get("id"), phase=phase["order"], format=phase["format"], round=round_number, table=m.get("table_number"),
        best_of=phase.get("best_of"), status="COMPLETE" if complete else (status or "SCHEDULED"),
        players=ps, winner=winner, draw=draw, bye=bye, score=score, observed_at=fetched_at,
    )


TIEBREAK_KEYS = ("opponent_match_win_percentage", "game_win_percentage", "opponent_game_win_percentage")


def parse_record(rec: str | None):
    try:
        w, l, d = (int(v) for v in (rec or "").split("-"))
        return w, l, d
    except ValueError:
        return None


def normalize_standings(rows: list, phase: dict, round_number: int, fetched_at: str) -> dict:
    out = []
    for x in rows:
        rec = parse_record(x.get("match_record") or x.get("record"))
        ues = x.get("user_event_status") or {}
        out.append(dict(
            id=(x.get("player") or {}).get("id"), nickname=ues.get("best_identifier"), rank=x.get("rank"),
            w=rec[0] if rec else None, l=rec[1] if rec else None, d=rec[2] if rec else None,
            points=x.get("match_points", x.get("points")), status=ues.get("registration_status"),
            tiebreakers={k: x[k] for k in TIEBREAK_KEYS if x.get(k) is not None},
        ))
    out.sort(key=lambda r: (r["rank"] is None, r["rank"] or 0))
    body = json.dumps(out, sort_keys=True, ensure_ascii=False)
    return dict(phase=phase["order"], round=round_number, fetched_at=fetched_at, rows=out,
                hash=hashlib.sha256(body.encode()).hexdigest()[:16])


# ---------------------------------------------------------------- fusão sem regressão

def _complete(m):
    return m and m.get("status") == "COMPLETE"


def merge_matches(prev: list, new: list):
    """Funde partidas por id. Retorna (lista, correções)."""
    by = {m["id"]: m for m in prev or []}
    corrections = []
    for m in new:
        old = by.get(m["id"])
        if old is None:
            by[m["id"]] = m
            continue
        if (old.get("observed_at") or "") > (m.get("observed_at") or ""):
            continue  # coleta fora de ordem: a mais antiga não sobrescreve
        if _complete(old) and not _complete(m):
            continue  # nunca troca resultado confirmado por dado incompleto
        if _complete(old) and _complete(m) and (old.get("winner"), old.get("score"), old.get("draw")) != (
                m.get("winner"), m.get("score"), m.get("draw")):
            corrections.append(dict(match=m["id"], round=m["round"], before=dict(winner=old.get("winner"), score=old.get("score"),
                                    draw=old.get("draw")), after=dict(winner=m.get("winner"), score=m.get("score"),
                                    draw=m.get("draw")), at=m.get("observed_at")))
        by[m["id"]] = m
    return sorted(by.values(), key=lambda m: (m["phase"], m["round"], m.get("table") or 0, m["id"] or 0)), corrections


def merge_snapshots(prev: list, new: list, keep_per_round: int = 20):
    """Snapshots históricos por rodada; mesmo conteúdo (hash) não duplica; fora de ordem é ignorado."""
    out = list(prev or [])
    for s in new:
        same = [p for p in out if p["round"] == s["round"] and p["phase"] == s["phase"]]
        if any(p["hash"] == s["hash"] for p in same):
            continue
        if same and max(p["fetched_at"] for p in same) > s["fetched_at"]:
            continue
        if not s["rows"]:
            continue  # standings vazios (publicação parcial) não substituem os anteriores
        out.append(s)
    out.sort(key=lambda s: (s["phase"], s["round"], s["fetched_at"]))
    trimmed = []
    for key in sorted({(s["phase"], s["round"]) for s in out}):
        trimmed += [s for s in out if (s["phase"], s["round"]) == key][-keep_per_round:]
    return trimmed


def latest_standings(snapshots: list):
    if not snapshots:
        return None
    return max(snapshots, key=lambda s: (s["phase"], s["round"], s["fetched_at"]))


def phase_records(matches: list) -> dict:
    """W-L-D por jogador em cada fase, só com partidas concluídas. Não é classificação: a ordem oficial vem dos
    standings do Play Hub (pontos + desempates). Bye conta como vitória (regra do Play Hub)."""
    out = {}
    for m in matches or []:
        if m.get("status") != "COMPLETE":
            continue
        for p in m.get("players") or []:
            if p.get("id") is None:
                continue
            r = out.setdefault(str(p["id"]), {}).setdefault(str(m["phase"]), dict(w=0, l=0, d=0, gw=0, gl=0, byes=0))
            if m.get("bye"):
                r["w"] += 1
                r["byes"] += 1
            elif m.get("draw"):
                r["d"] += 1
            elif m.get("winner") == p["id"]:
                r["w"] += 1
            else:
                r["l"] += 1
            if m.get("score") and not m.get("bye") and not m.get("draw"):
                a, b = m["score"]
                won = m.get("winner") == p["id"]
                r["gw"] += a if won else b
                r["gl"] += b if won else a
    return out


def merge(prev: dict | None, fresh: dict) -> dict:
    prev = prev or {}
    matches, corr = merge_matches(prev.get("matches"), fresh.get("matches") or [])
    snaps = merge_snapshots(prev.get("standings_snapshots"), fresh.get("standings_snapshots") or [])
    roster = fresh.get("players") or prev.get("players") or []
    tournament = fresh.get("tournament") or prev.get("tournament")
    if prev.get("tournament") and fresh.get("tournament") and prev["tournament"]["fetched_at"] > fresh["tournament"]["fetched_at"]:
        tournament = prev["tournament"]
    return dict(
        schema_version=SCHEMA_VERSION, tournament=tournament, players=roster,
        not_in_roster=fresh.get("not_in_roster", prev.get("not_in_roster", [])),
        sources=fresh.get("sources") or prev.get("sources") or {},
        matches=matches, standings_snapshots=snaps, phase_records=phase_records(matches),
        corrections=(prev.get("corrections") or []) + corr,
        health=fresh.get("health") or prev.get("health"),
    )


# ---------------------------------------------------------------- coleta

def load_recon():
    return json.loads((HERE / "reconciliation.json").read_text(encoding="utf-8"))


def _round_done(prev, phase_order, round_number):
    """Rodada já fechada e guardada: partidas todas COMPLETE e classificação dessa rodada salva."""
    if not prev:
        return False
    ms = [m for m in prev.get("matches") or [] if m["phase"] == phase_order and m["round"] == round_number]
    snap = any(s["phase"] == phase_order and s["round"] == round_number for s in prev.get("standings_snapshots") or [])
    return bool(ms) and all(m["status"] == "COMPLETE" for m in ms) and snap


def collect(fetch=get, prev=None, refresh_all=True) -> dict:
    t = now_iso()
    recon = load_recon()
    ev = fetch(f"events/{EVENT_ID}/")
    tour = normalize_event(ev, t)
    regs = pages(f"events/{EVENT_ID}/registrations/", fetch)
    players = normalize_roster(regs, recon, t)
    matches, snaps = [], []
    for ph in tour["phases"]:
        for r in ph["rounds"]:
            if r["status"] not in ("COMPLETE", "IN_PROGRESS") or r.get("type") == "DECKBUILDING":
                continue
            if not refresh_all and r["status"] == "COMPLETE" and _round_done(prev, ph["order"], r["number"]):
                continue  # rodada fechada já guardada: não repete a consulta (rechecada a cada ciclo completo)
            ms = pages(f"tournament-rounds/{r['id']}/matches/paginated/", fetch)
            matches += [normalize_match(m, ph, r["number"], t) for m in ms]
            if r["status"] == "COMPLETE" or (ms and all(m.get("status") == "COMPLETE" for m in ms)):
                st = pages(f"tournament-rounds/{r['id']}/standings/paginated/", fetch)
                st = [x for x in st if x.get("round_number") in (None, r["number"])]
                snaps.append(normalize_standings(st, ph, r["number"], t))
    sources = dict(recon["sources"])
    sources["rph_api"] = dict(name="Play Hub: API do evento (ao vivo)", url=EVENT_URL, api=f"{API}/events/{EVENT_ID}/", type="oficial", fetched_at=t,
                              terms="robots.txt: use=reference, ai-train=no")
    tour.update(prizes=recon.get("prizes"), watch=recon.get("watch"), brazil_slots=recon.get("brazil_slots"),
                champion_photo=recon.get("champion_photo"),
                champion=recon.get("champion"))
    return dict(tournament=tour, players=players, not_in_roster=recon.get("not_in_roster", []), sources=sources,
                matches=matches, standings_snapshots=snaps)


# ---------------------------------------------------------------- Fantasy Lorcana (databorn.ink)
# Classificação pública do fantasy da comunidade (databorn.ink/fantasy/live.html). Lida no máximo a cada 15 min,
# só para referência (robots.txt: use=reference, ai-train=no), com a fonte citada na página. Guardamos só o que a
# página mostra: código, nome e apelido do time, colocação, pontos e as escolhas.
DATABORN_LIVE = f"https://databorn.ink/fantasy/api.php?action=live&e={EVENT_ID}"
DATABORN_EVERY_S = 15 * 60


def fetch_databorn(opener=urllib.request.urlopen):
    req = urllib.request.Request(DATABORN_LIVE, headers={
        "User-Agent": "Inkwell (inkwell.com.br; inkwell.lorcana@gmail.com)", "Accept": "application/json"})
    with opener(req, timeout=30) as r:
        j = json.loads(r.read().decode("utf-8"))
    st = (j or {}).get("standings") or {}
    teams = [dict(code=t.get("code"), name=t.get("name"), username=t.get("username"), place=t.get("place"),
                  now=t.get("now"), max=t.get("max"), alive=t.get("alive"),
                  picks=[dict(id=str(p.get("playhub_id")), record=p.get("record"), now=p.get("now")) for p in t.get("picks") or []])
             for t in st.get("teams") or [] if t.get("code")]
    if not teams:
        raise ValueError("databorn sem times")
    return dict(fetched_at=now_iso(), total=len(teams), provisional=bool(((j.get("stats") or {}).get("provisional"))),
                source_url=f"https://databorn.ink/fantasy/live.html?e={EVENT_ID}", teams=teams)


def refresh_databorn(prev_db, fetch=fetch_databorn, now=None):
    """Busca de novo só se a última leitura tem mais de 15 min; se falhar, mantém a anterior."""
    now = now or datetime.now(timezone.utc)
    last = (prev_db or {}).get("fetched_at")
    if last and (now - datetime.fromisoformat(last.replace("Z", "+00:00"))).total_seconds() < DATABORN_EVERY_S:
        return prev_db
    try:
        return fetch()
    except Exception as e:  # o databorn fora do ar não derruba a coleta do Play Hub
        out = dict(prev_db or {})
        out["error"] = str(e)[:200]
        return out or None


def run_collect(prev_path: str | None, out_path: str, fetch=get, refresh_all: bool = True) -> dict:
    prev = None
    if prev_path and Path(prev_path).exists():
        try:
            prev = json.loads(Path(prev_path).read_text(encoding="utf-8"))
        except (ValueError, OSError):
            prev = None
    if prev is None and SNAPSHOT.exists():
        prev = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    attempt = now_iso()
    h = dict((prev or {}).get("health") or {})
    try:
        fresh = collect(fetch, prev, refresh_all)
        h.update(last_attempt_at=attempt, last_success_at=now_iso(), ok=True, error=None, consecutive_failures=0)
        fresh["health"] = h
        data = merge(prev, fresh)
    except Exception as e:  # mantém o último dado bom
        h.update(last_attempt_at=attempt, ok=False, error=str(e)[:300],
                 consecutive_failures=int(h.get("consecutive_failures") or 0) + 1)
        data = dict(prev or {})
        data["health"] = h
    if fetch is get:   # nos testes (fetch falso) o databorn não é chamado
        db = refresh_databorn((prev or {}).get("databorn"))
        if db:
            data["databorn"] = db
    elif (prev or {}).get("databorn"):
        data["databorn"] = prev["databorn"]
    Path(out_path).write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    return data


def compact_decklists(path=HERE / "decklists.json"):
    """Resumo das decklists validadas para a página (sem campos internos)."""
    if not path.exists():
        return None
    d = json.loads(path.read_text(encoding="utf-8"))
    m = d["metagame"]
    return dict(
        provenance=d["provenance"], format=d["format"],
        decks=[dict(player_id=x["player"].get("id"), nickname=x["player"].get("nickname") or x["player"]["transcribed"],
                    match=x["player"].get("match"), archetype=x["archetype"], inks=[i.lower() for i in x["inks"]],
                    hash=x["hash"], status=x["status"], verification=x["verification"],
                    cards=[dict(q=c["quantity"], name=c.get("catalog_name") or c["card"], id=c.get("card_id"),
                                cost=c.get("cost"), inks=[i.lower() for i in c.get("inks") or []], type=c.get("type"))
                           for c in x["cards"]]) for x in d["decks"]],
        archetypes=m["archetypes"], identical=m["identical_lists"], cards=m["cards"][:40],
        per_archetype={k: dict(decks=v["decks"], core_cards=v["core_cards"], mean_overlap=v["mean_overlap"])
                       for k, v in m["per_archetype"].items()},
    )


def build(data_path: str | None = None):
    data = json.loads(Path(data_path or SNAPSHOT).read_text(encoding="utf-8"))
    dl = compact_decklists()
    if dl:
        data["decklists"] = dl
    # editorial fields that must reach the page now, not only at the collector's next cycle
    recon = json.loads((HERE / "reconciliation.json").read_text(encoding="utf-8"))
    for k in ("champion", "champion_photo"):
        if recon.get(k):
            data.setdefault("tournament", {})[k] = recon[k]
    tpl = (HERE / "template.html").read_text(encoding="utf-8")
    fan = HERE / "fantasy.json"
    if fan.exists():
        data["fantasy"] = json.loads(fan.read_text(encoding="utf-8"))
    payload = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    cloud = (ROOT / "src" / "site" / "cloud.js").read_text(encoding="utf-8")
    cfg = {"url": "https://sorefaetiaebmjploanp.supabase.co", "key": "sb_publishable_RkAWW-ENz70CXA6_QV7aHw_MpfD7Gn2", "redirect": "../worlds-2026/"}
    html = (tpl.replace("/*@CLOUD@*/", f"window.INKWELL_CLOUD_CONFIG = {json.dumps(cfg)};\n{cloud}")
               .replace("__DATA__", payload))
    PAGE.parent.mkdir(parents=True, exist_ok=True)
    PAGE.write_text(html, encoding="utf-8")
    return PAGE


def main(argv):
    if len(argv) > 1 and argv[1] == "collect":
        prev = argv[argv.index("--prev") + 1] if "--prev" in argv else None
        out = argv[argv.index("--out") + 1] if "--out" in argv else str(SNAPSHOT)
        d = run_collect(prev, out, refresh_all="--light" not in argv)
        h = d.get("health") or {}
        print(f"ok={h.get('ok')} partidas={len(d.get('matches') or [])} snapshots={len(d.get('standings_snapshots') or [])} "
              f"erro={h.get('error')}")
        return 0 if h.get("ok") else 1
    if len(argv) > 1 and argv[1] == "build":
        p = build(argv[argv.index("--data") + 1] if "--data" in argv else None)
        print(p)
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
