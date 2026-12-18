"""Gera site/dlc-tampa/index.html com os standings oficiais do Play Hub (DLC Tampa: Main Event 1).

Uso:  python tools/dlc-tampa/build.py              (regera a página com os dados embutidos)
      python tools/dlc-tampa/build.py --json X.json  (só os dados: usado pela Action a cada 5 min)
Busca o evento, os standings de cada rodada concluída e as partidas (para as tintas do deck),
casa os jogadores pelo username do Play Hub e grava os dados dentro da página (página estática).
"""
from collections import Counter
import json, sys, time, urllib.request
from datetime import datetime, timezone
from pathlib import Path

API = "https://api.cloudflare.ravensburgerplay.com/hydraproxy/api/v2"
HERE = Path(__file__).resolve().parent
SITE = HERE.parents[1] / "site"
BASE_URL = "https://raw.githubusercontent.com/luiscredie/inkwell/dlc-tampa-data/"

# (equipe, nome exibido, username no Play Hub). Brasileiros confirmados pelo user.id do Play Hub
# (mesmas contas da lista do DLC Londres) ou pela bandeira 🇧🇷 no próprio nome do Play Hub.
CONF = {
    "me1": dict(event=1323660, label="Main Event 1", dir="dlc-tampa", json="dlc-tampa.json", d2=7,
                sched="<b>sex 18/12, 12h</b> dia 1 · <b>sáb 19/12, 11h</b> dia 2 · <b>dom 20/12, 11h</b> top 8",
                players=[("TZ", "Caique Barral", "Caique Barral"), ("TZ", "Vanessa Barral", "Vanessa Barral"),
                         ("RL", "Inglês", "[RL] Inglês"), ("RL", "Daniel Kabra da Peste", "[RL] Daniel Kabra da Peste"),
                         ("RL", "Ralph Abou Hala (Doutor)", "(RL)  doutor"), ("BR", "Rafael Yuiti", "rafaelyuiti"), ("RL", "Annibal", "Annibal"), ("BR", "Cassiano (Chuck)", "Chuck :)"),
                         # indicados pela comunidade (Farol/Lorcaneiros, 18/12); sem confirmação nossa de nacionalidade
                         ("BR", "FelipeSC95", "FelipeSC95", "comunidade"), ("BR", "OT Demarchi", "OT Demarchi", "comunidade"),
                         ("BR", "DEMARCHI CI", "DEMARCHI CI", "comunidade"),
                         ("BR", "Eduardo Battendieri", "Eduardo Battendieri", "comunidade"), ("BR", "Mavi", "Mavi", "comunidade")]),
    "me2": dict(event=1325863, label="Main Event 2", dir="dlc-tampa/me2", json="dlc-tampa-me2.json", d2=3,
                sched="<b>sáb 19/12, 11h30</b> dia 1 · <b>dom 20/12, 11h30</b> dia 2",
                players=[("RL", "jeh_teixeira", "[RL] jeh_teixeira 🇧🇷")]),
}
# user.id do Play Hub de cada conta: o nome de exibição pode mudar durante o evento (o Annibal virou "[RL] Annibal"),
# então o nome atual é buscado nos inscritos a cada coleta.
UID = {"Caique Barral": 40866, "Vanessa Barral": 213383, "[RL] Inglês": 284894, "[RL] Daniel Kabra da Peste": 281021,
       "(RL)  doutor": 465124, "rafaelyuiti": 353690, "Annibal": 235408, "Chuck :)": 243502, "FelipeSC95": 462341,
       "OT Demarchi": 509784, "DEMARCHI CI": 571936, "Eduardo Battendieri": 403909, "Mavi": 465005,
       "[RL] jeh_teixeira 🇧🇷": 279159}
KEY = next((a.split("=", 1)[1] for a in sys.argv if a.startswith("--event=")), "me1")
C = CONF[KEY]
EVENT, PLAYERS, D2 = C["event"], C["players"], C["d2"]
OUT = SITE / C["dir"] / "brasileiros" / "index.html"


