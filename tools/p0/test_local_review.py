from test_exporter import TestExporter
import gzip
import json
import subprocess
from pathlib import Path
import unittest


class LocalReview(unittest.TestCase):
    def test_entrypoint_and_mismatched_report(self):
        fixture = TestExporter()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        fixture.pair()
        game = fixture.report.stem
        fixture.report.write_text(json.dumps({"game_id": game, "own_turns":[]}))
        fixture.log.write_bytes(gzip.compress(b'[{"type":"GAME_START"}]'))
        config = fixture.base / "strategic-v4-daily/config.json"
        config.parent.mkdir()
        config.write_text(json.dumps({"entry":str(fixture.entry)}))
        command = ["sh",str(Path(__file__).with_name("connect_wsl.sh"))]
        for _ in range(2):
            result = subprocess.run(command,env=fixture.env,capture_output=True)
            self.assertEqual(result.returncode,0,result.stderr)
        fixture.report.write_text(json.dumps({"game_id":"other","own_turns":[]}))
        self.assertNotEqual(subprocess.run(command,env=fixture.env,capture_output=True).returncode,0)
        result = json.loads((fixture.dest/"local-review.json").read_bytes())
        self.assertIn(game,result["failures"])


if __name__ == "__main__":
    unittest.main(defaultTest="LocalReview")
