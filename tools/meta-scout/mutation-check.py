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
 ("lorcanahunter: sem single-flight", "tools/meta-scout/lorcanahunter.mjs", "if (!inflight) inflight = renew().finally(() => { inflight = null; });   // single-flight\n      return inflight;", "return renew();"),
 ("lorcanahunter: sem trava entre processos", "tools/meta-scout/lorcanahunter.mjs", "    return store.lock(async () => {\n      const cur = store.load();", "    const cur0 = store.load(); return (async () => {\n      const cur = cur0;"),
 ("lorcanahunter: não salva o token rotacionado", "tools/meta-scout/lorcanahunter.mjs", "try { store.save({ refresh_token: j.refresh_token, rotated_at", "try { if (0) store.save({ refresh_token: j.refresh_token, rotated_at"),
 ("lorcanahunter: falha incerta não bloqueia", "tools/meta-scout/lorcanahunter.mjs", "if (cur?.needs_reauth) throw", "if (false) throw"),
 ("lorcanahunter: bloqueio local ausente", "tools/meta-scout/lorcanahunter.mjs", "    blocked = msg;\n", ""),
 ("lorcanahunter: retenta renovação após falha de rede", "tools/meta-scout/lorcanahunter.mjs", "catch { if (refresh) throw halt(cur, 'renovação sem resposta", "catch { if (false) throw halt(cur, 'renovação sem resposta"),
 ("lorcanahunter: limit acima de 100", "tools/meta-scout/lorcanahunter.mjs", "Math.min(MAX_LIMIT, Number(limit) || MAX_LIMIT)", "(Number(limit) || MAX_LIMIT)"),
 ("lorcanahunter: marca concluído com listas incompletas", "tools/meta-scout/lorcanahunter.mjs", "if (bad.length) return park(", "if (false) return park("),
 ("lorcanahunter: ignora listas anunciadas", "tools/meta-scout/lorcanahunter.mjs", "if (ev.decklists_expected != null && lists.length < ev.decklists_expected) return park(", "if (false) return park("),
 ("lorcanahunter: não reprocessa a fila", "tools/meta-scout/lorcanahunter.mjs", "for (const id of Object.keys(st.pending).sort(", "for (const id of [].sort("),
 ("lorcanahunter: sem limite de tentativas", "tools/meta-scout/lorcanahunter.mjs", "if (attempts >= MAX_ATTEMPTS) {", "if (false) {"),
 ("lorcanahunter: sem portão de autorização", "tools/meta-scout/lorcanahunter.mjs", "  assertAuthorized(registry);\n  const st =", "  const st ="),
 ("lorcanahunter: lê dados de jogador", "tools/meta-scout/lorcanahunter.mjs", "archetype: null, provider_archetype:", "player: d.player, archetype: null, provider_archetype:"),
 ("lorcanahunter: filtro presumido updated_since", "tools/meta-scout/lorcanahunter.mjs", "const params = { format: FORMAT_CORE, dateFrom: from,", "const params = { format: FORMAT_CORE, updated_since: from, dateFrom: from,"),
 ("ingest: aceita fonte não autorizada", "tools/meta-scout/ingest.mjs", "const why = authorizationProblem(SRC.get(sid));", "const why = null;"),
 ("ingest: guarda nome de jogador", "tools/meta-scout/ingest.mjs", "player: null,   // decisão", "player: d.player ?? null,   // decisão"),
 ("ingest: não deduplica listas", "tools/meta-scout/ingest.mjs", "if (seenLists.has(lk)) {", "if (false) {"),
]
TESTS = ['tools/meta-scout/contract.test.mjs', 'tools/meta-scout/ingest.test.mjs', 'tools/meta-scout/most-played.test.mjs', 'tools/meta-scout/lorcanahunter.test.mjs']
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