def get(path, tries=4):
    req = urllib.request.Request(f"{API}/{path}", headers={"Referer": "https://tcg.ravensburgerplay.com/", "User-Agent": "Inkwell"})
    for i in range(tries):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except Exception:  # resposta cortada, timeout ou erro do servidor: tenta de novo
            if i == tries - 1:
                raise
            time.sleep(3 * (i + 1))


def pages(path):
    out, page = [], 1
    while True:
        d = get(f"{path}?page={page}&page_size=1000")
        out += d["results"]
        if not d.get("next"):
            return out
        page += 1


def inks_of(status):
    lab = status.get("deck_descriptor_label") or {}
    return tuple(sym["symbol_key"] for p in lab.get("parts", []) for sym in p.get("symbols", []))


CUT, SWISS, PRIOR = 18, 8, 10


def analyze(done, matches, standings, last, deck_of, mu, names):
    """Análise do desempenho dos brasileiros, só com rodadas concluídas da fase 1.

    - força da tabela: aproveitamento final (pontos / pontos possíveis) dos adversários enfrentados,
      com o percentil entre todos os jogadores do evento;
    - vitórias esperadas pelo matchup: para cada partida, a taxa de vitória da dupla de tintas do
      jogador contra a do adversário no evento inteiro, puxada para 50% com peso de PRIOR partidas;
    - placares em games, campanha por deck adversário, partidas de vida ou morte para o corte.
    """
    final = {x["player"]["id"]: x for x in standings[last].values()}

    def rec(x):
        w, l, d = (int(v) for v in x["match_record"].split("-"))
        return w, l, d

    def apr(pid):
        x = final.get(pid)
        if not x:
            return None
        w, l, d = rec(x)
        n = w + l + d
        return (3 * w + d) / (3 * n) if n else None

    def prob(k, ok):
        if k == "none" or ok == "none" or k == ok:
            return 0.5
        w, l, d = mu.get(f"{k}|{ok}", [0, 0, 0])
        return (w + d / 2 + PRIOR * 0.5) / (w + l + d + PRIOR)

    opps, mine = {}, {}
    for r in sorted(done, key=lambda r: r["round_number"]):
        rn = r["round_number"]
        for m in matches(r):
            rel = m["player_match_relationships"]
            ids = [(pm.get("player") or {}).get("id") for pm in rel]
            if not m.get("match_is_bye") and len(rel) == 2 and None not in ids:
                opps.setdefault(ids[0], []).append(ids[1])
                opps.setdefault(ids[1], []).append(ids[0])
            for i, pm in enumerate(rel):
                u = pm["user_event_status"]["best_identifier"]
                if u in names:
                    mine.setdefault(u, []).append((rn, m, ids[i], ids[1 - i] if len(ids) == 2 else None,
                                                  rel[1 - i] if len(rel) == 2 else None))
    sos = {}
    for pid, os_ in opps.items():
        v = [a for a in (apr(o) for o in os_) if a is not None]
        if v:
            sos[pid] = sum(v) / len(v)
    allsos = sorted(sos.values())

    out = {}
    for u, lst in mine.items():
        rows, games = [], dict(w20=0, w21=0, l12=0, l02=0, d=0)
        for rn, m, me, op, opm in sorted(lst, key=lambda t: t[0]):
            prev = standings.get(rn - 1, {}).get(u)
            before = prev["match_points"] if prev else 0
            left = SWISS - rn + 1
            must = before + 3 * (left - 1) < CUT <= before + 3 * left
            bye = bool(m.get("match_is_bye")) or op is None
            if bye:
                rows.append(dict(r=rn, bye=True, res="W", p=1.0, before=before, must=must))
                continue
            draw = m.get("match_is_intentional_draw") or m.get("match_is_unintentional_draw") or m.get("winning_player") is None
            res = "D" if draw else "W" if m.get("winning_player") == me else "L"
            gw, gl = m.get("games_won_by_winner"), m.get("games_won_by_loser") or 0
            if res == "W":
                games["w20" if gl == 0 else "w21"] += 1
            elif res == "L":
                games["l02" if gl == 0 else "l12"] += 1
            else:
                games["d"] += 1
            k, ok = deck_of.get(me, "none"), deck_of.get(op, "none")
            fx = final.get(op)
            rows.append(dict(r=rn, res=res, g=None if gw is None else ([gw, gl] if res == "W" else [gl, gw]),
                             opp=opm["user_event_status"]["best_identifier"], deck=ok,
                             opp_final=fx["match_record"] if fx else None, opp_apr=apr(op),
                             p=round(prob(k, ok), 3), before=before, must=must))
        me_pid = standings[last][u]["player"]["id"] if u in standings[last] else None
        s = sos.get(me_pid)
        out[u] = dict(
            sos=None if s is None else round(s, 4),
            sos_pct=None if s is None else round(sum(1 for v in allsos if v < s) / len(allsos), 3),
            exp=round(sum(x["p"] for x in rows), 2),
            act=sum(1 if x["res"] == "W" else 0.5 if x["res"] == "D" else 0 for x in rows),
            games=games, rows=rows)
    return out


