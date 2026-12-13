import sys
from pathlib import Path
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ai_lab_review_classify import classify


class ClassifyTests(unittest.TestCase):
    def test_time_cutoff(self):
        self.assertEqual(classify({"status": "inconclusive", "reproduced": True,
                                   "cutoff": "time", "branches": []})["category"],
                         "inconclusive_time_budget")

    def test_branch_cutoff(self):
        self.assertEqual(classify({"status": "inconclusive", "reproduced": True,
                                   "cutoff": "branches", "branches": [{}]})["category"],
                         "inconclusive_branch_budget")

    def test_replay_mismatch(self):
        self.assertEqual(classify({"status": "replay_mismatch", "reproduced": False})["category"],
                         "reproduction_failure")

    def test_synthetic_win_not_real_win_rate(self):
        result = classify({"status": "own_win", "reproduced": True, "branches": [{}]})
        self.assertEqual(result["category"], "candidate_found_synthetic")
        self.assertFalse(result["competitive_improvement_confirmed"])

    def test_inconclusive_no_branches(self):
        self.assertEqual(classify({"status": "inconclusive", "reproduced": True})["category"],
                         "inconclusive_no_branches_explored")


if __name__ == "__main__":
    unittest.main()
