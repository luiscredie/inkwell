import csv
import json
import tempfile
import unittest
from pathlib import Path
from tools.scanner_p0 import coverage, capture_plan, freeze, score, sha

class ScannerP0(unittest.TestCase):
    def test_coverage_distinguishes_missing_reference_and_index(self):
        c={"cards":[{"card_id":x} for x in ["LOR1-1","LOR1-2","LOR1-3"]]}
        r=coverage(c,{"ids":["LOR1-1"],"dims":2},["a__LOR1-1.jpg","b__LOR1-2.avif"],2)
        self.assertEqual(r["missing_with_image"],["LOR1-2"])
        self.assertEqual(r["without_reference_image"],["LOR1-3"])
        self.assertEqual(r["available_image_coverage"],.5)
    def test_integrity_detects_duplicates_and_length(self):
        r=coverage({"cards":[{"card_id":"LOR1-1"}]},{"ids":["LOR1-1","LOR1-1"],"dims":2},["x__LOR1-1.jpg"],1)
        self.assertIn("duplicate index ids",r["problems"])
        self.assertIn("wrong index byte length",r["problems"])
    def test_plan_has_183_unique_captures(self):
        rows=capture_plan()
        self.assertEqual(len(rows),183)
        self.assertEqual(len({r["capture_id"] for r in rows}),183)
        self.assertEqual(sum(r["mode"]=="page" for r in rows),30)
    def fixture(self, d):
        root=Path(d)
        files=[]
        for i, mode in enumerate(["single","negative","batch"]):
            p=root/f"{i}.jpg";p.write_bytes(f"synthetic {i}".encode())
            files.append(dict(capture_id=str(i),mode=mode,device_model="test",ios_version="test",session_id="s",physical_group=str(i),file=p.name,sha256=sha(p),real="false"))
        m=root/"manifest.csv"
        with m.open("w",newline="") as f:
            w=csv.DictWriter(f,fieldnames=list(files[0]));w.writeheader();w.writerows(files)
        p=root/"pred.json";t=root/"truth.json";z=root/"frozen.json"
        p.write_text(json.dumps([dict(capture_id="0",position=1,status="auto",id="A",qty=1,capture_ms=300),
          dict(capture_id="1",position=1,status="auto",id="X",capture_ms=180),
          dict(capture_id="2",position=1,status="review",id="B",candidates=["C"],qty=3,capture_ms=1000),
          dict(capture_id="2",position=2,status="auto",id="D",qty=1,capture_ms=1000)]))
        t.write_text(json.dumps([dict(capture_id="0",position=1,id="A",qty=1),
          dict(capture_id="1",position=1,id=None),
          dict(capture_id="2",position=1,id="C",qty=3),
          dict(capture_id="2",position=3,id="E",qty=2)]))
        return root,m,p,t,z
    def test_freeze_and_score(self):
        with tempfile.TemporaryDirectory() as d:
            root,m,p,t,z=self.fixture(d);freeze(m,p,z,"fixture",root)
            r=score(m,p,t,z)
            a=r["metrics"]["all"]
            self.assertEqual(a["automatic_wrong"],2)
            self.assertEqual(a["automatic_correct"],1)
            self.assertEqual(a["truth_cards"],3)
            self.assertEqual(a["top5_correct"],2)
            self.assertEqual(a["quantity_exact"],2)
            self.assertEqual(a["not_detected"],1)
            self.assertEqual(a["false_detection"],2)
            self.assertEqual(a["latency_captures"],3)
            self.assertEqual(a["capture_ms_p95"],1000)
            self.assertFalse(r["all_real_declared"])
    def test_refuses_changed_prediction(self):
        with tempfile.TemporaryDirectory() as d:
            root,m,p,t,z=self.fixture(d);freeze(m,p,z,"fixture",root)
            p.write_text("[]")
            with self.assertRaisesRegex(ValueError,"frozen input changed"):score(m,p,t,z)
    def test_refuses_missing_capture(self):
        with tempfile.TemporaryDirectory() as d:
            root,m,p,t,z=self.fixture(d)
            x=json.loads(p.read_text());p.write_text(json.dumps(x[:1]))
            with self.assertRaisesRegex(ValueError,"every capture"):freeze(m,p,z,"fixture",root)
    def test_refuses_changed_image(self):
        with tempfile.TemporaryDirectory() as d:
            root,m,p,t,z=self.fixture(d);(root/"0.jpg").write_bytes(b"other")
            with self.assertRaisesRegex(ValueError,"hash mismatch"):freeze(m,p,z,"fixture",root)
    def test_does_not_overwrite_frozen_record(self):
        with tempfile.TemporaryDirectory() as d:
            root,m,p,t,z=self.fixture(d);freeze(m,p,z,"fixture",root)
            with self.assertRaises(FileExistsError):freeze(m,p,z,"fixture",root)

if __name__=="__main__": unittest.main()
