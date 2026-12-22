// duels-sync, AI coach replays (supabase/functions/duels-sync/coach_replays.ts) against fakes: no network, no SQL.
//   node tools/coach-replays.test.mjs
import { copyCoachReplays, replayIdOf, MAX_COPIES } from '../supabase/functions/duels-sync/coach_replays.ts';

let pass = 0, fail = 0;
const ck = (n, c, extra = '') => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (c || !extra ? '' : `  → ${extra}`)); };
const U = '11111111-1111-1111-1111-111111111111';
const gid = (i) => `01a28600-0000-7000-8000-${String(i).padStart(12, '0')}`;
const rid = (i) => `01a28600-1111-7000-8000-${String(i).padStart(12, '0')}`;

function world({ since = '2026-12-18T03:00:00+00:00', n = 3, stored = [], gz = true, noUrl = [] } = {}) {
  const w = { bucket: new Map(stored.map((s) => [s, new Uint8Array([0x1f, 0x8b])])), asked: [], fetched: [], dbPaths: [] };
  const rows = Array.from({ length: n }, (_, i) => ({ game_id: `duels-${gid(i)}`, url: `https://duels.ink/r/${rid(i)}` }));
  w.io = {
    db: async (path) => {
      w.dbPaths.push(path);
      if (path === 'rpc/coach_replay_since') return since;
      if (path.startsWith('game_logs?')) return rows;
      throw new Error('unexpected ' + path);
    },
    bulk: async (ids) => { w.asked.push(ids); return { replays: ids.filter((x) => !noUrl.includes(x)).map((x) => ({ replay_id: x, url: `https://files.example/${x}?sig=1` })) }; },
    fetchFile: async (url) => { w.fetched.push(url); return gz ? new Uint8Array([0x1f, 0x8b, 1]) : new TextEncoder().encode('{"a":1}'); },
    listed: async (u) => [...w.bucket.keys()].filter((k) => k.startsWith(u + '/')).map((k) => k.slice(u.length + 1)),
    put: async (p, b) => { w.bucket.set(p, b); },
    gzip: async (b) => new Uint8Array([0x1f, 0x8b, ...b]),
    sleep: async () => {},
  };
  return w;
}

ck('replay id from the replay link', replayIdOf(`https://duels.ink/r/${rid(1)}`) === rid(1) && replayIdOf('https://duels.ink/g/x') === null && replayIdOf(null) === null);

{ const w = world({ since: null });
  const r = await copyCoachReplays(U, w.io);
  ck('a player without the AI coach: nothing read, nothing asked', r === null && w.dbPaths.length === 1 && !w.asked.length); }

{ const w = world();
  const r = await copyCoachReplays(U, w.io);
  ck('three new games: three copies', r.copied === 3 && r.missing === 0 && w.bucket.size === 3, JSON.stringify(r));
  ck('named <user>/<game>.<replay>.replay.gz', w.bucket.has(`${U}/${gid(0)}.${rid(0)}.replay.gz`));
  ck('games read only since the access date', w.dbPaths.some((p) => p.includes('played_at=gte.2026-12-18T03%3A00%3A00%2B00%3A00')));
  const again = await copyCoachReplays(U, w.io);
  ck('next run: nothing to copy, duels.ink not asked', again.copied === 0 && again.missing === 0 && w.asked.length === 1); }

{ const w = world({ stored: [`${U}/${gid(0)}.${rid(0)}.replay.gz`] });
  await copyCoachReplays(U, w.io);
  ck('a stored replay is not asked again', w.asked[0].length === 2 && !w.asked[0].includes(rid(0))); }

{ const w = world({ n: 20 });
  const r = await copyCoachReplays(U, w.io);
  ck(`at most ${MAX_COPIES} a run, the rest later`, r.copied === MAX_COPIES && r.missing === 20 - MAX_COPIES); }

{ const w = world({ gz: false });
  await copyCoachReplays(U, w.io);
  const b = w.bucket.get(`${U}/${gid(0)}.${rid(0)}.replay.gz`);
  ck('a plain file is gzipped before it is stored', b[0] === 0x1f && b[1] === 0x8b); }

{ const w = world({ noUrl: [rid(1)] });
  const r = await copyCoachReplays(U, w.io);
  ck('a replay without a link stays missing, the others are copied', r.copied === 2 && r.missing === 1); }

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
