"""Decklists Core do Mundial 2026: validação contra o catálogo do Inkwell, conciliação com o roster e metagame.

Entrada: decklists_transcricao.json (38 listas transcritas pelo usuário a partir de capturas; NÃO é fonte oficial).
Saída:   decklists.json (normalizado, com IDs e status), decklists.csv, decklists_auditoria.md

Regras:
- Nenhuma carta é corrigida sem evidência: só normalizações tipográficas (aspas, maiúsculas, espaços).
  Nome que não bate exatamente fica "não resolvido", com candidatos sugeridos, e a lista fica "com pendência".
- Legalidade Core pelo site/data/legality.json; tinta de cada carta tem de caber nas tintas declaradas do deck.
- Jogador ligado ao roster do Play Hub só por igualdade de nickname normalizado; divergência fica registrada.
- Arquétipo é rótulo de trabalho do usuário e não muda a identidade da lista.
"""
from __future__ import annotations

import csv
import difflib
import hashlib
import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SRC = HERE / "decklists_transcricao.json"
OUT_JSON = HERE / "decklists.json"
OUT_CSV = HERE / "decklists.csv"
OUT_MD = HERE / "decklists_auditoria.md"
INKS = ("Amber", "Amethyst", "Emerald", "Ruby", "Sapphire", "Steel")
# Correções com evidência (registradas na auditoria). Nunca adicionar sem justificativa verificável.
CORRECTIONS = {
    "Stegmut - Clumsy Dinosaur": ("Stegmutt - Clumsy Dinosaur",
                                  "grafia do catálogo (Stegmutt, com dois t); não existe carta 'Stegmut'; mesma versão 'Clumsy Dinosaur'"),
}
PLAYER_ALIASES = {
    "MTM-Booxsb": ("MTM-Baoxsb", "provável erro de transcrição (1 caractere); única correspondência no roster oficial"),
}
VARIANT_RE = re.compile(r"\s*\((alternate art|enchanted|epic|iconic|promo|foil|oversized)[^)]*\)\s*$", re.I)


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKC", s or "").replace("’", "'").replace("‘", "'").replace("–", "-").replace("—", "-").replace("\u2010", "-").replace("\u2011", "-")
    s = VARIANT_RE.sub("", s)
    return re.sub(r"\s+", " ", s).strip().lower()


def norm_nick(s: str) -> str:
    s = unicodedata.normalize("NFKC", s or "")
    s = "".join(ch for ch in s if unicodedata.category(ch)[0] in "LNPZ")  # tira emojis/bandeiras
    return re.sub(r"\s+", " ", s).strip().lower()


def load_catalog():
    cards = json.loads((ROOT / "site/data/cards.json").read_text(encoding="utf-8"))["cards"]
    legal = json.loads((ROOT / "site/data/legality.json").read_text(encoding="utf-8"))["formats"]["core"]
    by = defaultdict(list)
    for c in cards:
        if c.get("name_en"):
            by[norm(c["name_en"])].append(c)
    return by, legal


def ink_set(v):
    return {x.strip() for x in re.split(r"[,/]", v or "") if x.strip() in INKS}


def resolve(name, by, legal):
    key = norm(name)
    hits = by.get(key) or []
    if not hits:
        cand = difflib.get_close_matches(key, by.keys(), n=3, cutoff=0.82)
        return dict(status="não resolvido", candidates=[by[k][0]["name_en"] for k in cand])
    core = [c for c in hits if c["set_code"] in legal["legal_sets"]]
    pick = sorted(core or hits, key=lambda c: (c["set_code"], int(re.sub(r"\D", "", c["card_number"]) or 0)))[0]
    inks = set()
    for c in hits:
        inks |= ink_set(c.get("ink_color"))
    return dict(
        status="ok" if name == pick["name_en"] else "ok (normalizado)",
        catalog_name=pick["name_en"], card_id=pick["card_id"], printings=sorted({c["card_id"] for c in hits}),
        core_legal=bool(core), inks=sorted(inks), cost=pick.get("ink_cost"), type=card_type(pick),
        inkable=pick.get("inkable"),
    )


