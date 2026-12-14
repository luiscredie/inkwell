# Deck Fit mutation check: each mutation removes one guarantee; the tests must fail for every one of them.
#   python3 tools/meta-scout/deck-fit-mutation-check.py   (from the repository root; restores the file)
import subprocess
F = 'tools/meta-scout/deck-fit.mjs'; TESTS = ['tools/meta-scout/deck-fit.test.mjs']
M = [
 ("sem limiar de carta comum", "    if (s < FIT_RULES.common) continue;", "    if (s < 0) continue;"),
 ("impressões alternativas separadas", "    const k = canonical(c.name_en);                       // alternate", "    const k = c.card_id;                       // alternate"),
 ("ignora amostra insuficiente", "  if (weak.length) return", "  if (false) return"),
 ("ignora concentração por evento", "  if (p.max_event_share > FIT_RULES.maxEventShare) why.push", "  if (false) why.push"),
 ("sem limiar de semelhança", "candidates[0].similarity < FIT_RULES.minSimilarity)", "false)"),
 ("ignora as tintas do deck", "profiles.filter((p) => inkKey(new Set(p.inks)) === key)", "profiles.filter((p) => true)"),
 ("a adquirir ignora a coleção", "to_acquire: Math.max(0, typical - have)", "to_acquire: typical"),
 ("pouco usual sem limiar", "if (s <= FIT_RULES.unusual) unusual.push", "if (true) unusual.push"),
 ("analisa deck inválido", "  if (D.issues.length) return", "  if (false) return"),
 ("aceita denominador diferente", "    else if (d !== p.lists) E.push", "    else if (false) E.push"),
 ("aceita perfil inválido", "  if (bad.length) return", "  if (false) return"),
 ("diferença de cópias ignorada", "Math.abs(mine - c.avg_copies) >= FIT_RULES.copiesGap", "false"),
]
base = subprocess.run(['node', '--test'] + TESTS, capture_output=True, text=True)
assert base.returncode == 0, 'a base precisa passar'
orig = open(F).read(); killed = 0
for name, a, b in M:
    if orig.count(a) != 1: print(f'?? {name}: trecho não encontrado'); continue
    open(F, 'w').write(orig.replace(a, b))
    r = subprocess.run(['node', '--test'] + TESTS, capture_output=True, text=True)
    open(F, 'w').write(orig)
    killed += r.returncode != 0; print(('MORTA ' if r.returncode else 'VIVA  ') + name)
print(f'{killed}/{len(M)} mutações detectadas')
