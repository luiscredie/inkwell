"""Games the players sent to the site (game_logs), for coaching players whose replays are not on this PC.

The site log has the actions of both players (ink, play, shift, quest, sing, challenge, damage, banish, lore) and the
lore at the end of each turn, but not the hands or the draws. digest() rebuilds the board from the actions and gives
the same (text, facts, seen, inkable) as coach_auto.digest, with no hand facts: a comment can never rest on the hand.
On the site the player is always p1.
"""
import collections, json, pathlib, re

HERE = pathlib.Path(__file__).resolve().parent
CARDS = HERE.parents[1] / "site/data/cards.json"
RULES = """Notes for reading this digest (rebuilt from the game log the player sent to the site):
- The player's HAND and DRAWS are NOT known. Never mention cards in hand, what could have been inked or played instead,
  or a missed ink drop. Judge only what the log shows: questing, singing, challenging, order of plays, board choices.
- The board is rebuilt from the actions and may miss effects that the log does not show (abilities, readying effects).
  When a point depends on such an effect, do not make it.
- "ink" counts the cards the player put in the inkwell. One ink can be added per turn.
- A character that just entered play (~) cannot quest or challenge yet. * means exerted at the end of the turn.
- Only exerted characters can be challenged. Songs can be sung for free by exerting a character of enough cost.
- Card texts decide: Ward, Resist, Evasive, Bodyguard, cost reductions, "can't ready" and similar change what was possible."""

_cards = None


def catalog():
    """card_id -> (name, type, cost, inkable, strength, willpower, lore)"""
    global _cards
    if _cards is None:
        _cards = {}
        for c in json.loads(CARDS.read_bytes())["cards"]:
            name = re.sub(r"\s*\((?:Enchanted|Iconic|Epic|Promo|Alternate Art)[^)]*\)$", "", c.get("name_en") or "").strip()
            _cards[c["card_id"]] = (name or c["card_id"], c.get("card_type") or "", c.get("ink_cost"), bool(c.get("inkable")),
                                    c.get("strength"), c.get("willpower"), c.get("lore"))
    return _cards


def name(cid):
    return catalog().get(cid, (cid,))[0]


