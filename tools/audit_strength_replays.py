"""Audit recorded Duels Strength targets and alternate choices actually played after undo."""
import argparse
import hashlib
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from strategic_v4_replay import read_replays, replay_frames, undo_target
from strategic_v4_outs import STRENGTH_CARD_ID


def digest(snapshot):
    data = json.dumps(snapshot, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(data.encode()).hexdigest()


def own_prompt(state):
    source = state.get("promptSourceCard") or {}
    prompts = state.get("pendingPrompts", [])
    if source.get("id") != STRENGTH_CARD_ID or len(prompts) != 1:
        return None
    prompt = prompts[0]
    if (state["status"] != "playing" or prompt.get("type") != "select_target"
            or state["currentPlayer"] != state["viewingAs"] or prompt.get("player") != state["viewingAs"]
            or not source.get("instanceId") or source["instanceId"] != prompt.get("sourceCardInstanceId")
            or not prompt.get("required") or (prompt.get("minSelect"), prompt.get("maxSelect")) != (1, 1)):
        return None
    legal = prompt.get("validTargets")
    if not isinstance(legal, list) or not legal or len(legal) != len(set(legal)):
        return None
    return {"state_sha256": digest(state), "legal_target_ids": sorted(legal), "seat": state["viewingAs"],
            "turn": state["turnNumber"]}


def resolution(prompt, state, entries):
    choices = [entry for entry in entries if entry["type"] == "CHOICE_RESOLVED"
               and (entry.get("data") or {}).get("choice", {}).get("sourceCardId") == STRENGTH_CARD_ID]
    if len(choices) != 1:
        return None
    choice = choices[0]
    if choice.get("player") != prompt["seat"]:
        raise ValueError("resolution player disagrees with the preceding prompt")
    selected = choice["data"]["choice"].get("selectedInstanceIds", [])
    if len(selected) != 1 or selected[0] not in prompt["legal_target_ids"]:
        raise ValueError("Strength target was not offered in the preceding prompt")
    target = selected[0]
    damage = [entry for entry in entries if entry["type"] == "DAMAGE_DEALT" and entry.get("instanceId") == target
              and bool(entry.get("undone")) == bool(choice.get("undone"))
              and any(ref.get("id") == STRENGTH_CARD_ID for ref in entry.get("cardRefs", []))]
    if len(damage) != 1:
        return None
    zones = [(side, zone) for side in ("myPlayer", "opponent") for zone in ("field", "discard")
             if any(card.get("instanceId") == target for card in state[side].get(zone, []))]
    return {**prompt, "target_id": target, "target": damage[0]["data"].get("cardName"),
            "damage": damage[0]["data"].get("damage"), "target_zones_after": zones,
            "undone_flag": bool(choice.get("undone"))}


def same_state_pairs(rows, invalid, undos):
    pairs = []
    for seq, target in undos.items():
        if target != seq - 1 or seq in invalid:
            continue
        first, retained = rows.get(target), rows.get(seq + 1)
        if (first and retained and first["superseded"] and not retained["superseded"]
                and first["state_sha256"] == retained["state_sha256"] and first["target_id"] != retained["target_id"]):
            pairs.append({"superseded_seq": target, "undo_seq": seq, "retained_seq": seq + 1})
    return pairs


def audit(game):
    previous = None
    rows, invalid, undos = {}, set(), {}
    for frame, state, entries in replay_frames(game):
        seq = frame["seq"]
        target = undo_target(frame["actionType"], seq)
        if target is not None:
            invalid.update(range(target, seq))
            undos[seq] = target
        if previous and frame["actionType"] == "RESPOND_TO_PROMPT" and frame.get("player") == previous["seat"]:
            row = resolution(previous, state, entries)
            if row is not None:
                rows[seq] = row
        previous = own_prompt(state)
    for seq, row in rows.items():
        row["superseded"] = seq in invalid or row["undone_flag"]
    return {"game_id": game["gameId"], "perspective": game["perspective"], "strength_decisions": rows,
            "same_state_observed_pairs": same_state_pairs(rows, invalid, undos)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replays", type=Path, nargs="+")
    args = parser.parse_args()
    print(json.dumps([audit(game) for path in args.replays for game in read_replays(path)], indent=2))