def card_type(c):
    """Song for every song: the catalogue files some as type Action with classification Song, others as type Song."""
    t = c.get("card_type")
    if t == "Song" or "song" in (c.get("classification") or "").lower() or "sing this song" in (c.get("ability_text_raw") or "").lower():
        return "Song"
    return t


def deck_hash(cards):
    body = "\n".join(f"{c['quantity']} {norm(c['card'])}" for c in sorted(cards, key=lambda c: norm(c["card"])))
    return hashlib.sha256(body.encode()).hexdigest()[:12]


def validate(src=None, roster=None):
    src = src or json.loads(SRC.read_text(encoding="utf-8"))
    by, legal = load_catalog()
    roster = roster if roster is not None else json.loads((HERE / "snapshot.json").read_text(encoding="utf-8"))["players"]
    rnick = {norm_nick(p["nickname"]): p for p in roster}
    decks = []
    for d in src["decks"]:
        inks = [i.strip() for i in d["inks"].split("/")]
        issues, lines = [], []
        seen = Counter()
        for c in d["cards"]:
            fixed = CORRECTIONS.get(c["card"])
            r = resolve(fixed[0] if fixed else c["card"], by, legal)
            if fixed and r["status"] != "não resolvido":
                r.update(status="corrigido", correction=fixed[1])
            seen[norm(c["card"])] += c["quantity"]
            line = dict(quantity=c["quantity"], card=c["card"], **r)
            if r["status"] == "não resolvido":
                issues.append(f"carta não encontrada no catálogo: {c['card']}" + (f" (candidatas: {', '.join(r['candidates'])})" if r["candidates"] else ""))
            else:
                if not r["core_legal"]:
                    issues.append(f"sem impressão legal no Core: {c['card']}")
                if r["inks"] and not set(r["inks"]) <= set(inks):
                    issues.append(f"tinta fora do deck ({'/'.join(r['inks'])}): {c['card']}")
            lines.append(line)
        for k, q in seen.items():
            if q > legal["default_copy_limit"]:
                issues.append(f"mais de {legal['default_copy_limit']} cópias: {k} ({q})")
        total = sum(c["quantity"] for c in d["cards"])
        if total < legal["minimum_deck_size"]:
            issues.append(f"{total} cartas (mínimo {legal['minimum_deck_size']})")
        if total != d.get("total", total):
            issues.append(f"total declarado {d.get('total')} difere da soma {total}")
        if len(inks) > legal["maximum_ink_colors"]:
            issues.append(f"{len(inks)} tintas")
        alias = PLAYER_ALIASES.get(d["player"])
        p = rnick.get(norm_nick(alias[0] if alias else d["player"]))
        player = dict(transcribed=d["player"])
        if p and alias:
            player.update(id=p["id"], nickname=p["nickname"], match="provável", note=alias[1])
        elif p:
            player.update(id=p["id"], nickname=p["nickname"], match="exato" if p["nickname"] == d["player"] else "normalizado")
        else:
            close = difflib.get_close_matches(norm_nick(d["player"]), rnick.keys(), n=1, cutoff=0.75)
            player.update(id=None, match="não casado", suggestion=rnick[close[0]]["nickname"] if close else None)
            issues.append(f"jogador não casado com o roster: {d['player']}" + (f" (provável {rnick[close[0]]['nickname']}, não confirmado)" if close else ""))
        decks.append(dict(
            source_ref=f"parte {d['part']}, slide {d['slide']}", player=player, archetype=d["archetype"], inks=inks,
            format="core", total=total, hash=deck_hash(d["cards"]), cards=lines, issues=issues,
            status="consistente" if not issues else "com pendência",
            verification="transcrição do usuário, não validada em fonte primária",
        ))
    ids = Counter(d["player"].get("id") for d in decks if d["player"].get("id"))
    for d in decks:
        if d["player"].get("id") and ids[d["player"]["id"]] > 1:
            d["issues"].append("jogador com mais de uma lista Core")
            d["status"] = "com pendência"
    return decks