def top_cut(ev, last, standings, live_r, matches, deck_of, names, mu):
    """Corrida pelo top 8 (16 primeiros do suíço + brasileiros no Dia 2) e chave do top cut (fase 3)."""
    st = standings[last]
    rows = sorted(st.values(), key=lambda x: x["rank"])
    br = {u for u in names}
    live = {}
    if live_r and live_r in [r for ph in ev["tournament_phases"][:2] for r in ph["rounds"]]:
        for m in matches(live_r):
            rel = m["player_match_relationships"]
            ids = [(pm.get("player") or {}).get("id") for pm in rel]
            for i, pid in enumerate(ids):
                res = None
                if m.get("status") == "COMPLETE":
                    if m.get("match_is_bye") or len(rel) == 1:
                        res = "W"
                    elif m.get("winning_player") is None:
                        res = "D"
                    else:
                        res = "W" if m["winning_player"] == pid else "L"
                live[pid] = dict(res=res, opp=rel[1 - i]["user_event_status"]["best_identifier"] if len(rel) == 2 else None,
                                 table=m.get("table_number"))

    def row(x):
        pid = x["player"]["id"]
        u = x["user_event_status"]["best_identifier"]
        return dict(rank=x["rank"], name=u, rec=x["match_record"], pts=x["match_points"],
                    deck=deck_of.get(pid, "none"), br=u in br, live=live.get(pid))
    top = [row(x) for x in rows[:16]] + [row(x) for x in rows[16:] if x["user_event_status"]["best_identifier"] in br
                                         and x["player"]["id"] in live]
    race = dict(round=last, rows=top)

    # Raio-X do top 8: mesmas métricas da análise dos brasileiros, em todas as rodadas suíças concluídas.
    swiss = [r for ph in ev["tournament_phases"][:2] for r in ph["rounds"] if r["status"] == "COMPLETE"]
    swiss = [r for r in swiss if r["round_number"] <= last]
    top8 = {x["user_event_status"]["best_identifier"] for x in rows[:8]}
    st_sw = {k: v for k, v in standings.items() if k <= last}
    xr = analyze(swiss, matches, st_sw, last, deck_of, mu, top8)
    race["xray"] = [dict(rank=x["rank"], name=x["user_event_status"]["best_identifier"], rec=x["match_record"],
                         pts=x["match_points"], deck=deck_of.get(x["player"]["id"], "none"),
                         ana=xr.get(x["user_event_status"]["best_identifier"])) for x in rows[:8]]

    ph = ev["tournament_phases"][2] if len(ev["tournament_phases"]) > 2 else None
    bracket = None
    if ph and ph.get("rounds"):
        seed_of = {x["player"]["id"]: x["rank"] for x in standings[max(k for k in standings if k <= SWISS + 7)].values()}
        bracket = []
        for r in ph["rounds"]:
            ms = []
            if r["status"] in ("COMPLETE", "IN_PROGRESS"):
                for m in matches(r):
                    rel = m["player_match_relationships"]
                    ps = []
                    for pm in rel:
                        pid = (pm.get("player") or {}).get("id")
                        ps.append(dict(name=pm["user_event_status"]["best_identifier"], seed=seed_of.get(pid),
                                       deck=deck_of.get(pid, "none"), win=m.get("status") == "COMPLETE" and m.get("winning_player") == pid,
                                       br=pm["user_event_status"]["best_identifier"] in br))
                    ms.append(dict(players=ps, status=m.get("status"), table=m.get("table_number"),
                                   score=None if m.get("games_won_by_winner") is None else [m["games_won_by_winner"], m.get("games_won_by_loser") or 0]))
            bracket.append(dict(round=r["round_number"], status=r["status"], matches=ms))
    return race, bracket


