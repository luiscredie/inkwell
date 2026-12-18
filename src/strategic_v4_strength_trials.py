"""Compare targets of an already-paid Duels Strength prompt with the Sparring effect resolver."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

from strategic_v4_benchmark import strength_choice
from strategic_v4_outs import STRENGTH_CARD_ID
from strategic_v4_replay import ReplayError, analyze, read_replays, replay_frames, undo_target


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def board_signature(state):
    return {side: {"lore": state[side]["lore"], "play": sorted(
        [c["instanceId"], c.get("damage", 0), c["exerted"]]
        for zone in ("field", "items") for c in state[side][zone])}
            for side in ("myPlayer", "opponent")}


def projection(state):
    """Only read public board and active prompt. Never include deck order, hand, next frame or logs."""
    source = state.get("promptSourceCard") or {}
    if source.get("id") != STRENGTH_CARD_ID:
        return None
    prompts = state.get("pendingPrompts", [])
    if len(prompts) != 1:
        return None
    prompt = prompts[0]
    seat = state["viewingAs"]
    if (state["status"] != "playing" or state["currentPlayer"] != seat or prompt.get("player") != seat
            or prompt.get("type") != "select_target" or not prompt.get("required")
            or (prompt.get("minSelect"), prompt.get("maxSelect")) != (1, 1)
            or not source.get("instanceId") or source["instanceId"] != prompt.get("sourceCardInstanceId")):
        return None
    fields = ("id", "rulesText", "instanceId", "fullName", "type", "damage", "exerted", "justPlayed", "willpower")

    def public_card(card):
        abilities, special = card.get("abilities"), card.get("specialAbilities")
        return {**{key: card.get(key) for key in fields},
                "vanilla": card.get("rulesText") == "",
                "abilities": ([[a.get("ability"), a.get("value")] for a in abilities]
                              if isinstance(abilities, list) else None),
                "specialAbilities": ([a.get("name") for a in special] if isinstance(special, list) else None),
                "unmodified": card.get("appliedEffects") == [] and card.get("cardsUnder") == [],
                # Public: effects shown on the board card and the count (not identity) of shifted cards.
                "applied": (json.dumps(card["appliedEffects"], sort_keys=True)
                            if isinstance(card.get("appliedEffects"), list) else None),
                "underCount": len(card["cardsUnder"]) if isinstance(card.get("cardsUnder"), list) else None}

    def hand_size(player):
        # Size only (public in both seats): explicit count, else the length of the hand list.
        if type(player.get("handCount")) is int:
            return player["handCount"]
        return len(player["hand"]) if isinstance(player.get("hand"), list) else None

    players = {}
    for side in ("myPlayer", "opponent"):
        player = state[side]
        players[side] = {"lore": player["lore"], "handCount": hand_size(player), "play": [
            public_card(card) for zone in ("field", "items") for card in player[zone]]}
    challenge = state.get("activeChallenge")
    animating = isinstance(challenge, dict) and challenge.get("phase") in {"flying-to-discard", "returning-exerted"}
    return {"seat": seat, "turn": state["turnNumber"], "players": players,
            "legal": list(prompt["validTargets"]), "source": source["instanceId"],
            "other_pending": bool(state.get("opponentHasPendingPrompts") or (challenge and not animating))}


def retained_cases(game):
    analyze(game)  # validate the complete archive, including undo restoration
    invalid = set()
    for frame in game["frames"]:
        seq = frame["seq"]
        target = undo_target(frame["actionType"], seq)
        if target is not None:
            invalid.update(range(target, seq))
    before = None
    for frame, state, entries in replay_frames(game):
        if (before and frame["seq"] not in invalid and frame.get("player") == before["seat"]
                and frame["actionType"] == "RESPOND_TO_PROMPT"):
            strength_entries = [entry for entry in entries if entry.get("player") == before["seat"]]
            choice = strength_choice(strength_entries)
            ids = choice.get("selectedInstanceIds", []) if choice else []
            if len(ids) == 1 and ids[0] in before["legal"]:
                locations = [zone for side in ("myPlayer", "opponent") for zone in ("field", "discard")
                             for card in state[side][zone] if card.get("instanceId") == ids[0]]
                yield {"game": game["gameId"], "frame": frame["seq"], "before": before,
                       "selected": ids[0], "after": board_signature(state),
                       "target_zone": locations[0] if len(locations) == 1 else None}
        before = projection(state)


def tactical_options(case, trial):
    """A conditional removal objective, gated on agreement with the action actually played."""
    observed = next(branch for branch in trial["branches"] if branch["target"] == case["selected"])
    board_match = observed["board"] == case["after"]
    zone_match = observed["target_zone"] == case["target_zone"]
    result = {"observed_board_matched": board_match, "observed_target_zone_matched": zone_match,
              "status": "replay_mismatch", "immediate_removal_options": []}
    if not board_match or not zone_match:
        return result
    enemy = {card["instanceId"]: card["fullName"] for card in case["before"]["players"]["opponent"]["play"]}
    result["status"] = "paired_public_board"
    result["immediate_removal_options"] = [
        {"target": b["target"], "card": enemy[b["target"]], "chosen_in_replay": b["target"] == case["selected"]}
        for b in trial["branches"] if b["target"] in enemy and b["target_zone"] == "discard"]
    return result


def compare(paths, engine, runner):
    cases, seen, rejected = [], set(), []
    for path in paths:
        for game in read_replays(path):
            identity = game["gameId"], game["perspective"]
            if identity not in seen:
                # An archive that fails validation is reported and left out, never half-used.
                try:
                    cases.extend(list(retained_cases(game)))
                except ReplayError as error:
                    rejected.append({"game": game.get("gameId"), "reason": str(error)})
                seen.add(identity)
    # The child never receives the observed decision, verification label, or subsequent state.
    child = subprocess.run(["node", str(runner), str(engine)],
                           input=json.dumps([case["before"] for case in cases]), text=True,
                           capture_output=True, check=True, timeout=120)
    trials = json.loads(child.stdout)
    if len(trials) != len(cases):
        raise ValueError("incomplete trial output")
    reviews = []
    for case, trial in zip(cases, trials):
        row = {"game": case["game"], "frame": case["frame"], "seat": case["before"]["seat"],
               "position_sha256": fingerprint(case["before"]), "selected": case["selected"],
               "ranking": "inconclusive", **trial}
        if "branches" in trial:
            row.update(tactical_options(case, trial))
        reviews.append(row)
    return {"schema": 1, "horizon": "immediate public board after resolving the paid Strength effect",
            "engine_sha256": hashlib.sha256(engine.read_bytes()).hexdigest(), "games": len(seen),
            "opponent_response": "outside_horizon", "rejected_replays": rejected, "reviews": reviews}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine", required=True, type=Path)
    parser.add_argument("replays", type=Path, nargs="+")
    args = parser.parse_args()
    runner = Path(__file__).resolve().parents[1] / "tools" / "strategic_v4_strength_effect.mjs"
    print(json.dumps(compare(args.replays, args.engine, runner), indent=2))


if __name__ == "__main__":
    main()
