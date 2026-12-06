#!/usr/bin/env node
// Song Sampler: corta os trechos curtos das músicas a partir de arquivos de áudio que o dono do Inkwell possui
// legitimamente (faixas compradas ou CDs). Nunca baixa nada: só lê a pasta indicada em --src.
//
//   node tools/song-clips.mjs --src "/pasta/das/faixas"          corta e grava site/sampler/clips/*.m4a
//   node tools/song-clips.mjs --src DIR --only "A Pirate's Life"   só uma música
//   node tools/song-clips.mjs --remove                            retirada: apaga os trechos e desliga o uso
//
// Trecho = início e duração de site/sampler/song-sources.json (mesmos do player do YouTube), mais o ajuste
// "offset" de site/sampler/song-clips.json quando a faixa do arquivo não começa no mesmo ponto do vídeo.
// Saída: AAC mono 64 kb/s, sem metadados, com fade curto, no máximo MAX_SECONDS.
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { join, extname, basename, relative } from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = new URL("..", import.meta.url).pathname;
const SOURCES = join(ROOT, "site/sampler/song-sources.json");
const MANIFEST = join(ROOT, "site/sampler/song-clips.json");
const OUT = join(ROOT, "site/sampler/clips");
export const MAX_SECONDS = 6;
const AUDIO = new Set([".mp3", ".m4a", ".aac", ".flac", ".wav", ".ogg", ".opus", ".aiff", ".aif", ".alac", ".wma"]);

export const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s*\([^)]*\)\s*$/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const slug = (s) => norm(s).replace(/ /g, "-");
// "07 - How Far I'll Go (From \"Moana\").m4a" -> "how far i ll go"
export const fileKey = (f) => norm(basename(f, extname(f)).replace(/^\s*\d{1,3}\s*[-._)]?\s+/, "").replace(/\s*[([].*$/, ""));

export function matchFiles(sources, files) {
  const byKey = new Map();
  for (const f of files) { const k = fileKey(f); if (k && !byKey.has(k)) byKey.set(k, f); }
  const found = new Map();
  for (const s of sources) {
    for (const k of [norm(s.card), norm(s.video)]) if (k && byKey.has(k)) { found.set(norm(s.card), byKey.get(k)); break; }
  }
  return found;
}

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const loadManifest = () => existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8"))
  : { schema_version: 1, enabled: true, clips: {} };
const save = (m) => writeFileSync(MANIFEST, JSON.stringify(m, null, 1) + "\n");
const NOTE = "Trechos curtos (até " + MAX_SECONDS + " s) cortados de faixas adquiridas legitimamente, para identificar as cartas Song " +
  "(Lei 9.610/98, art. 46, VIII). Músicas e gravações © Disney (Walt Disney Records) e respectivos titulares. " +
  "Retirada: node tools/song-clips.mjs --remove.";

function walk(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n), st = statSync(p);
    if (st.isDirectory()) out.push(...walk(p)); else if (AUDIO.has(extname(n).toLowerCase())) out.push(p);
  }
  return out;
}
const probe = (f) => +execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString().trim();

function cut(file, start, duration, out) {
  const fade = Math.max(0.05, Math.min(0.3, duration / 6));
  execFileSync("ffmpeg", ["-y", "-v", "error", "-ss", String(start), "-t", String(duration), "-i", file, "-vn", "-sn",
    "-map_metadata", "-1", "-ac", "1", "-ar", "44100", "-c:a", "aac", "-b:a", "64k",
    "-af", `afade=t=in:d=0.05,afade=t=out:st=${(duration - fade).toFixed(2)}:d=${fade.toFixed(2)}`,
    "-movflags", "+faststart", out]);
}

function main() {
  const m = loadManifest(); m.note = NOTE;
  if (args.includes("--remove")) {
    rmSync(OUT, { recursive: true, force: true });
    save({ schema_version: 1, enabled: false, note: NOTE, clips: {} });
    console.log("Trechos removidos e uso desligado. Publique o commit para tirar do ar.");
    return;
  }
  const src = opt("--src");
  if (!src) { console.error("Use --src PASTA (faixas suas) ou --remove."); process.exit(2); }
  const only = opt("--only") ? norm(opt("--only")) : "";
  const sources = JSON.parse(readFileSync(SOURCES, "utf8")).sources.filter(s => !only || norm(s.card) === only);
  const files = walk(src), found = matchFiles(sources, files);
  mkdirSync(OUT, { recursive: true });
  const report = { cortados: [], sem_arquivo: [], conferir: [] };
  for (const s of sources) {
    const k = norm(s.card), f = found.get(k);
    if (!f) { report.sem_arquivo.push(s.card); continue; }
    const prev = m.clips[k] || {};
    const offset = Number(prev.offset) || 0;
    const start = Math.max(0, +(s.start + offset).toFixed(2)), duration = Math.min(MAX_SECONDS, s.duration);
    const total = probe(f);
    if (start + duration > total) { report.conferir.push(s.card + ": trecho passa do fim da faixa (" + total.toFixed(1) + " s)"); continue; }
    const name = slug(s.card) + ".m4a";
    cut(f, start, duration, join(OUT, name));
    m.clips[k] = { card: s.card, file: "clips/" + name, start, duration, offset, track_seconds: +total.toFixed(1),
      bytes: statSync(join(OUT, name)).size, cue_source: s.source || "" };
    if (s.source === "duels.ink") report.conferir.push(s.card + ": início vem do vídeo do duels.ink; ouça e ajuste offset se cortar fora");
    report.cortados.push(s.card);
  }
  m.enabled = true; save(m);
  console.log(JSON.stringify({ arquivos_lidos: files.length, cortados: report.cortados.length, sem_arquivo: report.sem_arquivo,
    conferir: report.conferir, saida: relative(ROOT, OUT) }, null, 1));
}
if (import.meta.url === "file://" + process.argv[1]) main();