def roster_coverage(decks, roster):
    have = {d["player"].get("id") for d in decks}
    return [p["nickname"] for p in roster if p["id"] not in have]


def overlap(a, b):
    qa = Counter({norm(c["card"]): c["quantity"] for c in a["cards"]})
    qb = Counter({norm(c["card"]): c["quantity"] for c in b["cards"]})
    return sum((qa & qb).values()) / 60


def diff(a, b):
    qa = {c["catalog_name"] if c.get("catalog_name") else c["card"]: c["quantity"] for c in a["cards"]}
    qb = {c["catalog_name"] if c.get("catalog_name") else c["card"]: c["quantity"] for c in b["cards"]}
    return sorted((k, qa.get(k, 0), qb.get(k, 0)) for k in set(qa) | set(qb) if qa.get(k, 0) != qb.get(k, 0))


def metagame(decks):
    n = len(decks)
    arch = Counter(d["archetype"] for d in decks)
    inks = Counter("/".join(d["inks"]) for d in decks)
    cards = defaultdict(lambda: dict(decks=0, copies=0, archetypes=Counter()))
    for d in decks:
        for c in d["cards"]:
            k = c.get("catalog_name") or c["card"]
            cards[k]["decks"] += 1
            cards[k]["copies"] += c["quantity"]
            cards[k]["archetypes"][d["archetype"]] += 1
    card_rows = sorted(({"card": k, "card_id": next((c.get("card_id") for d in decks for c in d["cards"] if (c.get("catalog_name") or c["card"]) == k), None),
                         "decks": v["decks"], "share": round(v["decks"] / n, 3), "copies": v["copies"],
                         "avg_copies_when_played": round(v["copies"] / v["decks"], 2),
                         "archetypes": dict(v["archetypes"])} for k, v in cards.items()),
                       key=lambda r: (-r["decks"], -r["copies"], r["card"]))
    groups = defaultdict(list)
    for d in decks:
        groups[d["hash"]].append(d["player"]["transcribed"])
    identical = [v for v in groups.values() if len(v) > 1]
    per_arch = {}
    for a in arch:
        ds = [d for d in decks if d["archetype"] == a]
        core = Counter()
        for d in ds:
            for c in d["cards"]:
                core[c.get("catalog_name") or c["card"]] += 1
        pairs = [(x["player"]["transcribed"], y["player"]["transcribed"], round(overlap(x, y), 3)) for x, y in combinations(ds, 2)]
        per_arch[a] = dict(
            decks=len(ds), inks=sorted({"/".join(d["inks"]) for d in ds}),
            core_cards=sorted(k for k, v in core.items() if v == len(ds)),
            flex_cards=sorted((k, v) for k, v in core.items() if v < len(ds)),
            mean_overlap=round(sum(p[2] for p in pairs) / len(pairs), 3) if pairs else None,
            most_similar=max(pairs, key=lambda p: p[2]) if pairs else None,
            least_similar=min(pairs, key=lambda p: p[2]) if pairs else None,
        )
    return dict(decks=n, archetypes=dict(arch.most_common()), inks=dict(inks.most_common()), cards=card_rows,
                identical_lists=identical, per_archetype=per_arch)