def resolve_names():
    """Troca o username guardado pelo nome atual da mesma conta (por user.id) nos inscritos do evento."""
    global PLAYERS
    cur = {r["user"]["id"]: r["best_identifier"] for r in pages(f"events/{EVENT}/registrations/")}
    out = []
    for team, name, user, *src in PLAYERS:
        now = cur.get(UID.get(user), user)
        if now != user:
            print(f"{name}: nome no Play Hub mudou de {user!r} para {now!r}", file=sys.stderr)
        out.append((team, name, now, *src))
    PLAYERS = out


def collect():
    resolve_names()
    ev = get(f"events/{EVENT}/")
    rounds1 = [r for ph in ev["tournament_phases"][:1] for r in ph["rounds"]]
    # Dia 1 (fase 1) + Dia 2 (fase 2, suíço). O top cut (fase 3) ainda não é tratado aqui.
    rounds = [r for ph in ev["tournament_phases"][:2] for r in ph["rounds"]]
    later = [r for ph in ev["tournament_phases"][1:] for r in ph["rounds"] if r["status"] in ("COMPLETE", "IN_PROGRESS")]
    done = [r for r in rounds if r["status"] == "COMPLETE"]
    live_r = next((r for r in rounds if r["status"] == "IN_PROGRESS"), None)
    # O Play Hub às vezes mantém a rodada "IN_PROGRESS" depois que todas as partidas terminaram.
    # Se todas estão COMPLETE e os standings dela já saíram, a rodada conta como concluída.
    if live_r:
        ms = pages(f"tournament-rounds/{live_r['id']}/matches/paginated/")
        if ms and all(m.get("status") == "COMPLETE" for m in ms):
            st = pages(f"tournament-rounds/{live_r['id']}/standings/paginated/")
            # Só conta como concluída quando os standings já trazem os resultados (não só 0-0-0 de todos).
            if st and all(x["round_number"] == live_r["round_number"] for x in st) and any(x["match_record"] != "0-0-0" for x in st):
                done.append(live_r)
                live_r = None
    names = {p[2] for p in PLAYERS}
    standings, inks, live, hist = {}, {u: set() for u in names}, {}, {u: {} for u in names}
    for r in done:
        rows = pages(f"tournament-rounds/{r['id']}/standings/paginated/")
        assert all(x["round_number"] == r["round_number"] for x in rows)
        standings[r["round_number"]] = {x["user_event_status"]["best_identifier"]: x for x in rows}
    if not standings:
        return pre_event(ev, live_r, names)
    last = max(standings)
    last1 = max(k for k in standings if k <= SWISS)
    def latest(u):
        k = max((k for k, v in standings.items() if u in v), default=None)
        return None if k is None else standings[k][u]
    # Batalha de decks: todos os jogadores do evento, agrupados pelas tintas registradas
    deck_of, dropped, d2 = {}, set(), set()
    agg, mu = {}, {}
    cache = {}
    def matches(r):
        if r["id"] not in cache:
            cache[r["id"]] = pages(f"tournament-rounds/{r['id']}/matches/paginated/")
        return cache[r["id"]]
    for x in standings[last1].values():
        if x["user_event_status"].get("registration_status") == "DROPPED":
            dropped.add(x["player"]["id"])
    for r in [x for x in rounds1 if x["status"] in ("COMPLETE", "IN_PROGRESS")] + later:
        phase2 = r in later
        for m in matches(r):
            rel = m["player_match_relationships"]
            keys = []
            for pm in rel:
                pid = (pm.get("player") or {}).get("id")
                k = "+".join(sorted(inks_of(pm["user_event_status"]))) or "none"
                if pid is not None:
                    deck_of.setdefault(pid, k)
                    if phase2:
                        d2.add(pid)
                keys.append((pid, k))
            if phase2 or r["status"] != "COMPLETE" or m.get("status") != "COMPLETE" or m.get("match_is_bye") or len(keys) != 2:
                continue
            draw = m.get("match_is_intentional_draw") or m.get("match_is_unintentional_draw") or m.get("winning_player") is None
            for (pid, k), (oid, ok) in (keys, keys[::-1]):
                res = 2 if draw else 0 if m.get("winning_player") == pid else 1
                agg.setdefault(k, [0, 0, 0])[res] += 1
                if k != "none" and ok != "none" and k != ok:
                    mu.setdefault(f"{k}|{ok}", [0, 0, 0])[res] += 1
    decks = {}
    for pid, k in deck_of.items():
        d = decks.setdefault(k, dict(players=0, active=0, d2=0, w=0, l=0, d=0))
        d["players"] += 1
        d["active"] += pid not in dropped
        d["d2"] += pid in d2
    for k, (w, l, dr) in agg.items():
        decks.setdefault(k, dict(players=0, active=0, d2=0, w=0, l=0, d=0)).update(w=w, l=l, d=dr)
    for r in [x for x in rounds if x["status"] in ("COMPLETE", "IN_PROGRESS")]:
        for m in matches(r):
            rel = m["player_match_relationships"]
            for pm in rel:
                s = pm["user_event_status"]
                u = s["best_identifier"]
                if u not in names:
                    continue
                if inks_of(s):
                    inks[u].add(inks_of(s))
                if True:  # histórico de todas as rodadas jogadas
                    opp = next((o for o in rel if o is not pm), None)
                    me_id = (pm.get("player") or {}).get("id")
                    entry = dict(table=m.get("table_number"), status=m.get("status"), opp=None, opp_rec=None, opp_inks=None, result=None, score=None)
                    if opp:
                        ou = opp["user_event_status"]["best_identifier"]
                        prev = standings.get(r["round_number"] - 1, {}).get(ou)
                        entry.update(opp=ou, opp_rec=prev["match_record"] if prev else None, opp_inks=list(inks_of(opp["user_event_status"])) or None)
                    if m.get("match_is_bye"):
                        entry.update(result="W", status="COMPLETE", opp=None)
                    elif m.get("status") == "COMPLETE":
                        if m.get("match_is_intentional_draw") or m.get("match_is_unintentional_draw") or (m.get("winning_player") is None):
                            entry["result"] = "D"
                        else:
                            entry["result"] = "W" if m.get("winning_player") == me_id else "L"
                        if m.get("games_won_by_winner") is not None:
                            entry["score"] = f'{m["games_won_by_winner"]}-{m.get("games_won_by_loser") or 0}'
                    hist[u][r["round_number"]] = entry
                    if live_r and r["id"] == live_r["id"]:
                        live[u] = entry
    done1 = [r for r in done if r in rounds1]
    st1 = {k: v for k, v in standings.items() if k <= SWISS}
    ana = analyze(done1, matches, st1, last1, deck_of, mu, names)
    cut8 = None
    if last > SWISS:
        top = sorted(standings[last].values(), key=lambda x: x["rank"])
        if len(top) >= 9:
            cut8 = dict(pts8=top[7]["match_points"], pts9=top[8]["match_points"], n=len(top))
    ink_best = {}
    for x in standings[last].values():
        k = deck_of.get(x["player"]["id"])
        if not k or k == "none" or len(set(k.split("+"))) != 2:
            continue  # monocolor e sem deck registrado não concorrem
        b = ink_best.get(k)
        if b is None or x["rank"] < b["rank"]:
            u = x["user_event_status"]["best_identifier"]
            ink_best[k] = dict(deck=k, name=u, rank=x["rank"], rec=x["match_record"], pts=x["match_points"],
                               dropped=x["user_event_status"].get("registration_status") == "DROPPED", br=u in names)
    race, bracket = None, None
    if last > SWISS:
        race, bracket = top_cut(ev, last, standings, live_r, matches, deck_of, names, mu)
    players, missing = [], []
    for team, name, user, *src in PLAYERS:
        x = latest(user)
        if x is None:
            missing.append(name)
            continue
        deck = inks[user]
        players.append(dict(
            team=team, name=name, username=user, legal=x["player"]["best_identifier"], pid=x["player"]["id"],
            src=src[0] if src else "confirmado",
            rounds={k: dict(rank=v[user]["rank"], rec=v[user]["match_record"], pts=v[user]["match_points"]) for k, v in standings.items() if user in v},
            status=x["user_event_status"]["registration_status"],
            inks=list(next(iter(deck))) if len(deck) == 1 else None,
            live=live.get(user),
            history=hist[user],
            d2=x["player"]["id"] in d2,
            ana=ana.get(user),
        ))
    if missing:
        sys.exit(f"não localizados: {missing}")
    return dict(fetched_at=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), last_round=last,
                live_round=live_r["round_number"] if live_r else None, event_status=ev.get("display_status"),
                total=ev.get("starting_player_count") or len(standings[last]), players=players,
                decks=decks, mu=mu, day2_started=bool(later), swiss1=SWISS, swiss_total=SWISS + D2, cut8=cut8,
                race=race, bracket=bracket, ink_best=sorted(ink_best.values(), key=lambda b: b["rank"]),
                pts_hist=dict(Counter(x["match_points"] for x in standings[last1].values()
                                      if x["user_event_status"].get("registration_status") != "DROPPED")))



