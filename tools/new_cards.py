#!/usr/bin/env python3
"""Every day: the printings Lorcast has and our catalog doesn't, added with picture and scanner fingerprint.

    python tools/new_cards.py --dry-run                 only say what would happen
    python tools/new_cards.py --report /tmp/r.json      add them (the workflow new-cards.yml, on a branch, never on main)
    python tools/new_cards.py --input lorcast.json      a saved answer ({"sets": [...], "cards": {code: [...]}}) instead of the network

A printing goes in only when all of this holds:
  * its id, by the numbering our catalog already uses, is not there, and nobody has reviewed it before
    (tools/lorcast_reviewed.json: the printings Lorcast numbers in its own way, that we have under another id);
  * its set is out, or comes out within DAYS_BEFORE days (earlier, numbers and pictures still change);
  * it has a real picture of a card that no other new card shares.
What doesn't fit a rule is never guessed: it is reported as "a decidir" and stays out of the catalog. That holds for a
set code we never saw, a number that shows up in a main set long after release (so far always a quest card or a variant
we have under another id) and a promo we already have in the same set under another number.
Cards already in the catalog are never changed.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import re
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import add_lorcast_cards as A  # noqa: E402

REVIEWED = Path(__file__).resolve().parent / "lorcast_reviewed.json"
DAYS_BEFORE = 14   # prerelease week, with a margin
LATE = 60          # days after a main set's release when a new number in it is no longer normal
PROMO = re.compile(r"^(P\d+|C\d+|CC\d+|PD\d+|DIS|RPH)$")
API = "https://api.lorcast.com/v0/sets"


def our_id(code: str, number: str) -> str | None:
    if code.isdigit():
        return f"LOR{code}-{number}"
    if PROMO.match(code):
        return f"DLPC1-{number}-{code}"
    if re.match(r"^Q\d+$", code):
        return f"{code}-{number}"
    return f"D23C-{number}" if code == "D23" else None


def full_name(lc: dict) -> str:
    return f"{lc['name']} - {lc['version']}" if lc.get("version") else lc["name"]


def plan(sets: list[dict], by_set: dict[str, list[dict]], cards: list[dict], reviewed: dict, today: date) -> dict:
    """What to add, what waits for its release and what a person has to decide. Touches nothing."""
    have = {c["card_id"] for c in cards}
    taken = {i.lower() for i in have}   # 12S and 12s are the same number; the hyphen stays (LOR14-1 is not LOR1-41)
    promo_names = {(c["card_id"].rsplit("-", 1)[-1], A.key(c["name_en"])): c["card_id"] for c in cards if c["card_id"].startswith("DLPC1-")}
    add, waiting, decide = [], [], []
    for s in sets:
        code = str(s["code"])
        skip = reviewed.get(code, {}).get("numbers", [])
        if skip == "*":
            continue
        try:
            out = date.fromisoformat((s.get("released_at") or "")[:10])
        except ValueError:
            out = None
        new_main = code.isdigit() and not any(i.startswith(f"LOR{code}-") for i in have)
        for lc in by_set.get(code, []):
            num = str(lc.get("collector_number") or "").strip()
            cid = our_id(code, num) if num else None
            if (cid and cid.lower() in taken):
                continue
            if num in skip:
                continue
            if our_id(code, "1") is None:   # one line for the whole set, not one per card
                if not any(r["set"] == code for r in decide):
                    n = sum(str(x.get("collector_number") or "").strip() not in skip for x in by_set[code])
                    decide.append({"set": code, "set_name": s.get("name"), "number": "", "id": None, "name": f"{s.get('name')} ({n} cartas)", "card": lc,
                                   "why": "coleção sem numeração definida no nosso catálogo"})
                continue
            row = {"set": code, "set_name": s.get("name"), "number": num, "id": cid, "name": full_name(lc), "card": lc}
            twin = promo_names.get((code, A.key(full_name(lc)))) if PROMO.match(code) else None
            if not cid:
                decide.append({**row, "why": "sem número"})
            elif not re.match(r"^[A-Z0-9]+-[0-9A-Za-z-]+$", cid):
                decide.append({**row, "why": "número com formato desconhecido"})
            elif twin:
                decide.append({**row, "why": f"parece ser a {twin}, com outro número"})
            elif out is None or out > today + timedelta(days=DAYS_BEFORE):
                waiting.append({**row, "why": f"sai em {out}" if out else "sem data de lançamento"})
            elif code.isdigit() and not new_main and out < today - timedelta(days=LATE):
                decide.append({**row, "why": "número novo em coleção antiga: confira se já existe com outro número"})
            else:
                add.append(row)
    seen: dict[str, int] = {}
    for r in add:
        seen[r["id"]] = seen.get(r["id"], 0) + 1
    decide += [{**r, "why": "duas cartas com o mesmo número"} for r in add if seen[r["id"]] > 1]
    return {"add": [r for r in add if seen[r["id"]] == 1], "waiting": waiting, "decide": decide}


def picture_problem(blob: bytes) -> str | None:
    """None when the bytes are a whole, upright card picture."""
    from PIL import Image
    try:
        im = Image.open(io.BytesIO(blob)); im.load()
    except Exception as e:   # noqa: BLE001  (Pillow raises many kinds)
        return f"imagem ilegível ({type(e).__name__})"
    w, h = im.size
    if w < 400:
        return f"imagem pequena ({w}×{h})"
    if not .69 < w / h < .74 and not .69 < h / w < .74:   # 63 × 88 mm; locations come lying down in some sources
        return f"proporção {w}×{h} não é de carta"
    if max(hi - lo for lo, hi in im.convert("RGB").resize((25, 35)).getextrema()) < 40:
        return "imagem lisa, sem arte"
    return None


def fetch(get=A.get) -> tuple[list[dict], dict[str, list[dict]]]:
    def ask(url):
        for n in range(4):
            try:
                time.sleep(.15 + 3 * n)
                return json.loads(get(url))
            except Exception as e:   # noqa: BLE001
                last = e
        raise RuntimeError(f"Lorcast did not answer {url}: {last}")
    sets = ask(API)["results"]
    return sets, {str(s["code"]): ask(f"{API}/{s['code']}/cards") for s in sets}


def apply(p: dict, data: dict, manifest: dict, images: Path, get=A.get) -> None:
    """Adds the planned cards to data and manifest and writes their pictures. A card without a good picture waits."""
    by_name, good, blobs = A.references(data["cards"]), [], {}
    for r in p["add"]:
        card, base = A.make_card(r["card"], r["id"], by_name)
        why = "sem imagem no Lorcast ainda"
        if card["image_url"]:
            try:
                blobs[r["id"]] = get(card["image_url"]); why = picture_problem(blobs[r["id"]])
            except Exception as e:   # noqa: BLE001  (one picture must not stop the rest; it is tried again tomorrow)
                why = f"imagem não baixou ({type(e).__name__})"
        if why:
            p["waiting"].append({**r, "why": why})
        else:
            good.append((r, card, base, hashlib.sha256(blobs[r["id"]]).hexdigest()))
    shas = [g[3] for g in good]
    images.mkdir(parents=True, exist_ok=True)
    p["add"] = []
    for r, card, base, sha in good:
        if shas.count(sha) > 1:   # a "coming soon" picture, the same for every card
            p["waiting"].append({**r, "why": "mesma imagem em mais de uma carta"}); continue
        (images / Path(card["image_file"]).name).write_bytes(blobs[r["id"]])
        manifest[r["id"]] = {"display_name": card["name_en"], "image_file": card["image_file"], "image_url": card["image_url"],
                             "status": "downloaded", "sha256": sha, "source": "lorcast"}
        data["cards"].append(card)
        if not any(s.get("code") == card["set_code"] for s in data["sets"]):
            data["sets"].append({"code": card["set_code"], "name_en": r["set_name"] or card["set_code"], "name_pt": None})
            p.setdefault("new_sets", []).append(f"{card['set_code']} ({r['set_name']})")
        p["add"].append({**r, "name": card["name_en"], "rules_from": base["card_id"] if base else None})


def report(p: dict) -> str:
    """The pull request's text."""
    line = lambda r: f"- `{r['id'] or '/'.join(x for x in (r['set'], r['number']) if x)}` {r['name']}"  # noqa: E731
    fold = lambda t, rows: f"\n<details><summary>{t} ({len(rows)})</summary>\n\n" + "\n".join(rows[:400]) + "\n\n</details>\n" if rows else ""  # noqa: E731
    out = [f"**{len(p['add'])} carta(s) nova(s)** do Lorcast, com imagem e índice do scanner do site. As cartas antigas não mudam.\n"]
    if p.get("new_sets"):
        out.append("**Coleção nova:** " + ", ".join(p["new_sets"]) + ". Antes do merge, decidir a data em que ela vale no Core (`site/data/legality.json`).\n")
    out.append(fold("Entram", [line(r) + (f" · regras de {r['rules_from']}" if r.get("rules_from") else " · texto do Lorcast") for r in p["add"]]))
    out.append(fold("A decidir, ficaram de fora", [f"{line(r)}: {r['why']}" for r in p["decide"]]))
    out.append(fold("Esperando data ou imagem", [f"{line(r)}: {r['why']}" for r in p["waiting"]]))
    out.append("\nO iPhone só conhece estas cartas na próxima versão do app. Nada aqui entra sozinho: o merge é manual.\n")
    return "".join(out)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dry-run", action="store_true"); ap.add_argument("--input", type=Path); ap.add_argument("--report", type=Path)
    a = ap.parse_args(argv)
    if a.input:
        d = json.loads(a.input.read_text(encoding="utf-8")); sets, by_set = d["sets"], d["cards"]
    else:
        sets, by_set = fetch()
    if len(sets) < 20 or sum(map(len, by_set.values())) < 3000:
        print("Lorcast answered only in part: nothing done"); return 1
    data = json.loads(A.CARDS.read_text(encoding="utf-8"))
    today = (datetime.now(timezone.utc) - timedelta(hours=3)).date()
    p = plan(sets, by_set, data["cards"], json.loads(REVIEWED.read_text(encoding="utf-8")), today)
    if p["add"] and not a.dry_run:
        manifest = json.loads(A.MANIFEST.read_text(encoding="utf-8"))
        apply(p, data, manifest, A.IMAGES)
        if p["add"]:
            A.CARDS.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            A.MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    text = report(p); print(text)
    if a.report:
        a.report.write_text(json.dumps({"added": len(p["add"]), "decide": len(p["decide"]), "waiting": len(p["waiting"]), "text": text,
                                        "ids": sorted(r["id"] for r in p["add"])}, ensure_ascii=False), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