def write_outputs(decks, meta):
    data = dict(
        schema_version=1, event_id=1294131, format="core",
        provenance=dict(
            type="transcrição do usuário", detail="38 capturas enviadas pelo usuário (dois carrosséis de 19)", official=False,
            primary_source="não acessível",
            chain=[
                dict(step="coleta oficial", where="Play Hub, evento 1294131",
                     url="https://tcg.ravensburgerplay.com/events/1294131",
                     evidence="configuração do evento: decklist_status PUBLISHED, decklists_on_spicerack true; listas não expostas na página pública",
                     status="confirmado (metadado), conteúdo não acessível"),
                dict(step="primeira publicação pública localizada", where="InkDecks, 'Disney Lorcana World Championship Core Decklists @ Fanfinity'",
                     url="https://inkdecks.com/lorcana-tournaments/disney-lorcana-world-championship-core-decklists-tournament-decks-364486",
                     evidence="38 listas, mesmos 38 jogadores e mesma distribuição de tintas (11/10/6/5/4/1/1); a ordem dos carrosséis acompanha a da página",
                     status="terceiros; cartas não conferidas (páginas das listas bloqueadas pelo Cloudflare; termos restringem reuso)"),
                dict(step="reprodução", where="carrosséis em redes sociais (capturas enviadas ao Inkwell)", status="reprodução"),
            ]),
        decks=decks, metagame=meta,
    )
    OUT_JSON.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    with OUT_CSV.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["player_transcribed", "player_id", "archetype", "inks", "deck_hash", "quantity", "card_transcribed",
                    "catalog_name", "card_id", "status", "core_legal", "card_inks"])
        for d in decks:
            for c in d["cards"]:
                w.writerow([d["player"]["transcribed"], d["player"].get("id") or "", d["archetype"], "/".join(d["inks"]),
                            d["hash"], c["quantity"], c["card"], c.get("catalog_name", ""), c.get("card_id", ""), c["status"],
                            c.get("core_legal", ""), "/".join(c.get("inks") or [])])
    return data


def audit_md(decks, meta):
    L = ["# Auditoria das decklists Core — Mundial 2026", "",
         "Fonte: transcrição do usuário de 38 capturas. **Fonte primária: não localizada.** Não é publicação oficial.", ""]
    ok = sum(d["status"] == "consistente" for d in decks)
    L += [f"- Listas: {len(decks)} · consistentes: {ok} · com pendência: {len(decks) - ok}",
          f"- Exemplares: {sum(d['total'] for d in decks)}",
          f"- Jogadores casados com o roster: {sum(1 for d in decks if d['player'].get('id'))}/{len(decks)}",
          f"- Listas idênticas: {'; '.join(' = '.join(g) for g in meta['identical_lists']) or 'nenhuma'}", ""]
    L += ["## Pendências por lista", ""]
    for d in decks:
        if d["issues"]:
            L.append(f"- **{d['player']['transcribed']}** ({d['archetype']}, {d['source_ref']}): " + "; ".join(d["issues"]))
    if ok == len(decks):
        L.append("- Nenhuma.")
    corr = sorted({(c["card"], c["catalog_name"], c["correction"]) for d in decks for c in d["cards"] if c["status"] == "corrigido"})
    L += ["", "## Correções com evidência", ""] + ([f"- `{a}` → `{b}`: {why}" for a, b, why in corr] or ["- Nenhuma."])
    al = [(d["player"]["transcribed"], d["player"]["nickname"], d["player"]["note"]) for d in decks if d["player"].get("match") == "provável"]
    L += ["", "## Jogadores com identificação provável", ""] + ([f"- `{a}` → `{b}`: {why}" for a, b, why in al] or ["- Nenhum."])
    norm_lines = sorted({(c["card"], c["catalog_name"]) for d in decks for c in d["cards"] if c["status"] == "ok (normalizado)"})
    L += ["", "## Normalizações tipográficas (sem mudança de carta)", ""] + ([f"- `{a}` → `{b}`" for a, b in norm_lines] or ["- Nenhuma."])
    L += ["", "## Arquétipos (rótulos de trabalho)", ""] + [f"- {k}: {v}" for k, v in meta["archetypes"].items()]
    return "\n".join(L) + "\n"


def main(argv):
    decks = validate()
    meta = metagame(decks)
    write_outputs(decks, meta)
    OUT_MD.write_text(audit_md(decks, meta), encoding="utf-8")
    bad = [d for d in decks if d["issues"]]
    print(f"{len(decks)} listas · {len(bad)} com pendência · {sum(d['total'] for d in decks)} cartas")
    for d in bad:
        print(" -", d["player"]["transcribed"], "|", "; ".join(d["issues"]))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
