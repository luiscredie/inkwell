"""Regression guards for the automatic LigaLorcana-to-Inkwell PR pipeline."""
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / ".github/workflows/ligalorcana-publish-verified.yml"


class LigaPublicationWorkflowTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workflow = WORKFLOW.read_text(encoding="utf-8")

    def test_pending_pr_never_blocks_new_snapshots(self):
        self.assertNotIn("steps.open_pr.outputs.exists", self.workflow)
        self.assertNotIn("No new proposal", self.workflow)
        self.assertIn("Update the existing price PR", self.workflow)
        self.assertIn("gh pr list --base main --head", self.workflow)
        self.assertIn("git push --force-with-lease", self.workflow)

    def test_proposal_is_rebuilt_from_main_and_latest_source(self):
        self.assertIn("ref: main", self.workflow)
        self.assertIn("ref: feature/ligalorcana-review-pipeline", self.workflow)
        self.assertIn("--source chrome-source/coletas/ligalorcana/coleta", self.workflow)
        self.assertIn("--prices site/data/prices.json", self.workflow)

    def test_checks_and_automatic_merge_are_not_bypassed(self):
        self.assertIn("tools/validate_release.py --root site", self.workflow)
        self.assertIn("tools/build_site_pages.py --check", self.workflow)
        self.assertIn("gh pr merge \"$BRANCH\" --auto --merge", self.workflow)
        self.assertIn("env.HAS_APP == 'true'", self.workflow)
        self.assertNotIn("--admin", self.workflow)

    def test_no_direct_main_publication(self):
        self.assertIn('git switch -c "$BRANCH"', self.workflow)
        self.assertIn('git push --force-with-lease origin "HEAD:$BRANCH"', self.workflow)
        self.assertNotIn("git push origin main", self.workflow)


if __name__ == "__main__":
    unittest.main()