def digest(log):
    """(text, facts by the player's site turn, names seen, {name: (cost, inkable)}) from a site game log."""
    cat = catalog()
    field = {"p1": [], "p2": []}
    ink = {"p1": 0, "p2": 0}
    lines, facts, seen, inkable = [], {}, set(), {}
    me = next((p for p in log.get("players", []) if p.get("seat") == "p1"), {})
    res = log.get("result") or {}
    won = res.get("winner") == "p1"
    lore = res.get("final_lore") or {}
    head = (f"Result for the player: {'win' if won else 'loss' if res.get('winner') else 'unknown'}"
            f"{' by concession' if res.get('reason') == 'concede' else ''}. Final lore {lore.get('p1')}-{lore.get('p2')}. "
            f"The player went {'first' if me.get('went_first') else 'second'} and mulliganed {me.get('mulligan_count', '?')} cards.")

    def label(c):
        st = cat.get(c["id"], (None,) * 7)
        return f"{c['name']}{'*' if c['exerted'] else ''}{'~' if c['new'] else ''}[{st[4]}/{st[5]} lore {st[6]}{' damage ' + str(c['damage']) if c['damage'] else ''}]"

    def find(side, cid, ready=None):
        for c in field[side]:
            if c["id"] == cid and (ready is None or c["exerted"] != ready):
                return c
        return None

    def board(side):
        return ", ".join(map(label, field[side])) or "-"

    for t in log.get("turns") or []:
        n, p = t.get("number"), t.get("player")
        if p not in field:
            continue
        o = "p2" if p == "p1" else "p1"
        for c in field[p]:  # the active player readies and their characters dry
            c["exerted"], c["new"] = False, False
        inked, played, done = False, [], set()
        if p == "p1":
            lines.append(f"\n== PLAYER TURN {n}: start: ink {ink['p1']} (opponent ink {ink['p2']})\n"
                         f"    player board: {board('p1')}\n    opponent board: {board('p2')}")
        else:
            lines.append(f"\n== OPPONENT TURN {n}")
        for a in t.get("actions") or []:
            typ, by, cid = a.get("type"), a.get("by"), a.get("card_id")
            key = (typ, by, cid, json.dumps(a.get("targets")), a.get("t"))
            if typ in ("challenge", "banish", "damage") and key in done:
                continue  # the site log repeats some challenges and their banishes
            done.add(key)
            nm = name(cid) if cid else ""
            if cid:
                seen.add(nm)
                st = cat.get(cid)
                if st and by == "p1":
                    inkable[nm] = (st[2], st[3])
            side = by if by in field else p
            if typ == "ink":
                ink[side] += 1
                inked = inked or side == "p1"
                lines.append(f"  {('player' if side == 'p1' else 'opponent')} adds to ink" + (f" {nm}" if side == "p1" and cid else ""))
                continue
            if typ in ("play", "shift"):
                kind = cat.get(cid, (None, ""))[1]
                if typ == "shift":
                    base = next((name(x) for x in a.get("targets") or []), "")
                    old = next((c for c in field[side] if c["name"] == base), None)
                    if old:
                        old.update(id=cid, name=nm)
                    else:
                        field[side].append({"id": cid, "name": nm, "exerted": False, "new": False, "damage": 0})
                elif kind in ("Character", "Location") or kind.startswith("Character"):
                    field[side].append({"id": cid, "name": nm, "exerted": False, "new": kind.startswith("Character"), "damage": 0})
                if side == "p1":
                    played.append(nm)
                lines.append(f"  {('player' if side == 'p1' else 'opponent')} {'shifts' if typ == 'shift' else 'plays'} {nm}"
                             + (f" onto {base}" if typ == "shift" else ""))
            elif typ == "quest":
                c = find(side, cid, ready=True)
                if c:
                    c["exerted"] = True
                lines.append(f"  {('player' if side == 'p1' else 'opponent')} quests with {nm} (+{a.get('value')} lore, now {a.get('lore_after', {}).get('p1')}-{a.get('lore_after', {}).get('p2')})")
            elif typ == "sing":
                if side == "p1":
                    played.append(nm)
                singer = re.sub(r"^sung by\s+", "", a.get("text") or "").strip()
                c = next((x for x in field[side] if x["name"] == singer and not x["exerted"]), None)
                if c:
                    c["exerted"] = True
                lines.append(f"  {('player' if side == 'p1' else 'opponent')} sings {nm}" + (f" with {singer}" if singer else ""))
            elif typ == "challenge":
                c = find(side, cid, ready=True)
                if c:
                    c["exerted"] = True
                m = re.search(r"\((\d+) dealt, (\d+) taken\)", a.get("text") or "")
                if m:  # damage both ways; a banish that follows removes the card
                    if c:
                        c["damage"] += int(m.group(2))
                    for x in (a.get("targets") or [])[:1]:
                        tgt = next((t2 for t2 in field["p2" if side == "p1" else "p1"] if t2["id"] == x), None)
                        if tgt:
                            tgt["damage"] += int(m.group(1))
                tg = ", ".join(name(x) for x in a.get("targets") or [])
                lines.append(f"  {('player' if side == 'p1' else 'opponent')} challenges {tg} with {nm}" + (f" {a['text']}" if a.get("text") else ""))
            elif typ == "damage":
                for x in a.get("targets") or []:
                    tgt = next((c for s in (("p2", "p1") if side == "p1" else ("p1", "p2")) for c in field[s] if c["id"] == x), None)
                    if tgt:
                        tgt["damage"] += int(a.get("value") or 0)
                lines.append(f"  {nm or ('player' if side == 'p1' else 'opponent')} deals {a.get('value')} damage to {', '.join(name(x) for x in a.get('targets') or [])}")
            elif typ == "banish":
                c = next((c for c in field[side] if c["id"] == cid), None)
                if c:
                    field[side].remove(c)
                lines.append(f"  {('player' if side == 'p1' else 'opponent')} loses {nm} (banished)")
            elif typ == "lore_adjust":
                lines.append(f"  {a.get('text') or 'lore effect'}: lore now {a.get('lore_after', {}).get('p1')}-{a.get('lore_after', {}).get('p2')}")
            elif typ == "activate":
                lines.append(f"  {('player' if side == 'p1' else 'opponent')} uses {a.get('text') or nm}")
        le = t.get("lore_end") or {}
        if p == "p1":
            facts[n] = {"lore_me_end": le.get("p1"), "lore_opp_end": le.get("p2"), "ink_end": ink["p1"], "inked": inked,
                        "played": played, "board_end": [c["name"] for c in field["p1"]]}
            lines.append(f"  end of player turn {n} ({'added ink this turn' if inked else 'did NOT add ink this turn'}): lore {le.get('p1')}-{le.get('p2')}; "
                         f"ink {ink['p1']}\n    player board: {board('p1')}\n    opponent board: {board('p2')}")
        else:
            lines.append(f"  end of opponent turn {n}: lore {le.get('p1')}-{le.get('p2')}")
    return head + "\n" + "\n".join(lines), facts, sorted(seen), inkable
