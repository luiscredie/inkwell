from copy import deepcopy
import unittest

from strategic_v4_strength_trials import projection


class StrengthProjectionTests(unittest.TestCase):
    def setUp(self):
        player = {"lore": 0, "field": [{"instanceId": "one", "abilities": [],
                                        "cardsUnder": [], "appliedEffects": []}], "items": [],
                  "deckOrder": ["unseen"], "hand": ["private"]}
        self.state = {"currentPlayer": 2, "viewingAs": 2, "turnNumber": 3, "status": "playing",
                      "myPlayer": player, "opponent": deepcopy(player),
                      "promptSourceCard": {"id": "2-201", "instanceId": "song"},
                      "pendingPrompts": [{"player": 2, "sourceCardInstanceId": "song", "type": "select_target",
                                          "minSelect": 1, "maxSelect": 1, "required": True, "validTargets": ["one"]}]}

    def test_hidden_information_does_not_change_the_engine_input(self):
        before = projection(self.state)
        self.state["myPlayer"]["deckOrder"].reverse()
        self.state["myPlayer"]["deckOrder"].append("new")
        self.state["opponent"]["hand"] = ["different"]
        self.assertEqual(before, projection(self.state))

    def test_later_frame_cannot_mutate_saved_inputs(self):
        before = projection(self.state)
        original = deepcopy(before)
        self.state["myPlayer"]["field"][0]["appliedEffects"].append("later")
        self.state["pendingPrompts"][0]["validTargets"].clear()
        self.assertEqual(original, before)

    def test_face_down_stack_does_not_reveal_its_identity(self):
        card = self.state["myPlayer"]["field"][0]
        card["cardsUnder"] = [{"facedown": True, "fullName": "private A"}]
        before = projection(self.state)
        card["cardsUnder"][0]["fullName"] = "private B"
        self.assertEqual(before, projection(self.state))
        self.assertFalse(before["players"]["myPlayer"]["play"][0]["unmodified"])

    def test_reject_wrong_seat_or_source_instance(self):
        self.state["viewingAs"] = 1
        self.assertIsNone(projection(self.state))
        self.state["viewingAs"] = 2
        self.state["pendingPrompts"][0]["sourceCardInstanceId"] = "different"
        self.assertIsNone(projection(self.state))