def pre_event(ev, live_r, names):
    """Antes da R1 terminar: confirma os inscritos e, se a R1 já foi emparelhada, mostra mesa e adversário."""
    regs = {r["best_identifier"]: r for r in pages(f"events/{EVENT}/registrations/")}
    missing = [p[1] for p in PLAYERS if p[2] not in regs]
    if missing:
        sys.exit(f"não localizados: {missing}")
    live = {}
    if live_r:
        for m in pages(f"tournament-rounds/{live_r['id']}/matches/paginated/"):
            rel = m["player_match_relationships"]
            for pm in rel:
                s = pm["user_event_status"]
                u = s["best_identifier"]
                if u not in names:
                    continue
                opp = next((o for o in rel if o is not pm), None)
                e = dict(table=m.get("table_number"), status=m.get("status"), opp=None, opp_rec=None, opp_inks=None, result=None, score=None)
                if opp:
                    e.update(opp=opp["user_event_status"]["best_identifier"], opp_inks=list(inks_of(opp["user_event_status"])) or None)
                if m.get("match_is_bye"):
                    e.update(result="W", status="COMPLETE", opp=None)
                elif m.get("status") == "COMPLETE" and m.get("winning_player") is not None:
                    e["result"] = "W" if m.get("winning_player") == (pm.get("player") or {}).get("id") else "L"
                    if m.get("games_won_by_winner") is not None:
                        e["score"] = f'{m["games_won_by_winner"]}-{m.get("games_won_by_loser") or 0}'
                live[u] = e
                if inks_of(s):
                    live[u]["my_inks"] = list(inks_of(s))
    players = []
    for team, name, user, *src in PLAYERS:
        lv = live.get(user)
        players.append(dict(team=team, name=name, username=user, legal=user, pid=None, rounds={}, src=src[0] if src else "confirmado",
                            status=regs[user].get("registration_status"), inks=(lv or {}).get("my_inks"),
                            live=lv, history={live_r["round_number"]: lv} if lv and live_r else {}, d2=False, ana=None))
    return dict(fetched_at=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), last_round=0,
                live_round=live_r["round_number"] if live_r else None, event_status=ev.get("display_status"),
                total=ev.get("starting_player_count") or ev.get("registered_user_count") or len(regs), players=players,
                decks={}, mu={}, day2_started=False, swiss1=SWISS, swiss_total=SWISS + D2, cut8=None,
                race=None, bracket=None, ink_best=[], pts_hist={})

