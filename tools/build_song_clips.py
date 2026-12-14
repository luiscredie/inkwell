#!/usr/bin/env python3
"""Create MP3 excerpts with the song's mapped duration from supplied authorized audio.

No download/scraping: files must already be present in --source-dir.
The cues from the YouTube sampler are only starting suggestions. Adjust --cues
for a different master recording (music timing varies between versions).

Examples:
  python tools/build_song_clips.py --source-dir /path/to/licensed-audio --only "Circle of Life"
  python tools/build_song_clips.py --block "Circle of Life"
  python tools/build_song_clips.py --disable-all
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess
import unicodedata

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "site" / "sampler"
MANIFEST = BASE / "audio-manifest.json"
SOURCES = BASE / "song-sources.json"
EXTENSIONS = {".wav", ".flac", ".m4a", ".mp3", ".aac", ".aiff", ".ogg"}
MIN_CLIP_SECONDS = 2.0
MAX_CLIP_SECONDS = 6.0   # hosted clips stay short (Lei 9.610/98, art. 46, VIII); the YouTube player keeps the full mapped excerpt


def name_key(value: str) -> str:
    s = unicodedata.normalize("NFD", str(value or ""))
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower()
    s = re.sub(r"\s*\([^)]*\)\s*$", "", s)
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def slug(value: str) -> str:
    return name_key(value).replace(" ", "-")


def get_json(path: Path) -> dict:
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise ValueError(f"Invalid JSON object: {path}")
    return value


def save_manifest(manifest: dict) -> None:
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def allowed_clip_file(filename: str) -> Path:
    """Only a simple local name may be deleted or generated."""
    name = Path(str(filename)).name
    if not name.endswith(".mp3") or name != filename or not re.fullmatch(r"[a-z0-9-]+\.mp3", name):
        raise ValueError("Unsafe MP3 filename")
    return BASE / "audio" / name


def block_song(manifest: dict, name: str) -> None:
    key = name_key(name)
    if not key:
        raise ValueError("Missing song")
    blocked = set(manifest.get("blocked") or [])
    blocked.add(key)
    manifest["blocked"] = sorted(blocked)
    existing = (manifest.get("clips") or {}).pop(key, None)
    if existing:
        file = str(existing.get("file") or "")
        if file.startswith("audio/"):
            path = allowed_clip_file(file.removeprefix("audio/"))
            if path.is_file():
                path.unlink()
                print(f"Deleted local MP3: {path}")
    print(f"Blocked Song: {name} ({key})")


def ffprobe_seconds(path: Path) -> float:
    result = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                             "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
                            check=True, text=True, capture_output=True)
    return float(result.stdout.strip())


def valid_duration(value: float) -> float:
    duration = float(value)
    if not MIN_CLIP_SECONDS <= duration <= MAX_CLIP_SECONDS:
        raise ValueError(f"Clip duration must be {MIN_CLIP_SECONDS:g} to {MAX_CLIP_SECONDS:g} seconds")
    return duration


def render_song(source_file: Path, dest: Path, start: float, title: str, duration: float) -> None:
    duration = valid_duration(duration)
    if not (0 <= start <= 7200):
        raise ValueError(f"Invalid cue {start}: {title}")
    length = ffprobe_seconds(source_file)
    if length + 0.02 < start + duration:
        raise ValueError(f"Source too short: {title} ({length:.2f}s, cue={start:.2f}s, duration={duration:.2f}s)")
    dest.parent.mkdir(parents=True, exist_ok=True)
    temp = dest.with_suffix(".pending.mp3")
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
           "-ss", f"{start:.3f}", "-i", str(source_file), "-map", "0:a:0", "-vn",
           "-af", f"atrim=duration={duration:.3f},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.04,afade=t=out:st={duration-0.08:.3f}:d=0.08",
           "-t", f"{duration:.3f}", "-ac", "2", "-ar", "44100", "-c:a", "libmp3lame",
           "-b:a", "128k", "-metadata", f"title={title}", str(temp)]
    try:
        subprocess.run(cmd, check=True)
        seconds = ffprobe_seconds(temp)
        if not duration - 0.05 <= seconds <= duration + 0.09:
            raise RuntimeError(f"Invalid output duration: {seconds:.3f}s for {title} (expected {duration:.3f})")
        temp.replace(dest)
    finally:
        temp.unlink(missing_ok=True)


def build(input_dir: Path, only: list[str], cues_file: Path | None) -> int:
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        raise SystemExit("ffmpeg + ffprobe must be installed")
    if not input_dir.is_dir():
        raise SystemExit(f"Source folder not found: {input_dir}")
    cue_overrides = get_json(cues_file) if cues_file else {}
    cues = {name_key(k): float(v) for k, v in cue_overrides.items()}
    manifest = get_json(MANIFEST)
    videos = get_json(SOURCES)
    rows = videos.get("sources") or []
    wanted = {name_key(s) for s in only}
    tracks = {name_key(s["card"]): s for s in rows if isinstance(s, dict) and s.get("card")}
    unknown = wanted - set(tracks)
    if unknown:
        raise SystemExit("Unknown songs: " + ", ".join(sorted(unknown)))
    candidates: dict[str, list[Path]] = {}
    for p in input_dir.iterdir():
        if p.is_file() and p.suffix.lower() in EXTENSIONS:
            candidates.setdefault(name_key(p.stem), []).append(p)
    count = 0
    missed = []
    for key, song in sorted(tracks.items()):
        if wanted and key not in wanted:
            continue
        if key in (manifest.get("blocked") or []):
            print(f"SKIP (blocked): {song['card']}")
            continue
        files = candidates.get(key) or candidates.get(name_key(slug(song["card"]))) or []
        if len(files) != 1:
            missed.append(song["card"])
            print(f"SKIP ({'not found' if not files else 'ambiguous'}): {song['card']}, expected '{slug(song['card'])}.wav' etc.")
            continue
        start = float(cues.get(key, song.get("start", 0)))
        duration = valid_duration(min(float(song.get("duration", MAX_CLIP_SECONDS)), MAX_CLIP_SECONDS))
        filename = slug(song["card"]) + ".mp3"
        path = allowed_clip_file(filename)
        render_song(files[0], path, start, song["card"], duration)
        manifest.setdefault("clips", {})[key] = {
            "file": "audio/" + filename,
            "seconds": duration,
            "title": song["card"],
        }
        count += 1
        print(f"OK: {song['card']} -> {path.relative_to(ROOT)} ({duration:g} seconds)")
    save_manifest(manifest)
    print(f"Generated: {count}; without local sources: {len(missed)}")
    return count


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--source-dir", type=Path, help="Folder with supplied licensed audio files")
    p.add_argument("--only", action="append", default=[], help="Song name from song-sources.json (repeatable)")
    p.add_argument("--cues", type=Path, help="Optional JSON object mapping Song name to local audio start time")
    p.add_argument("--block", action="append", default=[], help="Immediately disable song and remove its generated local MP3")
    p.add_argument("--disable-all", action="store_true", help="Kill switch for MP3 playback across all songs")
    args = p.parse_args()
    if not (args.source_dir or args.block or args.disable_all):
        p.error("Supply --source-dir, --block or --disable-all")
    manifest = get_json(MANIFEST)
    if args.disable_all:
        manifest["enabled"] = False
        for entry in (manifest.get("clips") or {}).values():
            file = str(entry.get("file") or "")
            if file.startswith("audio/"):
                local = allowed_clip_file(file.removeprefix("audio/"))
                if local.exists():
                    local.unlink()
                    print(f"Deleted local MP3: {local}")
        manifest["clips"] = {}
        print("All hosted MP3 playback disabled; local MP3s removed.")
    for name in args.block:
        block_song(manifest, name)
    if args.disable_all or args.block:
        save_manifest(manifest)
    if args.source_dir:
        build(args.source_dir, args.only, args.cues)


if __name__ == "__main__":
    main()
