from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

from audit_strength_replays import digest, own_prompt, resolution, same_state_pairs


class StrengthEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.state = {"status": "playing", "promptSourceCard": {"id": "2-201", "instanceId": "s"},
                      "pendingPrompts": [{"type": "select_target", "required": True, "sourceCardInstanceId": "s",
                                          "minSelect": 1, "maxSelect": 1, "player": 2, "validTargets": ["a", "b"]}],
                      "viewingAs": 2, "currentPlayer": 2, "turnNumber": 6}
        self.rows = {53: {"superseded": True, "state_sha256": digest(self.state), "target_id": "a"},
                     55: {"superseded": False, "state_sha256": digest(self.state), "target_id": "b"}}

    def test_undo_requires_identical_state(self):
        self.assertEqual(len(same_state_pairs(self.rows, {53}, {54: 53})), 1)
        self.rows[55]["state_sha256"] = digest({**self.state, "hasInkedThisTurn": True})
        self.assertEqual(same_state_pairs(self.rows, {53}, {54: 53}), [])

    def test_future_undo_and_nonlocal_repetitions_do_not_count(self):
        self.assertEqual(same_state_pairs(self.rows, {53, 54}, {54: 53}), [])
        self.assertEqual(same_state_pairs(self.rows, {53}, {56: 53}), [])

    def test_opponent_prompt_and_unoffered_target(self):
        self.assertIsNone(own_prompt({**self.state, "viewingAs": 1}))
        entry = {"type": "CHOICE_RESOLVED", "player": 2,
                 "data": {"choice": {"sourceCardId": "2-201", "selectedInstanceIds": ["c"]}}}
        with self.assertRaisesRegex(ValueError, "not offered"):
            resolution(own_prompt(self.state), {}, [entry])
        with self.assertRaisesRegex(ValueError, "player disagrees"):
            resolution(own_prompt(self.state), {}, [{**entry, "player": 1}])