def page(name):
    """Lê um modelo e adapta ao evento escolhido (URL dos dados, nome do evento, rodadas do dia 2, programação)."""
    h = (HERE / name).read_text(encoding="utf-8")
    other = ('<a class="pill" href="../me2/brasileiros/" style="text-decoration:none;color:var(--fg);font-weight:600">Main Event 2 →</a>'
             if KEY == "me1" else
             '<a class="pill" href="../../brasileiros/" style="text-decoration:none;color:var(--fg);font-weight:600">← Main Event 1</a>')
    top8 = (" Os 8 primeiros após a R15 vão ao top cut eliminatório (a Pastimes anuncia melhor de 5; o Play Hub está configurado"
            " em melhor de 3): quartas (1º x 8º, 4º x 5º, 2º x 7º, 3º x 6º), semifinal e final." if KEY == "me1" else
            f" O Play Hub não tem fase eliminatória neste evento: vale a classificação após a R{SWISS + D2}.")
    if KEY != "me1":
        n = SWISS + D2
        h = (h.replace("Main Event 1", C["label"]).replace("events/1323660", f"events/{EVENT}")
              .replace("O Dia 2 tem 7 rodadas suíças (R9 a R15)", f"O Dia 2 tem {D2} rodadas suíças (R9 a R{n})")
              .replace("após a R15", f"após a R{n}").replace("/dlc-tampa/og.png", "/dlc-tampa/og.png"))
    h = (h.replace(BASE_URL + "dlc-tampa.json", BASE_URL + C["json"]).replace("__SCHED__", C["sched"])
          .replace("__OTHER__", other).replace("__TOP8TXT__", top8))
    return h


