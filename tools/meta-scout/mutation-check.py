# Meta Scout mutation check: each mutation removes one guarantee; the tests must fail for every one of them.
#   python3 tools/meta-scout/mutation-check.py   (from the repository root; restores every file)
import subprocess, shutil, sys
M = [
 ("contract: aceita fonte sem autorização efetiva", "tools/meta-scout/contract.mjs", "if (a.status !== 'granted') return", "if (false) return"),
 ("contract: termos nunca exigidos", "tools/meta-scout/contract.mjs", "const termsRequired = (s) => !(", "const termsRequired = (s) => false && !("),
 ("contract: permissão escrita sem sha256", "tools/meta-scout/contract.mjs", "if (PRIVATE_BASIS.includes(a.basis) && !/^[0-9a-f]{64}$/", "if (false && !/^[0-9a-f]{64}$/"),
 ("contract: armazenamento não exigido", "tools/meta-scout/contract.mjs", "if (a.permits?.store !== true) return", "if (false) return"),
 ("contract: ignora concentração por evento", "tools/meta-scout/contract.mjs", "spreadOk = maxEventShare <= MAX_EVENT_SHARE", "spreadOk = true"),
 ("most-played: sem Benjamini-Hochberg (q = p)", "tools/meta-scout/most-played.mjs", "const tested = rows.filter((r) => r.testable), q = benjaminiHochberg(tested.map((r) => r.p));", "const tested = rows.filter((r) => r.testable), q = tested.map((r) => r.p);"),
 ("most-played: variância por lista, não por torneio", "tools/meta-scout/most-played.mjs", "const z = testable ? delta / Math.sqrt(a.variance + b.variance) : null;", "const z = testable ? twoProportionZ(n1, prev._N, n2, cur._N) : null;"),
 ("most-played: testa sem amostra suficiente", "tools/meta-scout/most-played.mjs", "const testable = testOk && n1 + n2", "const testable = n1 + n2"),
 ("most-played: ranking com evidência insuficiente", "tools/meta-scout/most-played.mjs", "ranking: reasons.length ? [] : ranking,", "ranking,"),
 ("lorcanahunter: sem single-flight", "tools/meta-scout/lorcanahunter.mjs", "if (!inflight) inflight = renew()", "if (true) inflight = renew()"),
 ("lorcanahunter: sem trava entre processos", "tools/meta-scout/lorcanahunter.mjs", "    return store.lock(async () => {\n      const cur = store.load();", "    const cur0 = store.load(); return (async () => {\n      const cur = cur0;"),
 ("lorcanahunter: sem marcação antes do refresh", "tools/meta-scout/lorcanahunter.mjs", "try { store.save({ ...cur, in_flight_since: new Date(now()).toISOString() }, cur.version); }", "try { if (0) store.save(cur, cur.version); }"),
 ("lorcanahunter: não salva o token rotacionado", "tools/meta-scout/lorcanahunter.mjs", "try { store.save({ ...refreshFields(j) }, marked.version); }", "try { if (0) store.save({ ...refreshFields(j) }, marked.version); }"),
 ("lorcanahunter: envia refresh marcado em voo", "tools/meta-scout/lorcanahunter.mjs", "!cur.in_flight_since && now()", "now()"),
 ("lorcanahunter: envia refresh expirado", "tools/meta-scout/lorcanahunter.mjs", "now() < (cur.refresh_expires_at ?? 0) - 60_000", "true"),
 ("lorcanahunter: guarda refresh incerto para reenviar", "tools/meta-scout/lorcanahunter.mjs", "refresh_token: null, in_flight_since: null, discarded:", "in_flight_since: null, discarded:"),
 ("lorcanahunter: bloqueio local ausente", "tools/meta-scout/lorcanahunter.mjs", "const block = (msg) => { blocked = msg; return", "const block = (msg) => { return"),
 ("lorcanahunter: sem renovação antecipada", "tools/meta-scout/lorcanahunter.mjs", "Math.max(300, lifetimeS * 0.1) * 1000", "0"),
 ("lorcanahunter: sem ritmo no endpoint OAuth", "tools/meta-scout/lorcanahunter.mjs", "if (gap > 0) await sleep(gap);", ""),
 ("lorcanahunter: sem cota diária", "tools/meta-scout/lorcanahunter.mjs", "      spend();\n", "\n"),
 ("lorcanahunter: conclui sem commit", "tools/meta-scout/lorcanahunter.mjs", "st.staged[ev.source_ref] = fingerprint; delete", "st.done[ev.source_ref] = fingerprint; delete"),
 ("lorcanahunter: aceita torneio em andamento", "tools/meta-scout/lorcanahunter.mjs", "if (ev.status && !FINISHED.includes(ev.status)) return park(", "if (false) return park("),
 ("lorcanahunter: aceita torneio sem data final passada", "tools/meta-scout/lorcanahunter.mjs", "if ((ev.end_date || ev.date) >= today) return park(", "if (false) return park("),
 ("lorcanahunter: espera gasta tentativas", "tools/meta-scout/lorcanahunter.mjs", "    if (waiting) {", "    if (false) {"),
 ("lorcanahunter: limit acima de 100", "tools/meta-scout/lorcanahunter.mjs", "Math.min(MAX_LIMIT, Number(limit) || MAX_LIMIT)", "(Number(limit) || MAX_LIMIT)"),
 ("lorcanahunter: marca concluído com listas incompletas", "tools/meta-scout/lorcanahunter.mjs", "if (bad.length) return park(", "if (false) return park("),
 ("lorcanahunter: ignora listas anunciadas", "tools/meta-scout/lorcanahunter.mjs", "if (ev.decklists_expected != null && lists.length < ev.decklists_expected) return park(", "if (false) return park("),
 ("lorcanahunter: não reprocessa a fila", "tools/meta-scout/lorcanahunter.mjs", "for (const id of Object.keys(st.pending).sort(", "for (const id of [].sort("),
 ("lorcanahunter: sem limite de tentativas", "tools/meta-scout/lorcanahunter.mjs", "if (attempts >= MAX_ATTEMPTS) {", "if (false) {"),
 ("lorcanahunter: sem portão de autorização", "tools/meta-scout/lorcanahunter.mjs", "  assertAuthorized(registry);\n  // a previous run", "  // a previous run"),
 ("lorcanahunter: lê dados de jogador", "tools/meta-scout/lorcanahunter.mjs", "archetype: null, provider_archetype:", "player: d.player, archetype: null, provider_archetype:"),
 ("lorcanahunter: filtro presumido updated_since", "tools/meta-scout/lorcanahunter.mjs", "const params = { format: FORMAT_CORE, dateFrom: from,", "const params = { format: FORMAT_CORE, updated_since: from, dateFrom: from,"),
 ("piloto: sem exigir permissão de estatísticas derivadas", "tools/meta-scout/pilot.mjs", "if (a.permits?.derived_stats !== true) P.push", "if (false) P.push"),
 ("piloto: sem exigir permissão de armazenar", "tools/meta-scout/pilot.mjs", "if (a.permits?.store !== true) P.push", "if (false) P.push"),
 ("piloto: sem exigir mapeamento confirmado", "tools/meta-scout/pilot.mjs", "if (mappingConfirmed !== true) P.push", "if (false) P.push"),
 ("piloto: sem limite de listas", "tools/meta-scout/pilot.mjs", "if (s.batch.decklists.length > pl.max_lists) {", "if (false) {"),
 ("piloto: aceita sem revisão", "tools/meta-scout/pilot.mjs", "if (!fs.existsSync(ap) ||", "if (false ||"),
 ("piloto: aceita arquivo alterado", "tools/meta-scout/pilot.mjs", "if (sha(fs.readFileSync(path.join(dir, f))) !== h) throw", "if (false) throw"),
 ("lorcanahunter: aceita token sem escopos", "tools/meta-scout/lorcanahunter.mjs", "if (miss.length) { blocked", "if (false) { blocked"),
 ("ingest: aceita fonte não autorizada", "tools/meta-scout/ingest.mjs", "const why = authorizationProblem(SRC.get(sid));", "const why = null;"),
 ("ingest: guarda nome de jogador", "tools/meta-scout/ingest.mjs", "player: null,   // decisão", "player: d.player ?? null,   // decisão"),
 ("ingest: não deduplica listas", "tools/meta-scout/ingest.mjs", "if (seenLists.has(lk)) {", "if (false) {"),
]
TESTS = ['tools/meta-scout/contract.test.mjs', 'tools/meta-scout/ingest.test.mjs', 'tools/meta-scout/most-played.test.mjs', 'tools/meta-scout/lorcanahunter.test.mjs', 'tools/meta-scout/pilot.test.mjs']
base = subprocess.run(['node', '--test'] + TESTS, capture_output=True, text=True, timeout=300)
print('base:', [l for l in base.stdout.splitlines() if l.startswith(('# pass', '# fail'))], 'rc', base.returncode)
assert base.returncode == 0, 'a base precisa passar'
files = sorted({m[1] for m in M}); orig = {f: open(f).read() for f in files}
killed = 0
for name, f, a, b in M:
    s = orig[f]
    if s.count(a) != 1: print(f"?? {name}: trecho não encontrado ({s.count(a)})"); continue
    open(f, 'w').write(s.replace(a, b))
    r = subprocess.run(['node', '--test'] + TESTS, capture_output=True, text=True, timeout=300)
    open(f, 'w').write(s)
    fails = [l for l in r.stdout.splitlines() if l.startswith('# fail')]
    dead = r.returncode != 0
    killed += dead
    print(('MORTA ' if dead else 'VIVA  ') + name + ('  ' + fails[0] if fails else ''))
print(f"{killed}/{len(M)} mutações detectadas")
