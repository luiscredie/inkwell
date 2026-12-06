"""Safety tests for the Song Sampler's licensed-source MP3 generator."""
from __future__ import annotations

import importlib.util
import json
import tempfile
from pathlib import Path
import unittest

SCRIPT = Path(__file__).with_name("build_song_clips.py")
spec = importlib.util.spec_from_file_location("song_clips_builder", SCRIPT)
builder = importlib.util.module_from_spec(spec)
assert spec.loader
spec.loader.exec_module(builder)


class BuildSongClipsTests(unittest.TestCase):
    def test_normalizes_names_and_safe_filenames(self):
        self.assertEqual(builder.name_key("A Whole New World"), "a whole new world")
        self.assertEqual(builder.slug("Circle of Life"), "circle-of-life")
        with self.assertRaises(ValueError):
            builder.allowed_clip_file("../../secrets.mp3")
        with self.assertRaises(ValueError):
            builder.allowed_clip_file("http://elsewhere.test/song.mp3")
        with self.assertRaises(ValueError):
            builder.allowed_clip_file("voice.m4a")

    def test_block_song_deletes_only_local_mp3_and_disables_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            old_base = builder.BASE
            builder.BASE = Path(tmp)
            try:
                audio = builder.BASE / "audio"
                audio.mkdir()
                keep = audio / "mother-knows-best.mp3"
                erase = audio / "circle-of-life.mp3"
                keep.write_bytes(b"Keep")
                erase.write_bytes(b"Erase")
                doc = {
                    "schema_version": 1, "enabled": True, "blocked": [],
                    "clips": {
                        "circle of life": {"file": "audio/circle-of-life.mp3", "seconds": 3},
                        "mother knows best": {"file": "audio/mother-knows-best.mp3", "seconds": 3}
                    }
                }
                builder.block_song(doc, "Circle of Life")
                self.assertEqual(doc["blocked"], ["circle of life"])
                self.assertNotIn("circle of life", doc["clips"])
                self.assertFalse(erase.exists())
                self.assertTrue(keep.exists())
            finally:
                builder.BASE = old_base

    def test_validate_variable_durations(self):
        self.assertEqual(builder.valid_duration(6.1), 6.1)
        self.assertEqual(builder.valid_duration(10.3), 10.3)
        for invalid in (0, 1.9, 20.1, float("nan")):
            with self.assertRaises(ValueError):
                builder.valid_duration(invalid)

    def test_manifest_has_no_unverified_audio_files(self):
        live = json.loads((SCRIPT.parent.parent / "site/sampler/audio-manifest.json").read_text())
        self.assertEqual(live["schema_version"], 1)
        for key, clip in live.get("clips", {}).items():
            self.assertNotIn(key, live.get("blocked", []))
            self.assertGreaterEqual(clip["seconds"], 2)
            self.assertLessEqual(clip["seconds"], 20)
            self.assertRegex(clip["file"], r"^audio/[a-z0-9-]+\.mp3$")


if __name__ == "__main__":
    unittest.main()