def main():
    data = collect()
    if "--json" in sys.argv:
        dst = sys.argv[sys.argv.index("--json") + 1]
        Path(dst).write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        print(f"{KEY}: R{data['last_round']} concluída · {'R' + str(data['live_round']) + ' em andamento' if data['live_round'] else 'nenhuma rodada em andamento'} · {dst}")
        return
    html = page("template.html").replace("__DATA__", json.dumps(data, ensure_ascii=False))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(html, encoding="utf-8")
    page2 = OUT.parent.parent / "confrontos" / "index.html"
    page2.parent.mkdir(parents=True, exist_ok=True)
    page2.write_text(page("confrontos.html").replace("__DATA__", json.dumps(data, ensure_ascii=False)), encoding="utf-8")
    home = OUT.parent.parent / "index.html"
    home.write_text('<!doctype html><meta charset="utf-8"><title>DLC Tampa · Inkwell</title><meta http-equiv="refresh" content="0;url=brasileiros/"><link rel="canonical" href="brasileiros/"><a href="brasileiros/">Brasileiros no DLC Tampa</a>', encoding="utf-8")
    page5 = OUT.parent.parent / "top8" / "index.html"
    page5.parent.mkdir(parents=True, exist_ok=True)
    page5.write_text(page("top8.html").replace("__DATA__", json.dumps(data, ensure_ascii=False)), encoding="utf-8")
    page4 = OUT.parent.parent / "analise" / "index.html"
    page4.parent.mkdir(parents=True, exist_ok=True)
    page4.write_text(page("analise.html").replace("__DATA__", json.dumps(data, ensure_ascii=False)), encoding="utf-8")
    page3 = OUT.parent.parent / "decks" / "index.html"
    page3.parent.mkdir(parents=True, exist_ok=True)
    page3.write_text(page("decks.html").replace("__DATA__", json.dumps(data, ensure_ascii=False)), encoding="utf-8")
    print(f"R{data['last_round']} concluída, {'R' + str(data['live_round']) + ' em andamento' if data['live_round'] else 'nenhuma rodada em andamento'} · {len(data['players'])} jogadores · {OUT}")


if __name__ == "__main__":
    main()
