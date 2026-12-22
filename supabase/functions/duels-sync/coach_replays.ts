// AI coach: copies the native duels.ink replay of each new game into the private bucket coach-replays, for players an
// admin gave the AI coach and who added the Inkkeeper as their coach (public.coach_replay_since, supabase/coach_replays.sql).
// The Inkkeeper's machine reads them from there (only that account can). game_logs and the log format are untouched:
// this runs after the sync, reads the stored games' source_ref.replay_url, and uses the player's own token, the same
// way the Inkkeeper's machine downloads its owner's replays (match history replay id -> /api/me/bulk-replays -> file).
// Files: <user id>/<duels game uuid>.<replay id>.replay.gz (the name the Inkkeeper's machine already reads).
import type { Json } from "./convert.ts";

export const MAX_COPIES = 6;          // replays copied per run
const LOOK = 40;                      // newest stored games looked at per run

export type CoachIO = {
  db: (path: string, init?: RequestInit) => Promise<any>;
  bulk: (ids: string[]) => Promise<any>;                         // POST /api/me/bulk-replays with the player's token
  fetchFile: (url: string) => Promise<Uint8Array | null>;        // the replay file (token only for duels.ink itself)
  listed: (userId: string) => Promise<string[]>;                 // file names already in the bucket for the player
  put: (path: string, bytes: Uint8Array) => Promise<void>;       // into the bucket
  gzip: (bytes: Uint8Array) => Promise<Uint8Array>;
  sleep: (ms: number) => Promise<unknown>;
};

export const replayIdOf = (url: unknown) => {
  const m = typeof url === "string" ? url.match(/\/r\/([0-9a-f-]{36})(?:[/?#]|$)/i) : null;
  return m ? m[1].toLowerCase() : null;
};

function* dicts(n: any): Generator<Json> {
  if (Array.isArray(n)) for (const v of n) yield* dicts(v);
  else if (n && typeof n === "object") { yield n; for (const v of Object.values(n)) yield* dicts(v); }
}

export async function copyCoachReplays(userId: string, io: CoachIO) {
  const since: string | null = await io.db("rpc/coach_replay_since", { method: "POST", body: JSON.stringify({ p_user: userId }) });
  if (!since) return null;                                       // not an AI-coach player (or not linked): nothing at all
  const rows: Json[] = (await io.db(`game_logs?user_id=eq.${userId}&source=eq.duels_ink&played_at=gte.${encodeURIComponent(since)}`
    + `&select=game_id,url:log->source_ref->>replay_url&order=played_at.desc&limit=${LOOK}`)) || [];
  const have = new Set((await io.listed(userId)).map((n) => n.split(".")[0]));
  const game = new Map<string, string>();                        // replay id -> duels game uuid
  for (const r of rows) {
    const g = String(r.game_id || "").replace(/^duels-/, "");
    const rid = replayIdOf(r.url);
    if (rid && /^[0-9a-f-]{36}$/i.test(g) && !have.has(g)) game.set(rid, g);
  }
  const todo = [...game.keys()].slice(0, MAX_COPIES);
  const out = { since, missing: game.size, copied: 0, failed: 0 };
  if (!todo.length) return out;
  const manifest = await io.bulk(todo);
  const wanted = new Set(todo);
  const done = new Set<string>();
  for (const item of dicts(manifest)) {
    const vals = Object.values(item).filter((v): v is string => typeof v === "string");
    const url = vals.find((v) => v.startsWith("https://"));
    const rid = vals.map((v) => v.toLowerCase()).find((v) => wanted.has(v));
    if (!url || !rid || done.has(rid)) continue;
    done.add(rid);
    try {
      let bytes = await io.fetchFile(url);
      if (!bytes || !bytes.length) { out.failed++; continue; }
      if (!(bytes[0] === 0x1f && bytes[1] === 0x8b)) bytes = await io.gzip(bytes);
      await io.put(`${userId}/${game.get(rid)}.${rid}.replay.gz`, bytes);
      out.copied++;
    } catch { out.failed++; }
    await io.sleep(3100);                                        // under duels.ink's 20 requests a minute
  }
  out.missing -= out.copied;
  return out;
}
