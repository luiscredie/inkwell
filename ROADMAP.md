# Inkwell — Roadmap reconciliado

Atualizado em 2026-07-28. Raiz canônica de publicação: `site/`.
Entrada canônica: `site/index.html`. `Inkwell.dc.html` é apenas um espelho
byte a byte para desenvolvimento.

**Direção competitiva de 26/11/2026 (plano aprovado; contrato P0 integrado em 30/11, coleta ainda não iniciada):**
ver ao final o ciclo «Inteligência competitiva Core», que reconcilia M1.8,
M1.9, M2.4, Match Center e Coach V4 sem substituir o histórico abaixo.

## M3V V5 — Match Center visual e coaching (DONE, code)

O Match Center passa de histórico técnico para ciclo de melhoria do jogador,
sem novo schema e sem IA obrigatória:

- “Próximo treino” derivado das cinco partidas mais recentes;
- padrões recorrentes de derrota, aderência ao plano, início da corrida de lore
  e dificuldade para fechar tratados como sinais separados;
- forma recente (últimas cinco versus cinco anteriores), sequência atual,
  média de aderência e cobertura de logs detalhados;
- desempenho por deck salvo, sempre identificado por `deck_id`;
- histórico enriquecido com placar de lore, condição, nota e disponibilidade
  de replay;
- revisão de partida com ação concreta e fatos observáveis, sem apresentar
  inferência como certeza;
- conteúdo completo em EN/PT e layout responsivo;
- função pura `computeMatchCenterInsights()` e suíte canônica V5.

Persistência, importador, replay, sincronização e formato de partidas não foram
alterados. Recomendações são recalculadas a partir de `state.matches`.

## M1.7 — Advisor explicável (DONE, code)
Três blocos: Monte agora (deckStatus + targetCopies 0–10), Cartas compartilhadas
(sharedConflicts com have/demanda/decisão), Próximo deck (purchasesToUnlockNext
canônico). Simulação "Priorizar este deck" (transiente, confirm/reset — não
persiste até confirmar). "Adicionar faltantes à wishlist". EN/PT completos.

## M1.8 — Meta Scout (SCOPED, blocked on data)
App consome artefato opcional `site/data/meta-decks.json` (schema_version,
generated_at, format, source_url/type, event/placement/record, deck_id/archetype/
inks, cartas canônicas, sample_size/confidence, how_to_play, mulligan_guide,
early/mid/late, strengths/weaknesses, difficulty, budget_band). Nova aba "Meta"
(decks recomendados, NÃO seed em state.decks). Por deck: comparação com coleção
(tenho X/60, faltantes, custo, legalidade, overlap com decks salvos, montável-agora).
Selo Comprovado-em-torneio (InkDecks) vs Popular (Dreamborn). Sem win-rate sem
numerador+denominador+fonte. BLOQUEADO: pipeline precisa gerar meta-decks.json +
entrada no manifest (sha256/bytes). App não faz scraping em runtime.

## M1.9 — Player Academy (SCOPED)
Iniciantes: primeira-partida guiada, mulligan trainer (usa deck ativo, gera mãos,
explica manter por curva/inkability/plano), glossário contextual (já existe base),
saúde do deck (curva, % tintável, custo médio, tipos, risco de mão travada em
linguagem simples), "por que esta carta?" (papel: início/remoção/compra/
finalizador/sinergia). Intermediários: deck vs referência, plano de matchup,
revisão pós-partida guiada, treinos de decisão, meta pessoal, upgrade de maior
impacto (usa optimizer). Tudo derivado de state.decks + cards; sem dados externos.

## M2.0 — Replay Fidelity v3 (BLOCKED on sample logs)
Instâncias por carta (cópias repetidas), zonas separadas personagem/item/local,
STR/WILL vivos + modificadores temporários das linhas de stat do log, sing exert,
faces de tinta na ink row, dano por instância/jogador, "mostrar info oculta"
(off por default), incerteza explícita (exact_board_state:false, "Resultado
registrado" em vez de vitória inferida). BLOQUEADO: precisa de logs de exemplo
com linhas STR/WILL/sing/stat-change antes de escrever o parser.

## Regras congeladas

- Não criar `index.html` na raiz do repositório.
- Não editar manualmente `site/data/**`, `site/data-manifest.json` ou
  `site/lorcana-card-images/**`.
- Decks e partidas pertencem ao perfil ativo. O Match Center usa apenas
  `state.decks` do usuário ativo; não existem decks de exemplo embutidos.
- Nenhum deploy/push sem aprovação.
- Um item pós-release não bloqueia a versão corrente sem uma falha reproduzível
  no escopo da versão.

## R0 — Release 1.5.1

### R0.1 — Código M1P-R

Status: **CONCLUÍDO E RECONCILIADO**.

- Overview player-first e price movers.
- Otimizador de portfólio de decks.
- Match Center com importação, análise e timeline.
- Persistência de `activeDeckId`.
- Navegação de cartas, fallback de arte e validação antes da mutação.
- Correções independentes de load/import/sync do deck ativo e limpeza de replay.

Evidência executada neste build:

- release-contract JS: 9/9
- image fallback: 7/7
- UI contract: 29/29
- price movers: 12/12
- deck allocation: 19/19
- Match Center: 12/12
- Match Center R3: 12/12
- Match Center legacy core: 14 assertions
- legality engine: 25/25
- Python: 26/26

### R0.2 — Publicação de `site/` na raiz do Pages

Status: **CORREÇÃO DE CÓDIGO INCLUÍDA; AÇÃO ÚNICA NO GITHUB PENDENTE**.

Constatação em 2026-07-28:

- `https://luiscredie.github.io/inkwell/` retornava 404;
- `https://luiscredie.github.io/inkwell/site/` retornava 200.

O workflow `.github/workflows/deploy-pages.yml` agora publica o conteúdo de
`site/` como a raiz do Pages, somente depois de `Inkwell release checks`
concluir com sucesso. No GitHub, selecionar uma vez:

`Settings → Pages → Build and deployment → Source: GitHub Actions`.

Definição de pronto:

- `/inkwell/` retorna 200 e abre o app;
- `/inkwell/data-manifest.json` retorna 200;
- assets, dados e imagens carregam sem prefixo `/site/`;
- o workflow de deploy aponta para o mesmo SHA validado pela CI.

### R0.3 — Dados de preços

Status: **CONCLUÍDO E VALIDADO NO PUBLICADO**.

Auditoria de 2026-07-28:

- manifest schema 1, gerado em `2026-07-28T20:34:27.977358+00:00`;
- cards 3: 3.442 cartas;
- prices 2: 3.300 IDs com preço;
- price-history 1: 3 snapshots;
- `prices` e `price_history` com sha256 e bytes iguais ao manifesto;
- `validate_release.py --quick` contra os seis artefatos publicados: PASS.

Observação: a árvore completa de imagens não foi baixada nessa verificação; o
validador de card art continua sendo um gate separado.

### R0.4 — Verificação externa final

Status: **PARCIAL**.

Já executado localmente:

- matriz JS completa;
- 26 testes Python;
- validação do snapshot final com a tradução integrada.

Ainda precisa executar no repositório completo:

- GitHub Actions verde para JS, Python e Playwright;
- Playwright smoke contra o app servido;
- validação completa de card art com a árvore de imagens;
- confirmação visual do menu de ordenação no Edge/Windows.

### R0.5 — Tradução PT-BR

Status: **CONCLUÍDO E INTEGRADO**.

- overlay revisado para os mesmos 3.442 `card_id` do banco inglês;
- 3.646 habilidades, 2.679 textos melhorados e zero pendências automáticas;
- 6/6 testes da tradução;
- `cards.pt.json` e `data-manifest.json` empacotados juntos;
- checksum/tamanho regenerados por `tools/refresh_data_manifest.py`;
- snapshot final passou em `validate_release.py --root site --quick`.

## R1 — Replay fidelity v3

Status: **PRÓXIMO BUILD; NÃO BLOQUEIA R0**.

O replay atual é uma timeline determinística de eventos e declara
`exact_board_state: false`. Não apresentar reconstrução inferida como estado
exato.

Escopo:

1. estado por carta com STR/WILL base e modificadores temporários;
2. parser de mudanças de atributo, com duração e expiração explícitas;
3. cantar: exertar o cantor e registrar a música fora da mesa;
4. inkwell com faces ocultas e rotação visual de cartas exertadas;
5. zonas separadas para personagens, itens e locais;
6. lore e custo de movimento de locais;
7. estados Bodyguard, Ward, Resist e Evasive somente quando confirmados;
8. revisão passo a passo com logs de referência.

Critérios:

- fixtures para cada semântica;
- evento desconhecido preservado sem inventar estado;
- reprodução determinística;
- troca de perfil/partida limpa timers e estado;
- EN/PT e desktop/mobile.

## R2 — Legality engine

Status: **CONCLUÍDO, RECONCILIADO E VERIFICADO**.

O engine possui fonte data-driven para:

- sets legais;
- banimentos por ID/nome;
- tamanho mínimo;
- limite padrão e overrides de cópias;
- `validForDeck()` e `validateDeck()` consomem essas regras.

- `maximum_ink_colors` canônico e adapter para `maximum_inks`;
- diagnóstico estruturado por código, mensagem e `card_id`;
- limite de inks no builder, criação, importação e validação completa;
- importações incompletas permitidas para edição;
- violações duras bloqueadas antes de persistir;
- 25/25 testes canônicos.

O `index.html` do delta não foi adotado integralmente: continha Replay visual
fora do escopo e reintroduzia a exclusão incorreta do deck ativo e um segundo
`delMatch()`. Somente a legalidade foi portada por diff.

## R3 — Localização e qualidade de dados

Status: **OVERLAY PT-BR CONCLUÍDO; QUALIDADE CONTÍNUA**.

- overlay PT-BR revisado incorporado;
- manter merge por `card_id` e `ability_id`;
- se a habilidade não puder ser alinhada com segurança, usar EN para a carta
  inteira em vez de associar textos por índice;
- relatório de cobertura, órfãos e fallback;
- auditoria contínua de arte, preço e inkability por `card_id`.

## R4 — Qualidade de produto

Status: **DEFERIDO**.

- perfis seguros v2 e sincronização multi-dispositivo;
- diálogos acessíveis com focus trap e restauração de foco;
- lazy-load/virtualização das listas grandes;
- aprofundamento do coach com evidências de logs;
- melhoria visual responsiva do Match Center.

## R5 — Ideias a definir

- simulador de mão inicial/mulligan;
- compartilhamento/export de decks;
- gerenciador de duplicatas para troca;
- comparação com meta;
- Supabase multi-device após configuração e política de segurança.

## Ordem recomendada

1. adotar o pacote final;
2. habilitar GitHub Actions como origem do Pages;
3. executar CI/Playwright/card-art;
4. fazer um único deploy 1.5.1;
5. iniciar Replay v3 com logs reais;
6. seguir qualidade contínua e produto.

## M2.1 — Account Sync & Import Safety

Status: **CÓDIGO CONCLUÍDO; INSTALAÇÃO DO SUPABASE PENDENTE**.

- sincronização existente endurecida com revisão otimista;
- conflito entre dispositivos não sobrescreve silenciosamente o perfil local;
- snapshot local de conflito preservado;
- schema, função atômica e políticas RLS em
  `supabase/inkwell_profiles.sql`;
- instruções operacionais em `SUPABASE_SETUP.md`;
- estados e mensagens de sync em EN/PT;
- importação de coleção agora abre prévia e não altera dados antes da
  confirmação;
- modo padrão: mesclagem segura pelo maior valor;
- modos adicionais: somar quantidades ou substituir explicitamente;
- snapshot local automático antes de aplicar qualquer importação;
- teste canônico `tools/sync-import-contract.test.mjs` com 8 contratos.

Gate para produção:

1. executar o SQL no painel Supabase;
2. conferir a URL de redirecionamento do GitHub Pages;
3. testar a mesma conta em dois navegadores;
4. executar Playwright após o deploy.


## Visual Replay v2 delta (after deployed release da786668)
Reapplied on top of authoritative commit da786668 as a code-only delta.
- simulateReplay(events,idx): board-state reconstruction — both players' hands (revealed for training), ink total+exerted, drying, exert (90° rotate), damage counters, keyword modifiers active/grey by turn.
- youPlayerOf(match): you=bottom perspective from saved-deck card ownership (state.decks only; no seed decks).
- Fullscreen replay overlay + prev/play/next controls, cleanup via stopReplayTimer.
- exact_board_state:false preserved; imported-log fidelity untouched; Match Center importer/coach/filters/duplicate-protection/legacy unchanged.
- Tests: tools/visual-replay.test.mjs (11 cases). Byte-identical site/index.html ⇄ Inkwell.dc.html.

## Sincronização do working copy com o main (2026-08-05)

O working copy de autoria estava atrasado em relação ao `main`. O `site/index.html`
local era o checkpoint V4-COMPLETE (pré-M2.1) e não continha `mergeCollections`,
prévia de importação nem o compare-and-swap de revisão do sync.

Ação executada: `main` (tree `f2a61d93be4d`) foi trazido para o working copy.

- `site/index.html` e `Inkwell.dc.html` substituídos pela versão M2.1 e verificados
  byte a byte entre si;
- suítes JS faltantes restauradas: `sync-import-contract.test.mjs` e
  `match-center-v5.test.mjs`;
- `package.json`, workflows, `ROADMAP.md`, handoffs M2.1, `SUPABASE_SETUP.md`,
  `supabase/inkwell_profiles.sql` e `docs/INKWELL_PRODUCT_AUDIT_M2_1.md` alinhados;
- nenhum arquivo gerado (`site/data/**`, `data-manifest.json`, imagens, preços,
  dados de usuário) foi tocado;
- nenhum `index.html` criado na raiz.

Correção de defeito encontrada na auditoria: `npm run test:py` apontava para
`tools/test_lorcana_price_agent_daily_v4.py`, que não existe. Corrigido para
`tools/test_ligalorcana_price_agent_daily_v4.py`, o mesmo arquivo que a CI já usa.

`tools/visual-contract.test.mjs` (M3V V1) não existia na CI nem no `test:all`.
Suas 18 asserções foram verificadas contra o `index.html` M2.1 desta sincronização:
18/18 passam (tokens únicos, reduced-motion, focus-ring, alvos de 44 px, guarda de
overflow, paridade EN/PT em 446 chaves, 398 chaves usadas todas presentes, nenhuma
chave crua de portfolio renderizada, espelho byte a byte). A suíte foi promovida
para `npm run test:all` e para o job `js` do `validate.yml`.

Integridade do arquivo confirmada após a cópia: `mergeCollections` na linha 2827,
`mulliganHand` 2699, `simulateReplay` 2931 e `deckHealth` 3471 — as mesmas do
`main`. A diferença de 1.062 bytes contra o GitHub é apenas de fim de linha
(o working copy está todo em LF); nenhum conteúdo foi perdido.

Nada do working copy anterior precisava subir para o `main`: o M2.1 já havia sido
reconciliado sobre o V4 no repositório.

## Limpeza pós-push (2026-08-05)

O push que trouxe a correção do gate também carregou o pacote do price agent v5.
Três arquivos entraram por `git add .` e não deveriam estar versionados — o
próprio `tools/INSTALL_PRICE_AGENT_V5.md` instrui a não commitar o backup:

- `site/data/ligalorcana-prices.before-v5.json` — backup local do cache bruto;
- `tools/__pycache__/ligalorcana_price_agent_daily_v5.cpython-314.pyc` — artefato
  de build;
- `ligalorcana-access-headers.txt` — captura de uma resposta 403 do Cloudflare na
  raiz do repositório. Não contém credenciais (são cabeçalhos de resposta do
  servidor: nonce de CSP e CF-RAY), mas é material de depuração na raiz de deploy.

O repositório não tinha `.gitignore`. Foi criado, cobrindo `__pycache__/`,
`test-results/`, `node_modules/`, `site/data/*.before-*.json` e
`*-access-headers.txt`.

As 11 asserções de `tools/test_ligalorcana_price_agent_daily_v5.py` estavam
versionadas mas fora do `test:py` e do job `python` da CI — a mesma lacuna que o
`visual-contract` tinha. Ambos foram ligados ao gate.

### Estado do refresh de preços

Os artefatos derivados **não** foram republicados neste push: `site/data/prices.json`
e `site/data/price-history.json` não mudaram, e `site/data-manifest.json` continua
consistente com eles (prices sha256 `90f89f83…`, 211.996 bytes, 3.302 IDs com preço).
Mudaram apenas caches intermediários do agente (`ligalorcana-prices.json`,
`card-price-map.json`, `ligalorcana-price-map.v4.json`, `price-analytics.json`),
que não constam do manifesto.

Isso é o comportamento correto do v5: o disjuntor abriu em 401/403 consecutivos e o
agente se recusou a publicar com registros de erro no cache. Consequência prática:
**os preços do site seguem os da validação anterior; o refresh não terminou.**
Rodar `--resume-status` e só publicar quando `remaining_today` for zero e não
houver registros `error`.

## Deploy concluído (2026-08-05)

`tools/visual-contract.test.mjs` foi commitado e a CI ficou verde. M0 a M2.1 estão
publicados. R0.2 fechado.

Retratação: o `0 failed` fixo em `sync-import-contract.test.mjs` não é um gate
decorativo. A suíte usa `node:assert/strict`, cujo throw não é capturado — o node
sai com código diferente de zero e a CI falha. O efeito real é apenas cosmético:
ela para na primeira falha e não imprime resumo. Sem ação necessária.

### Pendências para a próxima sessão

Bloqueio funcional restante:
- ~~rodar `supabase/inkwell_profiles.sql`~~ — feito em 2026-08-05, sync funcionando;
- `git rm --cached` nos 3 arquivos do pacote de limpeza;
- refresh de preços incompleto (disjuntor v5 aberto): rodar `--resume-status`.

Próximo build: M2.2 (Data Health + `import-audit.json`) ou M2.3 (Shared Card Matrix
e caminho inverso card->decks). M2.3 reforça o diferencial; M2.2 fecha o último
risco de perda de dados.

## Sync ativo (2026-08-05)

`inkwell_profiles.sql` executado; o sync responde no ar. M2.1 deixa de estar inerte.

Pendente de confirmação: o teste de aceitação de duas máquinas (item 1d de
`NEXT_STEPS.md`). O caminho felizinho estar funcionando não exercita o
`revision_conflict` — que é justamente a parte que protege a coleção do jogador e
que nunca rodou contra um banco real. Verificar também `rowsecurity = true`: a
chave publishable no `sync-config.json` só é segura com RLS ligado.

## M2.2 — Import Safety & Data Health (2026-08-05)

Entregue no working copy. Escopo confirmado pelo usuário: as três partes.

### Preços nunca bloqueiam o app

Era o defeito mais grave desta área. Em `bootManifest`, um `prices.json` em
formato bruto retornava `{fatal}` e a tela de erro substituía o app inteiro —
coleção, decks, legalidade e partidas ficavam inacessíveis por causa de um preço.
Agora a falha degrada: `priceFailure` recebe `'fetch'`, `'schema'` ou
`'absent'`, os preços aparecem como indisponíveis e todo o resto continua
funcionando. `bootLegacy` segue a mesma postura. `cards.json` continua fatal —
sem cartas não há app.

### Frescor de preços em linguagem de jogador

`priceHealth()` classifica em `fresh` / `stale` / `unavailable` / `unknown`,
com `PRICE_STALE_DAYS = 3`. A tarja âmbar aparece só quando há algo a dizer,
nomeia a data ("Prices are from 2 Aug and may be out of date"), afirma que o resto
está atual, e leva ao painel de detalhes. É dispensável. A view de Preços passa a
mostrar `fonte · as of <data>`.

Isto responde diretamente ao que aconteceu no refresh do v5: os preços estavam
parados e só era possível descobrir lendo o cache do agente. Um jogador não tem
esse acesso.

### Auditoria de importação

`buildImportAudit` produz `inkwell-import-audit/1` com modo de mesclagem, arquivo
de origem, timestamp, contagens (criadas / aumentadas / inalteradas / rejeitadas),
tamanho da coleção antes e depois, `before`/`incoming`/`after` por carta, as
linhas rejeitadas com motivo, e a chave do snapshot de rollback. O download é
oferecido em toda importação: um dry-run na prévia (`-dryrun`, `applied:false`) e
o registro aplicado no painel de resultado que substituiu o toast.

### Linhas não reconhecidas

Os três caminhos de descarte incrementavam um contador. Agora registram
`{where, raw, reason}` — `unknown_id`, `no_match`, `bad_row` — exibidos numa
lista expansível na prévia e incluídos na auditoria. A importação não é bloqueada:
o resto entra e as linhas ignoradas ficam para revisão.

### Saúde dos dados

Painel sempre visível em Ajustes com três linhas em linguagem simples (preços,
cartas no banco, cartas na coleção). O relatório do pipeline — hashes, erros,
warnings — fica atrás de "Detalhes técnicos", recolhido por padrão.

### Verificação

- `tools/data-health-contract.test.mjs`, nova, 26 asserções, 26/26 executadas
  neste ambiente (a lógica foi extraída do `index.html` e executada de fato:
  classificação de frescor nos limites, matemática do audit, imutabilidade das
  coleções, cobertura dos caminhos de rejeição);
- `visual-contract` 18/18, incluindo paridade EN/PT agora em 472 chaves;
- espelho `Inkwell.dc.html` byte a byte;
- `sc-if` 118/118 e `sc-for` 85/85 balanceados; contrato M2.1 intacto
  (CAS de revisão, snapshot pré-importação, prévia antes de mutação).

Não executado aqui (sem runner): `npm run test:all`, `test:py`, Playwright,
`validate_release.py`.

Nenhum dado gerado foi tocado.

### O que M2.2 não inclui

O painel de saúde relata o que o app consegue observar do lado do cliente. Não
expõe estado do agente de preços (disjuntor, `remaining_today`) — isso vive na
máquina que roda o agente, não no navegador. Se quiser isso visível no site, o
agente precisa publicar um pequeno artefato de status no `data-manifest`.

## M2.2 no ar (2026-08-05)

Publicado. `site/index.html` e `Inkwell.dc.html` no `main` com os mesmos offsets
(1850, 2273, 2965, 2984), `package.json` e `validate.yml` com as duas suítes novas.

Observação de manutenção: o script legado `test:js` do `package.json` é um
agregado antigo e não inclui `deck-portfolio-v4`, `match-center-v5`, `i18n`,
`visual-replay`, `visual-contract`, `sync-import` nem `data-health`. Quem rodar
`test:js` esperando cobertura total recebe um verde enganoso. A CI e o `test:all`
estão corretos. Sugestão: apagar `test:js` ou apontá-lo para `test:all`.

### Pendências

- `git rm --cached` nos 3 arquivos (se ainda não feito);
- refresh de preços incompleto: `--resume-status`;
- teste de conflito de revisão (item 1d de `NEXT_STEPS.md`, 30 s no SQL Editor);
- próximo build: M2.3 (Shared Card Matrix + caminho inverso carta→decks).

## Deploy desacoplado dos checks (2026-08-05)

A pedido, com a confirmação de que ninguém externo está acessando o site.

`deploy-pages.yml` passa a disparar em `push` para `main` em vez de esperar a
conclusão de "Inkwell release checks". O gate `workflow_run` e a condição
`conclusion == 'success'` ficaram comentados no próprio arquivo para reversão
imediata.

O workflow de checks continua rodando e reportando — só não bloqueia mais.

Mantido de propósito: o passo **Verify deploy root**. Não é suíte de teste; é a
guarda contra publicar uma raiz estruturalmente quebrada (`site/index.html`,
`support.js`, `data-manifest.json` presentes e nenhum `index.html` na raiz) e
custa nada.

Também removido o script legado `test:js` do `package.json`, que era um agregado
antigo cobrindo 9 de 16 suítes e dava verde enganoso.

### Divergência resolvida

`test:all` passou de 14 para 16 suítes, idêntico ao job `js` da CI:
`match-center-r3.test.mjs` e `match-center-legacy-core.test.cjs` foram
adicionadas. Com o deploy desacoplado o verde local é a única coisa olhada antes
de publicar, então ele precisa ser igual ao da CI, não mais fraco.

Adicionado `npm run verify` = `test:all` + `test:py` + `validate`. Um comando
antes de commitar.

### Ao voltar a ter usuários

Restaurar o gate antes de abrir para qualquer pessoa de fora. Enquanto estiver
desacoplado, um push com regressão vai ao ar em segundos e a CI só avisa depois.

## M2.3 — Shared Cards & Portfolio UX (2026-08-05)

Entregue no working copy. Formato escolhido pelo usuário: deck-first, todas as
cartas de cada deck, contestadas destacadas, dentro da view de Decks, com
recomendação de para qual deck as cópias devem ir.

### Bug do overview corrigido primeiro

Relato do usuário: "in overview it does not show all decks". Causa encontrada na
linha do card **Now Playing**: `others: st.decks.filter(...).slice(0,4)` — o
seletor "Switch deck" cortava em 4 silenciosamente, sem indicar que havia mais.
Com 5+ decks, os excedentes simplesmente não existiam na interface. O `slice`
foi removido; a lista mostra todos os outros decks.

### Motor

`sharedMatrix()` lê a alocação do próprio otimizador (`cardAllocations`) em vez
de recalcular a disputa — a mesma disciplina do V4. Por deck devolve todas as
cartas com cópias possuídas, necessidade, alocado, faltante, demanda total entre
decks, se é contestada, se é escassa, os concorrentes e a recomendação.

Recomendação apenas quando há disputa real (demanda > estoque). O deck escolhido
é o que o plano de fato favorece, e o motivo é derivado do estado do plano:
prioridade fixada, fecha com estas cópias, completa de imediato, ou precisa de
menos cópias. Onde há cópias para todos, nenhuma recomendação é dada — não existe
decisão a tomar.

### Caminho inverso

Decisão minha (o usuário deixou em aberto): cada carta contestada é um botão na
lista do deck; abrir mostra os decks concorrentes com alocado/necessário e a
recomendação. Não usei tooltip — em toque não existe hover, e a informação é
densa demais para caber em um.

Padrão: um deck aberto por vez e uma carta aberta por vez, para não montar
centenas de linhas no DOM. Por padrão a lista mostra só as compartilhadas;
"Ver todas as cartas" abre o inventário completo do deck.

### Verificação

- `tools/shared-cards-contract.test.mjs`, nova, 23 asserções, 23/23 executadas
  aqui (motor extraído por casamento de chaves e executado de verdade com o
  otimizador real): disputa 4 vs 4 aloca exatamente 4 e deixa um deck curto,
  prioridade fixada muda o recomendado, compartilhada com estoque suficiente
  nunca vira curta nem gera recomendação, decks homônimos ficam distinguíveis,
  reprints fundem numa identidade, ordenação põe faltantes no topo;
- `visual-contract` 18/18, paridade EN/PT em 490 chaves;
- espelho byte a byte; `sc-if` 124/124, `sc-for` 88/88;
- `test:all` e o job `js` da CI em 17 suítes cada, sem divergência.

Não executado aqui: `npm run verify` e Playwright.

## M2.4 — Meta-to-Collection Advisor (2026-08-05)

Entregue no working copy, dentro da view de Decks, conforme escolhido.

### Restrição encontrada nos dados, antes de construir

`site/data/meta-decks.json` não contém nenhum dado de torneio. São 3 listas, todas
`source_type: "community_popular"`, com `tournament_result: null`, confiança
0,61–0,66 rotulada `community_reference` e as três marcadas
`work_in_progress: true`. A própria política do arquivo diz: sinal de
popularidade, não prova de torneio.

Então a seção não usa linguagem de tier nem "melhores decks". Chama-se "Listas
populares da comunidade", e um aviso fixo declara que não há resultados de torneio
nestes dados. O aviso só desaparece se algum deck passar a ter
`tournament_result` — há teste para isso.

O arquivo também não está no `data-manifest.json`, portanto não é verificado por
checksum como os outros artefatos. É carregado como opcional e nunca fatal, por
dois caminhos (`data/meta-decks.json` e `meta-decks.json`), sem `loadArtifact`.

### O que a seção faz

Cobertura por lista contra a coleção real (reprints somados por identidade, foils
contam, posse acima do exigido não infla a porcentagem), custo para completar com
os preços do próprio app, contagem de cartas sem preço em vez de tratá-las como
zero, sobreposição com o deck do usuário que mais compartilha cartas, e a lista do
que falta com custo por linha.

Substituições saem apenas de cartas que o usuário possui, casando ink, custo e
tipo, no máximo duas por carta, com a ressalva visível de que não são equivalentes
de estratégia. Sem candidata possuída, nenhuma sugestão — melhor vazio que chute.

### Decisões que ficaram comigo

**Ação:** somente adicionar as faltantes à lista de desejos. Copiar uma lista para
os decks do usuário criaria um deck que ele não montou e que entraria no
otimizador de portfólio — mudaria silenciosamente o plano do Advisor e a matriz de
cartas compartilhadas do M2.3. A wishlist é reversível e não afeta cálculo nenhum.
Nunca remove entradas existentes.

**WIP:** exibidos, com selo "em construção". Esconder 3 de 3 listas deixaria a
seção vazia.

### Bug de i18n encontrado no caminho

Valores em inglês como `'How to play:'` e `'You own instead:'` fazem o extrator de
chaves das suítes de i18n interpretar `play` e `instead` como chaves do dicionário,
gerando falha falsa de paridade EN/PT. Os rótulos passaram a não ter dois-pontos
internos (o template já os apresenta como cabeçalho). Vale como regra ao adicionar
strings: não usar `palavra:` dentro de um valor.

### Verificação

- `tools/meta-advisor-contract.test.mjs`, nova, 32 asserções, 32/32 executadas
  aqui com o motor extraído e rodado de verdade;
- `shared-cards` 23/23 e `data-health` 26/26 reexecutadas sem regressão;
- `visual-contract` 18/18, paridade EN/PT em 512 chaves;
- espelho byte a byte; `sc-if` 132/132, `sc-for` 91/91;
- `test:all` e CI em 18 suítes cada, sem divergência.

Não executado aqui: `npm run verify` e Playwright.

### Limite honesto desta entrega

Não há ingestão semanal automática. O dataset é um seed manual de 29/07. Para o
M2.4 completo como descrito na auditoria, falta um agente que atualize o arquivo
e o registre no `data-manifest.json` — aí a seção passa a ter frescor verificável,
como os preços têm hoje.

## M2.5 — Practice Loop (2026-08-06)

Entregue no working copy. O usuário escolheu as cinco partes, marcadores em
"todos os três, cada um rotulado", tom "apenas descrever o que aconteceu",
caderno chaveado por inks do oponente, e divisão Match Center / Academy.

### Marcadores de decisão

`matchMoments()` segmenta o replay por turno e compara o estado do jogo no início
e no fim de cada turno, usando o próprio `simulateReplay` do M2.0 em vez de um
segundo parser. Por turno avalia três eixos, cada um rotulado:

- **Mesa** — variação de personagens e de STR/WILL efetivo dos dois lados;
- **Lore** — variação de lore no turno, mais detecção de troca de liderança;
- **Tinta gasta** — soma dos custos jogados por cada lado no turno.

Só vira momento quando cruza um limiar (4 de swing de mesa ou 2 de diferença de
personagens; 3 de lore ou uma troca de liderança; 4 de diferença de tinta).

Os "3 momentos para revisar" são os de maior magnitude combinada, reordenados por
turno — a lista lê como a partida aconteceu, não como um ranking. Cada um leva ao
turno exato no replay.

### Nada de conselho

Conforme pedido, os textos só descrevem: "Personagens em mesa — você -2, oponente
0". Há uma nota fixa explicando por quê: o log de replay não tem informação
oculta, então não dá para julgar o que o jogador tinha na mão. Existe teste que
varre o bloco de strings atrás de vocabulário prescritivo.

### Caderno de confrontos

Chaveado pela combinação de inks do oponente, com ordenação normalizada —
Amber/Steel e Steel/Amber são o mesmo confronto. Mostra retrospecto e aproveitamento
ao lado do campo de anotação. Um confronto com anotação mas sem partidas continua
aparecendo: apagar a nota de alguém porque ele ainda não jogou aquilo seria perda
de dado. Sem partidas o aproveitamento é "—", nunca 0%.

### Laboratório de mulligan

Reaproveita o `mulliganHand` do M1.9 e acrescenta `mulliganScore`: jogadas até 3
de tinta, quantidade de inkáveis, cartas de custo 6+, custo médio. A nota só
aparece **depois** que o jogador decide ficar ou mulligar — mostrar antes seria dar
a resposta. O veredito é comparado com a escolha e a base do cálculo fica visível,
com a ressalva de que ele não conhece o confronto nem o plano.

Uma mão com jogadas iniciais mas sem nenhuma carta inkável continua sendo
mulligan; há teste para isso.

### Metas semanais

Três metas: registrar 3 partidas, revisar 2 replays, treinar 5 mãos. A semana é
chaveada pela segunda-feira, então o progresso zera sozinho — sem cron, sem
timestamp de expiração. Progresso de semanas anteriores não é somado.

Registrar partida já contava sozinho; revisar conta ao pular para um momento;
treinar conta ao comprar uma mão.

### Persistência

`matchupNotes` e `goalProgress` entraram no `userPayload`, no `migrateUser` com
default, e nos dois caminhos de carga (local e pull da nuvem). Payloads antigos
sem esses campos carregam normalmente.

### Verificação

- `tools/practice-loop-contract.test.mjs`, nova, 36 asserções, 36/36 executadas
  aqui com os motores extraídos e rodados de verdade contra replays sintéticos;
- `visual-contract` 18/18, paridade EN/PT em 560 chaves;
- espelho byte a byte; `sc-if` 141/141, `sc-for` 99/99;
- `test:all` e CI em 19 suítes cada, sem divergência.

Uma asserção minha estava errada e o teste pegou: eu afirmava que o primeiro
momento de mesa favorecia o oponente, mas o turno em que você baixa a criatura
favorece você — a perda é no turno seguinte. O teste passou a verificar por turno.

Não executado aqui: `npm run verify` e Playwright.

## M2.7 V5 — "Immortal Precision" (2026-08-06)

Quatro mockups do Stitch + `DESIGN.md` recebidos. Esta entrega é a **camada de
tokens**, não o relayout.

### O que os mockups revelaram sobre o código

O sistema de tokens do M3V V0 existia mas nunca foi adotado: **828 hex fixos
contra 28 referências `var()`**. O V1 aplicou "progressivamente" e parou. Trocar a
paleta seria reescrever 470 KB.

Então o primeiro passo foi terminar o retrofit: 484 ocorrências de hex viraram
tokens (escala de texto `--text-1..4`, semânticos, superfícies), com regex
restrita a posições de valor CSS (`:`, `,` ou espaço antes) para não tocar em
atributos `fill="#..."` de SVG. Hoje são **723 referências `var()`**. A partir
daqui, trocar a identidade é editar o bloco `:root`.

### Correção que o DESIGN.md impôs

Minha primeira leitura dos mockups tratou o dourado como cor de ação. O
`DESIGN.md` diz o contrário: **primary é branco puro (#FFFFFF)** com texto
escuro, e o dourado aparece só como acento de valor (`text-gold-relief` no valor
da coleção, gráfico do Mercado). Corrigido:

- `--accent:#ffffff`, `--on-accent:#131313`;
- `--gold:#D4AF37` / `--gold-dim`, reservados a dinheiro e valor;
- funcionais dessaturados conforme "avoiding neon or vibrant hues":
  `--ok:#6ec99a`, `--warn:#d9bb63`, `--err:#ffb4ab`, `--info:#8fb3e0`;
- `--focus-ring` passa a branco (a spec pede borda branca no foco).

O roxo `#b79bff`, identidade antiga, foi absorvido pelo branco — dois acentos
competindo seria pior que nenhum.

### Também aplicado

Superfícies da Void (#131313 → #353534), Playfair Display para títulos e Plus
Jakarta Sans para corpo/UI, glass (`rgba(39,39,42,.55)` + blur 20), `--shadow-ink`,
raios (cards 24 px, `--r-pill` 9999), gutter 24 / margem desktop 64 /
container 1440, e as seis cores de ink atualizadas para a paleta nova.

`--font-mono` continua JetBrains Mono. O DESIGN.md não define monoespaçada, mas o
log de replay e as leituras técnicas dependem de alinhamento tabular. É uma
divergência consciente da spec, não um esquecimento.

### O que NÃO foi feito, e por quê

O relayout (bento grids, painéis de vidro, botões pílula, cabeçalhos Playfair em
escala) é trabalho de markup por view e depende de uma decisão que não é minha:

**os mockups têm 4–5 itens de navegação; o app tem 8 views.**

Mapeamento provável: Visão Geral→overview, Cofre→collection, Mercado→prices,
Forja→decks+deckDetail, Místicos→advisor. Sobram sem casa: **Match Center**
(M2.0 + marcadores do M2.5), **Academy** (M1.9 + caderno, laboratório e metas do
M2.5) e possivelmente o Advisor.

Adotar a navegação dos mockups ao pé da letra esconderia três milestones
terminados. Perguntado ao usuário antes de mexer.

Os mockups também são só PT (o app é EN/PT com 560 chaves), usam Tailwind via CDN
(não vai para produção — os valores foram reimplementados nativamente), têm URLs
de imagem placeholder que vão expirar, e discordam entre si sobre o valor da
coleção (R$ 4.850 / 15.375,94 / 18.450,25) — ruído de mockup; o app calcula.

### Verificação

`visual-contract` 18/18, `i18n-contract` 9/9 (490 usadas, 560 EN, 560 PT),
`practice-loop` 36/36, `meta-advisor` 32/32, `shared-cards` 23/23,
`data-health` 26/26. Espelho byte a byte.

Não executado aqui: `npm run verify` e Playwright. O app não inicia neste
ambiente (sem `site/data/**`), então a aparência nova não foi vista renderizada.

## M2.7 V6 — relayout, parte 1 (2026-08-06)

Marca, navegação, Visão Geral e Coleção. Mercado e Forja ficam para a parte 2.

### Marca e idioma

"Inkwell Brasil / Seu lugar de Lorcana", conforme o usuário. O bloco de marca
perdeu o gradiente dourado e o texto em caixa alta: Playfair em peso 700 sobre a
Void, com a assinatura em cinza. Idioma padrão passa a **pt**.

O toggle EN/PT **fica**. Os mockups são só PT, mas há 566 chaves em paridade e um
teste de contrato que falha se uma faltar — jogar o inglês fora seria destruir
trabalho testado para seguir um mockup que nunca considerou bilinguismo.
"PT-first" foi implementado como padrão, não como exclusividade.

### Navegação

O receio da rodada anterior era exagerado: o app tem **6 itens** de nav, não 8 —
Advisor e Deck Detail são sub-views. Então nada precisou ser escondido.

Nomes novos, PT: **Visão Geral, Coleção, Mercado, Decks, Partidas, Treino**.

Descartei "Cofre", "Místicos" e "Forja" dos mockups. São rótulos de fantasia num
sistema cuja própria spec se descreve como "authoritative, sharp, timeless" — e
"Místicos" não diz a ninguém que ali estão preços. Substantivos simples servem
melhor à precisão do que a mística.

### Visão Geral

A estrutura já era a do mockup (herói "Jogando Agora", KPIs, distribuição de
tinta, mais valiosas). O que mudou foi tratamento: painéis de vidro, Playfair em
44 px nos KPIs e 32 px no nome do deck, rótulos em label-caps com tracking .15em,
botões pílula de 44 px, tinta de fundo por KPI em vez do borrão radial.

O valor da coleção é o único KPI em dourado.

### Coleção

Reconstruída a carta, que era o núcleo do mockup: proporção 2.5/3.5, arte real de
`site/images`, gradiente para a Void na base, chip de raridade e estrela de
wishlist no topo, e rodapé de vidro com nome em Playfair, subtítulo, contagem
Normal / Foil e valor. Grade de 158 px para 230 px com gutter de 24.

Somada a faixa de resumo do mockup: total na coleção com separação normal/foil,
valor estimado em dourado, e custo para completar — este último já existia,
sozinho, e agora tem companhia.

### Defeito que o redesenho revelou

A view de Coleção tinha texto em inglês cravado no markup: "Cost", "↓ Export",
"↑ Import", "Cost to acquire what's missing", "No cards match", "Clear filters",
"‹ Prev", "Next ›". Passavam no `i18n-contract` porque a suíte só verifica
chamadas `this.t()`, não literais. Num app que agora abre em português, apareciam
em inglês para todo mundo. Traduzidos, com 7 chaves novas em EN e PT.

### Verificação

`visual-contract` 18/18, `i18n-contract` 9/9 (499 usadas, 566 EN, 566 PT),
`practice-loop` 36/36, `meta-advisor` 32/32, `shared-cards` 23/23,
`data-health` 26/26. `sc-if` 141/141, `sc-for` 99/99, espelho byte a byte.

Não visto renderizado: o app não inicia aqui sem `site/data/**`.

### Divergência consciente da spec

O DESIGN.md manda botão primário branco; o mockup da Visão Geral mostra o CTA
"REGISTRAR PARTIDA" em dourado. Segui a spec — ela é a regra que escala para 8
views, o mockup é uma instância. O dourado fica reservado a valor. Fácil de
inverter se preferir o mockup.

## Logo — moeda de colecionador (2026-08-06)

O usuário enviou a arte da moeda: disco dourado com "INKWELL BRASIL / SEU LUGAR DE
LORCANA" gravado e os seis inks como segmentos no aro. É o "Collector Coin Logo"
que os mockups já referenciavam com placeholder.

Processada de 1024×1024 / 2,1 MB para `site/ink/logo-coin.png` a 256×256, com a
borda plana do render recortada (3,5%) e máscara circular, para assentar em
qualquer superfície sem moldura.

Aplicada em três lugares: marca do rail (44 px, ao lado do wordmark), onboarding
(132 px, sombra em vez do brilho dourado antigo) e **favicon** — que não existia
no app. Nenhuma referência a `ink/logo.svg` sobrou.

Aos 40–44 px o texto gravado não se lê; funciona como selo dourado e o wordmark ao
lado carrega o nome. É o comportamento correto para uma marca desse tipo.

### Conflito de design system encontrado na mesma pasta

O upload trouxe também um `DESIGN.md` de **outro** sistema, "Digital Grimoire":
primary ametista `#f8d8ff`, fundo em gradiente radial a partir de
`void-depth #1a0a20`, "orbital nav" flutuante, ouro como terciário.

Isso contradiz o "Immortal Precision" implementado (primary branco, Void chapado
`#131313`, sidebar). A mensagem foi só "logo", então **não troquei o sistema** —
apenas a logo entrou. Se o Digital Grimoire for a direção nova, é decisão separada
e desfaz a paleta atual.

Verificação: as seis suítes seguem verdes (visual 18/18, i18n 9/9 com 566 chaves,
practice 36, meta 32, shared 23, data-health 26).

## M2.7 V7 — shell "Digital Grimoire" (2026-08-06)

Terceira rodada de mockups. Antes de mexer, li o `DESIGN.md` novo: **é o mesmo
"Immortal Precision"** já implementado, token por token. "Digital Grimoire" é o
nome que o Stitch deu ao produto naqueles mocks, não um sistema visual novo.

Consequência prática: a paleta e a tipografia não mudaram nada. O que mudou é o
**shell**, e só isso foi refeito. (O `DESIGN.md` de um upload anterior era de fato
um sistema ametista diferente; esse foi descartado.)

### Rail orbital

O sidebar de 248 px virou uma pílula de vidro flutuante de 86 px, fixa e centrada
na vertical, com ícone e micro-rótulo por item. Mantive o `id="rail"` e as classes
`.rail-nav` / `.rail-label` de propósito: todo o CSS responsivo que transforma o
rail em barra inferior no mobile continua valendo, só precisou anular
`transform` e `border-radius`.

### Barra superior e título de página

A marca (moeda + wordmark) saiu do rail e foi para a barra superior, junto de
busca, idioma e perfil. O título da página saiu da barra e virou cabeçalho de
conteúdo: sobrescrito em label-caps, Playfair 48/56, subtítulo em 18/28 — como
"The Great Vault" e "Market Mystics" nos mockups.

O avatar de perfil era `.ink-mobile-profile` (`display:none` no desktop) porque o
perfil vivia no rodapé do rail. Com o rail reduzido a ícones, passou a aparecer
sempre.

### Bug pré-existente que o título grande expôs

O mapa `titles` não tinha entrada para `advisor`, e a de `deckDetail` usava
`sub_deck` com subtítulo vazio. Com o título em 23 px na barra isso passava
despercebido; em 48 px no corpo, o Advisor apareceria escrito "Visão Geral".
Corrigido: `deckDetail` mostra o nome do deck com subtítulo próprio, e `advisor`
tem título e subtítulo.

### Também

Sobrescritos por seção (Painel, Acervo, Índice LigaLorcana, Construção, Registro
de partidas, Prática) em EN e PT, e um radial discreto atrás do conteúdo — os
screenshots têm essa profundidade, ainda que a spec descreva a Void como chapada.

### Não feito, de propósito

A pasta trouxe `three.js/code.html` e `shader/code.html`. São fundos animados.
Não foram ligados: custam GPU contínua num app que já roda otimizador de
portfólio e simulação de replay, e contradizem o "quiet power" da própria spec.
Se quiser, entra como enfeite opcional e desligável, não como padrão.

A barra superior dos mockups tem um CTA primário ("Summon Ink", "Sync Codex").
Não inventei um: qual seria a ação primária por view é decisão de produto.

### Verificação

`visual-contract` 18/18, `i18n-contract` 9/9 (573 chaves EN e PT),
`practice-loop` 36/36, `meta-advisor` 32/32, `shared-cards` 23/23,
`data-health` 26/26. `sc-if` 139/139, `sc-for` 98/98, `<aside>` balanceado,
espelho byte a byte.

A queda de 141→139 em `sc-if` e 99→98 em `sc-for` é a remoção do bloco de perfil
do rail, que continha dois `sc-if` e um `sc-for`. Confere.

## V8 — tipografia sem serifa e filtro Core/Infinity (2026-08-06)

### Fonte

O usuário apontou "Atividade de Partidas" como a fonte que quer. Esse é o rótulo
de um KPI, que renderiza em **Plus Jakarta Sans** — a família de corpo/UI. Ou
seja: o pedido é tirar a serifa.

Playfair Display saiu por completo. `--font-title` e `--font-serif` agora apontam
para Plus Jakarta Sans, e a família foi removida do link do Google Fonts (menos
uma requisição e quatro pesos que não seriam usados). Zero ocorrências de
"Playfair" e zero de `,serif` restaram.

Títulos grandes ganharam compensação: uma grotesca em 44–48 px precisa de mais
peso e tracking mais fechado que uma serifa de display no mesmo tamanho, então
esses passaram de 700 para 800 com `letter-spacing:-.03em`.

### Bug que eu mesmo tinha introduzido, corrigido aqui

No retrofit de tokens do V5, a substituição de `'JetBrains Mono'` por
`var(--font-mono)` atingiu também a **própria definição** do token, que virou
`--font-mono: var(--font-mono), monospace` — auto-referência. CSS descarta a
declaração inválida, então desde o V5 todo número tabular do app (placar, replay,
preços, IDs) caía na monoespaçada genérica do sistema em vez da JetBrains Mono.

Nenhuma suíte pegou: o contrato visual verifica que os tokens estão definidos uma
vez, não que o valor é válido. Corrigido para
`'JetBrains Mono',ui-monospace,monospace`.

### Filtro Core / Infinity na Coleção

Reaproveita `legalInFormat(card,'core')`, que já existia para validação de deck e
usa `legality.json` quando publicado, com `CORE_SETS` como fallback.

Decisão que precisa de confirmação: **Infinity não tem rotação**, então um filtro
"Infinity" literal casaria com todas as cartas e não filtraria nada. Implementei o
par como oposto útil:

- **Core** — só cartas legais na rotação atual;
- **Infinity** — só cartas **fora** da rotação, isto é, que existem apenas no
  Infinity.

Os dois chips desligam para "todas". O `title` de cada um diz isso em texto, para
o rótulo curto não enganar. Se preferir que "Infinity" signifique literalmente
"todo o pool", é uma linha.

### Verificação

`visual-contract` 18/18, `i18n-contract` 9/9 (578 chaves EN e PT),
`practice-loop` 36/36, `meta-advisor` 32/32, `shared-cards` 23/23,
`data-health` 26/26. `sc-if` 139/139, `sc-for` 99/99, espelho byte a byte.

## V9 — números grandes estourando os tiles (2026-08-06)

Dois relatos do usuário, mesma causa raiz: dimensionei os numerais de display sem
considerar o comprimento das strings em reais.

### O que estava errado

**"Faltando"** no herói Jogando Agora: `missingText` concatenava duas unidades
diferentes numa string só — `4 · R$ 179,60` — renderizada em 26 px bold. Quebrava
no meio, deixando um "4 ·" órfão na primeira linha.

**"Valor da Coleção"** no KPI: `R$ 11.732,60` em 44 px fixos dentro de um tile de
coluna mínima 210 px. Cortava no "6".

Em ambos o número é o dado mais importante da tela, e era o que não dava para ler.

### Correção

`fitSize(str,max,mid,min)` escolhe o tamanho pelo **comprimento da string**, não
pelo slot: até 6 caracteres o tamanho cheio, até 9 o intermediário, acima disso o
menor. Verificado com valores reais:

| valor | tamanho |
|---|---|
| `4` · `67%` · `2.047` | 44 px |
| `R$ 179,60` | 34 px |
| `R$ 11.732,60` · `R$ 1.234.567,89` | 27 px |

Aplicado nos 4 KPIs da Visão Geral e nos 3 tiles de resumo da Coleção, com
`overflow-wrap:anywhere` como rede de segurança e coluna mínima de 210 → 248 px.

O tile "Faltando" passou a ter três linhas próprias: contagem em 26 px, custo em
mono dourado 12,5 px, rótulo. Duas unidades, duas linhas.

### Verificação

As seis suítes verdes; `fitSize` executada aqui contra sete valores reais.
`sc-if` 140/140, `sc-for` 99/99, espelho byte a byte.

Vale rever os outros lugares com moeda em corpo grande (Mercado, Advisor) — o
mesmo risco existe onde ainda houver tamanho fixo.

## V10 — colunas da Coleção (2026-08-06)

Seletor de 4 a 8 cartas por linha no desktop, e 2 fixas no mobile.

A grade era `repeat(auto-fill,minmax(230px,1fr))` — o número de colunas era
consequência da largura da janela, não uma escolha. Agora é
`repeat(N,minmax(0,1fr))` com N vindo do estado.

O `minmax(0,1fr)` importa: com `1fr` puro, o conteúdo mínimo de cada tile impede
a coluna de encolher e a grade estoura para a direita em 8 colunas.

A preferência grava em `localStorage` (`inkwell_collcols`) e é lida na
inicialização com clamp de 4–8. **Não entra no `userPayload`**: é ajuste de tela,
por dispositivo — sincronizar isso faria o telefone herdar a escolha do desktop.

### Faixas

- **≤ 860 px** — 2 por linha, gutter menor, seletor escondido;
- **861–1240 px** — 3 por linha, seletor escondido. Sem isso, 8 colunas num laptop
  de 1280 px dariam tiles de ~130 px, ilegíveis;
- **> 1240 px** — a escolha do usuário vale.

Esconder o seletor onde ele não tem efeito é melhor que deixá-lo visível e inerte.

### Verificação

Seis suítes verdes, `sc-for` 100/100, espelho byte a byte.

## V11 — Living Ink, modo performance e paleta do guia (2026-08-06)

Chegou o `claude_implementation_instructions.md`. Implementado o que ele pede,
com três desvios declarados.

### Paleta

Fundo para `#0a0c10`, vidro para `rgba(255,255,255,.03)` com blur 24 px, ametista
`#8e5b9b` adicionada como acento. O `#app` deixou de pintar fundo próprio — agora
é transparente sobre o shader.

### Living Ink (shader)

O GLSL é **o do pacote, sem alterações** na matemática. Só a cor de charcoal foi
ajustada de `vec3(0.06,0.07,0.09)` para `vec3(0.039,0.047,0.063)`, que é o
`#0a0c10` do próprio guia — o shader original vinha calibrado para `#0e0e0e` e
destoaria da superfície.

WebGL puro, sem dependência. Otimizações que não estavam no pedido mas são
obrigatórias num app que também roda otimizador de portfólio:

- render em **meia resolução** e DPR travado em 1 — é um borrão lento, ninguém vê
  a diferença, e corta ~75% dos pixels;
- `precision mediump` em vez de `highp`;
- o loop **para quando a aba está em segundo plano** (`document.hidden`);
- `powerPreference:'low-power'`;
- `cancelAnimationFrame` e remoção do listener de resize quando o canvas some.

### Modo performance

Pílula no canto inferior direito, como no mock. Padrão **desligado** (efeitos
ligados), conforme a spec. Persistido em `localStorage`.

Três situações forçam o fundo estático **independente do toggle**:
`prefers-reduced-motion`, telas ≤ 860 px, e ausência de WebGL. O último é
importante: sem contexto WebGL o app cairia para um fundo preto vazio; agora liga
o modo performance sozinho.

O fallback não é uma cor chapada — são dois radiais (ametista e ouro) que mantêm a
profundidade sem custo de GPU.

### Também

Densidade padrão da Coleção de 4 para **5** por linha (o guia pede 5–6). Moeda no
header a 48 px e na tela de entrada a `min(400px,62vw)`, ambos conforme o guia.

### Três desvios do guia

**Fonte.** O guia pede "Inter ou uma sans-serif limpa estilo Apple". Ficou Plus
Jakarta Sans, que atende à descrição e é exatamente a fonte que o usuário apontou
como a que gosta ("Atividade de Partidas"). Trocar por Inter seria seguir a letra
do documento contra a preferência declarada.

**Three.js.** O vórtice 3D atrás da moeda não foi implementado. São ~600 KB de
biblioteca para um elemento decorativo, num arquivo único que já tem 483 KB. O
shader entrega a sensação de "artefato vivo" com zero dependências. Se o vórtice
for essencial, entra — mas como carga sob demanda e só com o modo performance
desligado.

**Hero da landing.** O mock "Illuminary" é uma página de apresentação com título,
descrição e dois CTAs. A Visão Geral do app é um painel de quem já entrou; pôr um
hero de marketing acima empurraria os dados reais para baixo da dobra. A moeda em
400 px foi para o **onboarding**, que é o momento de landing de verdade.

### Bug pego na própria entrega

Ao adicionar a limpeza do shader criei um **segundo `componentWillUnmount`** na
classe. Em JS o último vence silenciosamente, então o
`componentWillUnmount(){ this.unbindModalKeys(); }` que já existia deixaria de
rodar — vazamento dos handlers de teclado dos modais a cada desmontagem.

Corrigido: a limpeza do shader virou `releaseInkShader()` e o
`componentWillUnmount` existente passou a chamá-la. Um só método de ciclo de vida.

### Verificação

Seis suítes verdes (584 chaves EN e PT). Shader conferido no arquivo: `void main`,
loop e `gl_FragColor` intactos, chaves balanceadas. `sc-if` 142/142,
`sc-for` 100/100, espelho byte a byte.

Não visto rodando: sem `site/data/**` o app não inicia aqui, e WebGL não é
exercitável neste ambiente. **O shader precisa de olho humano** — é a primeira
coisa a checar, junto do toggle e do comportamento em aba de fundo.

## V12 — fundação do Master Implementation Guide (2026-08-06)

Aplicado o que o guia define com precisão. As três seções novas (A/B/C) não foram
construídas — o motivo está no fim.

### Tipografia: Inter

O guia nomeia **Inter** explicitamente, e é a segunda vez que um guia pede isso.
Trocado de Plus Jakarta Sans.

Vale registrar por que isso não contradiz o usuário: ele apontou "Atividade de
Partidas" dizendo que gostava daquela fonte, num pedido cujo teor era *"não quero
garamond nem serifa"*. Inter e Plus Jakarta são ambas grotescas humanistas quase
indistinguíveis naquele tamanho de rótulo. O pedido real — nada de serifa — segue
atendido. Reverter é uma linha.

Escala de pesos do guia aplicada onde tem efeito: **300** no parágrafo de abertura
de cada página, **500** nos rótulos em caixa alta (eram 700).

Desvio: o guia pede 300 para "body". Não apliquei 300 ao corpo global — em 12–13 px
sobre fundo `#0a0c10`, Inter Light fica fina demais e perde contraste. Fica 300 só
onde o texto é grande o bastante para sustentar.

### Exatidões do guia

- fundo do modo performance agora é literalmente
  `radial-gradient(circle at center,#1a1c23 0%,#0a0c10 100%)`;
- borda do vidro de `.07` para `rgba(255,255,255,.05)`;
- moeda: 480 px no hero (era 400), 40 px na navegação (era 48).

### Por que A, B e C não foram construídas

As três seções pedem dados que o app **não tem**. Auditado antes de escrever
qualquer coisa:

| Seção | Precisa de | Existe? |
|---|---|---|
| A · Ink Log Analyst | inkability, curva, mulligan | **sim** (`inkableOf`, `deckHealth`, `mulliganHand`) |
| A · Ink Log Analyst | play rate, win-when-played por carta | **não** — os logs de partida não registram por carta |
| A · Ink Log Analyst | goldfish sim "T-5.4" | **não** — não existe simulador de turnos |
| B · Arbitrage Manager | preço em USD ao lado do BRL | **não** — só LigaLorcana em BRL |
| B · Portfolio ROI | custo de aquisição por carta | **não** — a coleção guarda quantidade, não o que foi pago |
| B · Meta Decay | resultados de campeonato | **não** — `meta-decks.json` é popularidade, sem torneio |
| C · Volatility Alerts | histórico de preço | **sim** (`priceHistoryArtifact`, movers) |
| C · Meta-Game Pulse | meta share % | **não** |
| C · Advisor Insights | texto de análise | parcial (AI Coach existe) |

Construir esses painéis agora significaria inventar números. "42% de risco de
obsolescência", "T-5.4 para vencer", "spread de -12% vs global" — nos mockups são
placeholders; no app seriam mentiras com aparência de dado. É exatamente o
problema que o M2.4 evitou ao recusar linguagem de tier sem dado de torneio.

O que **dá** para construir hoje, sem inventar nada:

1. **Inkability** (A) — percentual inkável vs não-inkável do deck, que é
   literalmente o que o guia pede em "Logic", e os dados existem;
2. **Volatility Alerts** (C) — sparklines de maiores variações, a partir do
   histórico de preços que já alimenta os movers;
3. **Wishlist com alvo de preço** (B) — a wishlist existe; falta só o campo de
   preço-alvo e o marcador de quando o mercado cruza.

O resto precisa de dado novo: custo de aquisição no import, um feed de preço em
USD, e ingestão de resultados de torneio.

### Verificação

Seis suítes verdes (584 chaves), espelho byte a byte, `sc-if` 142/142.

## V13 — revisão de arte-final (2026-08-06)

Quatro apontamentos do usuário. Todos corrigidos; um deles era um bug real que eu
tinha introduzido.

### 1. O Living Ink não aparecia — bug meu

O shader estava correto e rodando. O que faltava: `#ink-scroll` ainda carregava
um `background` com dois radiais, herdado do V7. Como o canvas é `position:fixed`
em `z-index:0` e o `#ink-scroll` está acima, o conteúdo pintava por cima do
shader inteiro. Eu tinha zerado o fundo do `#app`, mas não o do scroller.

`#ink-scroll{background:transparent}`. Uma linha.

Lição registrada: ao trocar para fundo global, não basta limpar o container raiz —
qualquer camada intermediária com `background` própria anula tudo abaixo dela.

### 2. Coleção: o texto da carta cobria a arte

O rodapé de vidro ficava **sobre** a imagem, tampando o terço inferior — que é
onde ficam nome e texto da carta impressos. Havia ainda um gradiente escuro por
cima da arte só para o texto branco ter contraste.

Invertido: a arte agora aparece inteira e limpa, e nome, quantidades e preço
foram para **fora** da imagem, logo abaixo. O gradiente saiu junto — existia para
resolver um problema que deixou de existir.

Quantidades passaram a mono compacto (`4  2 foil`) em vez de três blocos
rotulados. Numa grade de 5 a 8 colunas não há largura para rótulos, e o rodapé de
vidro forçava altura fixa que cortava a carta.

### 3. Idiomas misturados

Varredura completa do arquivo: **41 strings em inglês** apareciam com o app em
português.

- 25 literais no template (Cancel, No grouping, Sign out, Backup & Settings,
  Pipeline report, Reload…);
- 12 toasts em `showToast('...')` — nunca passaram por `this.t()`;
- 3 atributos (`aria-label="Close"`, dois `title`);
- 1 frase com markup no meio ("Signed in as <b>email</b>...").

Todas em chaves EN/PT. O dicionário foi de 584 para **617 chaves em cada idioma**.

A varredura virou parte do processo: procurar nós de texto literais no template e
`showToast` com string crua. O `i18n-contract` valida paridade e chaves usadas,
mas não detecta texto que **nunca foi ligado** ao dicionário — foi assim que 41
strings passaram.

### 4. Sobreposição no mobile

A pílula de performance ficava fixa no canto inferior direito, exatamente sobre a
barra de navegação inferior. Escondida em telas ≤ 860 px — e, nessas telas, o
shader já é desligado à força, então o controle não controlava nada mesmo.

### Verificação

Seis suítes verdes, 617 chaves EN e PT, `sc-if` 142/142, `sc-for` 100/100,
espelho byte a byte. Restam no template apenas o slogan "Seu lugar de Lorcana"
(nome da marca, não traduzível) e três nomes de variável em holes.

Não visto rodando. **O shader é a primeira coisa a conferir** — a correção é
plausível mas não foi observada.

## V14 — replay navegável, inkability e wishlist (2026-08-06)

Três frentes pedidas. A pesquisa sobre replays de TCG digital confirmou o que o
usuário já tinha escolhido no formulário: **linha do tempo arrastável com capítulos
por turno**, marcadores clicáveis, e controle de velocidade — o padrão de player de
vídeo, não de "próximo evento".

### Replay

Timeline com `<input type="range">` real sobre o índice de eventos, capítulos
derivados de `replayChapters()` (um por turno, com faixa contígua), marcadores dos
momentos do M2.5 como botões clicáveis, e velocidade 0,5× / 1× / 2×.

Arrastar para o meio de um turno para a reprodução — o scrub e o timer não brigam.
Mudar a velocidade durante a reprodução reinicia o timer na nova taxa em vez de
esperar o tique antigo.

### Três bugs reais, achados pelos testes

**1. "Your turn begins" não era reconhecido.** O padrão aceitava `Player 1`,
`You`, `You's` e `Opponent` — mas não **`Your`**, que é a forma que um log de
verdade usa. Um replay assim ficava sem nenhum capítulo, e a timeline sem
divisões. Corrigido nos três lugares que compartilham o padrão (capítulos,
momentos, simulação) e a atribuição de jogador passou a aceitar qualquer forma que
comece com "You".

**2. Painel de inkability invisível em deck saudável.** O painel estava **dentro**
do `sc-if` de avisos. Deck sem avisos, painel inexistente — exatamente o deck em
que se quer confirmar que a proporção está boa. O card de saúde foi elevado para
condição própria; os chips de aviso continuam condicionais, e deck limpo agora
mostra uma linha positiva em vez de card vazio.

**3. Tinta do oponente: calculada, nunca renderizada.** `oppInkPips` existia no
`renderVals` e não aparecia no template. Pior: a linha do oponente mostrava
`exerted/total` enquanto a sua mostrava `disponível/total` — o mesmo glifo com
leituras opostas nos dois lados da mesa. Agora as duas linhas são idênticas: pips
douradas e disponível/total.

As pips também carregavam booleano onde o template esperava cor, então pintavam
`background:true`.

### Inkability

Percentual inkável do deck com barra, contagem inkável/não-inkável e uma frase
descritiva por faixa (≥55% ok, ≥45% limítrofe, abaixo disso provável perda de ink
drop). Usa `inkableOf()`, que já respeita as correções do usuário.

### Wishlist

Preço-alvo por carta, com marcação quando o mercado cruza. Aceita vírgula decimal,
arredonda a centavos, e recusa entrada inválida sem gravar NaN. Entradas antigas
(valor `1`, sem alvo) continuam válidas — a wishlist legada não é perdida.

### Verificação

`tools/replay-ux-contract.test.mjs`, nova, **33/33 executadas aqui** com os motores
extraídos por casamento de chaves. Suítes existentes: visual 18/18, i18n 9/9
(639 chaves), practice 36, meta 32, shared 23, data-health 26. `test:all` e CI em
20 suítes cada, sem divergência. Espelho byte a byte.

Não visto rodando — sem `site/data/**` o app não inicia aqui.

## V15 — custo de aquisição e M2.6 Beginner Journey (2026-08-07)

### Custo de aquisição

Era o dado que destravava mais coisa, e agora entra pelo import.

`parseMoney()` aceita os dois formatos que aparecem na prática: `R$ 1.234,56`
(pt-BR) e `1,234.56` (en). Rejeita vazio, lixo e negativo devolvendo `null` —
nunca 0, porque "pagou zero" e "não sei quanto pagou" são fatos diferentes e
tratá-los igual arruinaria qualquer média.

Colunas reconhecidas nos dois ramos de CSV (Dreamborn e nativo): `price`,
`unit price`, `paid`, `purchase price`, `preço`, `custo`, `valor pago`, e as
variantes de total. Total tem precedência sobre unitário quando ambos existem.

**Forma do dado:** `acquisition[cardId] = {paid: total, qty: cópias}`. Guardar
total em vez de preço unitário é o que faz a média ficar honesta: comprar 2 a 10
e depois 1 a 40 dá média 20 (60/3), não 25 ((10+40)/2). Tem teste para exatamente
esse caso.

O custo **sempre acumula**, independente do modo de merge da coleção. Importar a
mesma compra duas vezes conta dobrado — mas substituir descartaria em silêncio o
que um arquivo anterior informou. Acumular e reportar quantas linhas trouxeram
preço é o comportamento defensável; o audit registra `rows_with_cost` e
`cards_costed`. O snapshot de rollback também passou a incluir o custo, senão
desfazer o import deixaria o custo órfão.

### ROI de portfólio

Compara pago × valor atual — **só nas cópias cujo custo é conhecido**. Misturar
conhecido e desconhecido produziria um número com cara de total que não é total.

Três recusas deliberadas:
- sem nenhum custo registrado, não há ROI — não existe "0%";
- possuir 10 cópias com custo de 2 conhecido compara 2, não extrapola;
- carta com custo registrado que não está mais na coleção é ignorada, senão uma
  carta vendida ficaria inflando o total pago para sempre.

O painel declara a cobertura ("X de Y cópias têm custo conhecido") e avisa quantas
ficaram de fora. Se não houver coluna de preço, o preview diz isso e explica como
adicionar.

### M2.6 Beginner Journey

O app já tinha 5 trilhas de lições. O que faltava não era mais conteúdo — era
**ordem**. Uma biblioteca de lições não responde "e agora?".

`beginnerJourney()` são 6 passos cujo estado vem do estado real do usuário, não de
um checklist: leu a lição, cadastrou carta, criou deck, deck chegou a 60, registrou
partida, revisou replay. Nada é marcado à mão.

Exatamente um passo é "atual" a qualquer momento, e o passo bloqueado nunca vira o
atual: revisar replay exige uma partida **com log**, e apontar para algo impossível
seria pior que não apontar. O bloqueio se explica em vez de só ficar cinza.

Virou a primeira aba da Academy e o padrão, porque é a resposta para quem abre o
app sem saber o que fazer.

### Verificação

`tools/journey-cost-contract.test.mjs`, nova, **37/37 na primeira execução**.
Suítes existentes: replay-ux 33, practice 36, meta 32, shared 23, data-health 26,
visual 18/18, i18n 9/9 (670 chaves EN e PT). `test:all` e CI em 21 suítes cada,
sem divergência. `sc-if` 154/154, `sc-for` 110/110, espelho byte a byte.

Não visto rodando — sem `site/data/**` o app não inicia aqui. Vale testar com um
CSV real que tenha coluna de preço.

## V16 — hotfix: replay quebrava com "Your turn begins" (2026-08-08)

Erro em produção: `Root.renderVals(): Cannot set properties of undefined (setting
'inkExert')`, tela vermelha ao abrir replay.

### Causa

Bug meu, do V14. Naquela entrega o teste apontou que `Your turn begins` não era
reconhecido, e eu ampliei o regex em três lugares para aceitar `Your`. Mas dentro
de `simulateReplay` o mapeamento de ator não é feito pelo mesmo trecho — é o helper
`P()`, que continuou conhecendo só `You`:

```js
const P=(x)=>x==='You'?1:(x==='Opponent'?2:+x);
```

Com `Your`, `P` caía no `+x` e devolvia `NaN`. Então `S[NaN].inkExert=0` estourava
no primeiro marcador de turno — ou seja, o regex passou a **reconhecer** a linha e
entregá-la a um mapeamento que não sabia traduzi-la. Antes do V14 a linha era
ignorada e não quebrava nada.

Lição: ampliar um reconhecedor obriga a revisar todo consumidor do valor
reconhecido. Eu corrigi as duas atribuições que usavam `m[2]==='You'` e não
procurei um terceiro consumidor com forma diferente.

### Correção

`P()` passou a aceitar qualquer forma iniciada por "You" e a devolver `null` — nunca
`NaN` — para qualquer coisa que não seja jogador 1 ou 2.

Além disso, `simulateReplay` ganhou `slot(p)`, que devolve um objeto descartável
para ator desconhecido. Três escritas indexavam `S` direto com o resultado de
`P()`; agora nenhuma indexa sem checagem. Um evento inválido custa **aquele
evento**, não a tela inteira. Um log de terceiros com uma linha estranha não deve
derrubar o app.

### Verificação

Três testes de regressão novos em `replay-ux-contract` (36/36), com
`simulateReplay` extraída e executada de verdade:
- log com `Your turn begins` simula e a tinta vai para o jogador 1;
- `Player 7` (inexistente) não derruba a simulação e os eventos válidos continuam
  valendo;
- nenhuma escrita indexa `S` sem checar o jogador.

Demais suítes: journey-cost 37, practice 36, meta 32, shared 23, data-health 26,
visual 18/18, i18n 9/9 (670 chaves). Espelho byte a byte.

## M2.7 — acessibilidade, movimento e orçamento de performance (2026-08-08)

Auditoria antes de mexer. O que ela encontrou:

### Acessibilidade

**`<html>` sem `lang`.** O leitor de tela escolhia a voz errada — texto em
português lido com fonética inglesa. Agora acompanha o seletor de idioma
(`pt-BR` / `en`).

**Toasts mudos.** `role="status"` + `aria-live="polite"`: "Backup restaurado" e
"Coleção exportada" nunca eram anunciados. Confirmação que só existe visualmente
não é confirmação para quem não vê.

**Sem link de pulo.** São ~110 paradas de navegação antes do conteúdo, em toda
view. Link "Ir para o conteúdo" que aparece no foco — posicionado fora da tela,
não `display:none`, senão sairia da ordem de tabulação.

**Arte das cartas sem `alt`.** Três `<img>` de carta anunciavam nada. Agora levam
o nome. A moeda decorativa do hero continua com `alt=""` — anunciá-la seria ruído.

**Controles só-ícone sem nome:** os steppers `−`/`+`, e os botões EN/PT que um
leitor de tela lia como duas letras soltas.

**Inputs de arquivo ocultos recebiam foco.** `display:none` não basta em todos os
navegadores; ganharam `tabindex="-1"` e `aria-hidden`.

### Alvos de toque

Steppers de quantidade estavam em **24 px**. Também havia botões a 28 e 30 px.
Nenhum controle declara menos de 32 px agora, e o teste falha se voltar.

### Movimento

O lift de hover era inline por card, com `style-hover`. Virou `.ink-lift`, uma
regra só, dentro de `@media (hover:hover)` — em toque, hover não existe e o
efeito ficava preso após o tap.

### Bug de CSS achado pelo próprio teste

Coloquei `@media (prefers-reduced-motion){ .ink-skip{transition:none} }` **antes**
da regra base do `.ink-skip`. Mesma especificidade: quem vem depois vence. A regra
de reduced-motion não fazia nada. Movida para depois, com teste que verifica a
ordem — não só a existência.

### Orçamento de performance

**29 `backdrop-filter`.** Blur é a pintura mais cara da página e o custo aparece
justamente em GPU de celular. Duas mudanças:

- em telas ≤ 860 px, blur desligado — as superfícies mantêm a cor, só não borram;
- **modo performance agora derruba o blur também**, não só o shader. O botão
  promete custo menor; entregar só metade era promessa quebrada.

Descoberto no caminho: havia dois breakpoints de 860 px escritos diferente
(`@media(` sem espaço), o que fez o teste enxergar só um. Normalizados.

### Chave duplicada no dicionário

`perRow` já existia com `'{n} / row'` e eu criei uma segunda com `'row'`. Em JS a
última vence em silêncio. Removida a minha, e o teste passou a rejeitar qualquer
chave definida duas vezes — o `i18n-contract` valida paridade e uso, mas não
duplicata.

### Não feito: biblioteca de componentes

O M2.7 previa extrair componentes. São 1.231 atributos `style` inline num arquivo
único, e o modelo de Design Component pinta a partir de estilo inline — extrair
para classes atrasaria a primeira pintura. A padronização real veio pelos tokens
(V5) e agora pelo movimento. Extração de módulo é assunto do M3.

### Verificação

`tools/a11y-perf-contract.test.mjs`, nova, 27/27. Demais: replay-ux 36,
journey-cost 37, practice 36, meta 32, shared 23, data-health 26, visual 18/18,
i18n 9/9 (676 chaves). `test:all` e CI em 22 suítes, sem divergência.

Não visto rodando. Vale conferir com teclado (Tab logo ao abrir mostra o link de
pulo) e com o modo performance ligado.

## M3 · PWA — instalável e utilizável offline (2026-08-08)

Primeiro item do M3. Escolhido antes do scanner e da telemetria porque resolve uma
situação concreta: conferir coleção e decks numa loja com wi-fi ruim.

### Política de cache, não uma regra só

O ponto de partida foi como cada arquivo se comporta:

| O quê | Estratégia | Por quê |
|---|---|---|
| shell (html, js) | network-first | atualização precisa conseguir chegar |
| `data-manifest.json` | network-first | é o ponteiro de versão; se ficar velho, prende tudo numa build antiga |
| dados versionados | cache-first | o manifest nomeia a versão, então são imutáveis |
| `prices.json` | network-first | mudam diariamente; o app já rotula defasagem |
| arte das cartas | cache-first + teto | uma coleção grande encheria o disco em silêncio |
| dados do usuário | **nunca** | ficam em localStorage e Supabase; cache poderia ressuscitar registro apagado |

A ordem das regras importa: `data-manifest.json` e `prices.json` são testados
**antes** da regra genérica de `.json`, senão nunca rodariam. Há teste para essa
ordem, não só para a existência das regras.

O teto de arte é 600 entradas, com descarte do mais antigo. Sem isso, milhares de
imagens ficariam para sempre.

`c.add()` por item em vez de `addAll()`: com `addAll`, um único 404 falha a
instalação inteira do service worker.

### Atualização é oferecida, nunca forçada

Quando uma versão nova instala com a aba aberta, aparece um aviso com botão. Nada
de `location.reload()` automático — recarregar no meio de um import descartaria o
preview.

### Registro protegido

O espelho `Inkwell.dc.html` abre de `file://`, onde registrar service worker lança
exceção. O registro checa `https?:` e a existência da API, e engole falha — PWA
quebrado não pode impedir o app de abrir.

### Offline

Banner com `aria-live` dizendo o que continua funcionando: coleção e decks sim,
preços podem estar defasados. Vago ("sem conexão") deixaria o usuário sem saber se
pode confiar no que está vendo.

### Ícones

Gerados de `logo-coin.png`: 192 e 512, com 10% de respiro e fundo `#0a0c10`,
declarados também como `maskable` — sem isso o Android recorta a gravação da moeda.

Todos os caminhos do manifest são relativos. Absolutos quebrariam num site de
projeto do GitHub Pages, que serve a partir de subpasta.

### Verificação

`tools/pwa-contract.test.mjs`, nova, **32/32 na primeira execução** — inclusive
parse do service worker como JS e existência dos arquivos de ícone. Demais:
a11y-perf 27, replay-ux 36, journey-cost 37, practice 36, meta 32, shared 23,
data-health 26, visual 18/18, i18n 9/9 (681 chaves). `test:all` e CI em 23 suítes.

Não visto rodando. Service worker só funciona em `https` ou `localhost` — depois
do deploy vale conferir instalação, modo avião e o aviso de atualização.

### Restante do M3

Scanner de cartas (precisa de decisão sobre OCR e fonte), extração de módulos,
telemetria (sem usuários externos ainda, então sem urgência).

## M4 — Mesa de replay: redesenho (planejado, 2026-08-08)

Oito apontamentos do usuário sobre a tela de replay. Organizados abaixo. A
observação que muda o plano: **1, 2, 5 e 8 não são quatro problemas — são um só.**

A mesa hoje é uma pilha vertical sem sistema de layout. Texto do evento e barra do
jogador ocupam a mesma faixa (daí a sobreposição), e as cartas não têm zona
própria, então tamanho vira sobra de espaço. Corrigir o layout resolve os quatro
de uma vez. Tratar como quatro tickets separados produziria quatro remendos.

### Fase 1 — Zonas nomeadas (itens 1, 2, 5, 8)

O mockup do usuário (imagem 3) já dá a resposta: cada coisa com lugar fixo.

- coluna esquerda: **Deck** e **Descarte**;
- centro: **Battlefield**, em grade de slots;
- coluna direita: **Lore** e o **log de turnos** — o painel lateral pedido no
  item 1, que é também onde o texto do evento para de brigar com a mesa;
- faixa inferior: **The Inkwell** (tinta) e a mão.

Com zona fixa, carta ganha tamanho mínimo em vez de herdar sobra. Mão maior que
mesa, porque é onde se lê texto.

**Questão honesta:** o mockup mostra Deck e Descarte como contadores. O replay é
reconstrução a partir de log — o log nem sempre diz o que foi para o descarte.
Mostrar número que não sabemos seria inventar. Provável saída: mostrar a zona com
o que dá para afirmar e marcar o resto como desconhecido, no mesmo espírito do
"Reconstrução estimada" que já existe.

### Fase 2 — Identidade da carta (item 3)

Bug real, causa localizada. `cardByName(n)` devolve `a[0]` — a primeira carta com
aquele nome na ordem de carregamento, sem critério. Se a impressão Enchanted vier
primeiro, é ela que aparece, mesmo o jogador não a possuindo.

Regra a implementar, na ordem pedida:
1. a cópia que **o usuário possui** (a coleção sabe);
2. se possui mais de uma, a mais barata entre as que possui;
3. se não possui nenhuma, **a mais barata** do banco.

Isso também conserta a mesa mostrar arte que o jogador nunca viu na mão.

### Fase 3 — Tinta visível (item 4)

Verso oficial da carta já salvo em `site/ink/card-back.png` (440×612, do arquivo
enviado). Cartas viradas para tinta passam a mostrar o verso, empilhadas, em vez
das pips douradas atuais — que o usuário não conseguia ver.

### Fase 4 — Mão do oponente (item 6)

Já existe `replayShowHidden`, mas escondido. Vira um toggle explícito na mesa.
Com ele desligado, a mão do oponente aparece como versos contados; ligado, revela.
A distinção entre "não sei" e "sei e escondo" continua sendo do usuário.

### Fase 5 — Texto da carta ao clicar (item 7)

Clicar numa carta mostra a metade inferior da arte, da barra de tinta para baixo —
onde ficam habilidades e texto. Sai de graça do `object-position` sobre a imagem
que já existe, sem precisar de dado novo.

### Ordem

Fase 2 é independente e pequena; pode sair antes. Fases 1, 3, 4 e 5 tocam a mesma
tela e saem juntas, senão a mesa fica meio redesenhada.

## M4 — Mesa de replay redesenhada (2026-08-08)

Os 8 apontamentos, entregues juntos como pedido.

### Correção que o usuário me deu

Eu tinha proposto não mostrar Deck e Descarte, achando que o log não dizia o que
era descartado. O usuário conferiu os logs e corrigiu: **diz sim** — descarte
sempre decorre de desafio, ação ou canção. Estava errado, e a correção virou
funcionalidade em vez de omissão.

Implementado: `deck` decrementa em mão inicial e em cada compra; `discard` recebe
banimento, ação resolvida e canção cantada. Verificado com log sintético —
60 cartas, 7 de mão, 1 compra → 52 no deck; canção e personagem banido no
descarte.

O tamanho do deck só é conhecido quando o deck é conhecido. Sem isso mostra "—",
não 60 chutado.

### Um problema, não quatro (itens 1, 2, 5, 8)

A mesa era pilha vertical: texto do evento e barra do jogador dividiam faixa, e
carta herdava sobra de espaço. Agora é grade de zonas, como o mockup:

- **coluna esquerda** (132 px): Deck e Descarte dos dois jogadores, com a última
  carta descartada visível;
- **centro**: Lore, mão do oponente, campo dele, campo seu, O Tinteiro, sua mão;
- **coluna direita** (300 px): log de turnos, todos os eventos, mais recente no
  topo, cada linha clicável para pular até ali.

Carta de campo passou de miniatura para 98 px. Abaixo de 1100 px o log some antes
de o campo apertar; abaixo de 720 px vira coluna única.

### Carta errada (item 3)

`cardByName` devolvia `a[0]` — a primeira impressão na ordem de carregamento, sem
critério. Daí a Enchanted no meio da mesa.

Agora: cópia que o usuário possui → entre as que possui, a mais barata → se não
possui nenhuma, a mais barata do banco; empate resolve pela raridade menor. Com
cache, invalidado a cada import, já que a preferência depende da coleção.

### Tinta (item 4)

Verso oficial da carta, do arquivo enviado, em `site/ink/card-back.png`. As pips
douradas sumiram — eram justamente o que não dava para ver.

### Mão (itens 5, 6, 7)

Mão a 148×74 px mostrando a faixa superior da carta. Clique em **qualquer** carta
— mão, campo, item, mão do oponente revelada — abre a carta inteira até 74vh, onde
o texto de regras se lê.

Mão do oponente continua no toggle "Mostrar info oculta", agora no cabeçalho da
mesa. Desligado, versos contados; ligado, revela.

### Verificação

`replay-ux-contract` passou de 36 para **46**, com 10 asserções novas: deck e
descarte rastreados, tamanho desconhecido vira "—", log em ordem inversa e
navegável, zonas nomeadas, log colapsa antes do campo, clique abre carta inteira,
mão legível, seleção de impressão por posse e preço, cache invalidado no import.

Demais: a11y-perf 27, journey-cost 37, practice 36, meta 32, shared 23,
data-health 26, pwa 32, visual 18/18, i18n 9/9 (688 chaves). Espelho byte a byte.

Não visto rodando.

## M4.1 — hotfix: `this.deckSize is not a function` (2026-08-08)

Erro ao abrir a mesa em tela cheia. Bug meu, do M4.

O método real chama-se `deckCount`. Escrevi `this.deckSize(d2)` e conferi com um
grep que deu positivo — mas o que ele encontrou foi o **parâmetro** `deckSize` que
eu mesmo tinha acabado de adicionar em `simulateReplay`, não um método. Grep
confirmando o próprio texto recém-escrito não é verificação.

Havia um segundo uso, no `beginnerJourney`, escrito como
`this.deckSize?this.deckSize(d):fallback`. Protegido pela guarda, nunca quebrou —
mas silenciosamente usava sempre o fallback, que conta entradas cruas do deck em
vez de passar pelo índice de cartas. Corrigido junto.

Teste novo: `this.deckSize(` não pode aparecer no arquivo, e `deckCount` precisa
existir como método declarado. 47/47 no replay-ux.

## M4.2 — mesa de replay, segunda passada (2026-08-08)

Doze apontamentos após o M4. Três eram consequência de uma decisão errada minha.

### O banner de evento era o problema, não a solução

Eu tinha mantido a faixa "T0 · Your starting hand: …" acima dos controles. Ela
repetia o que o log lateral já mostra, roubava altura da mesa, e ainda assim o
usuário reclamou que a linha da mão inicial **não estava no log**. Estava — só
que a atenção ia para o banner.

Removido. O texto vive no log, a mesa recuperou ~60 px de altura, e três itens da
lista (banner, altura, mão invisível) caíram juntos.

### Preâmbulo do exportador

A linha "lifetime" que o usuário não reconhecia vem do cabeçalho do arquivo, não
do jogo. O log agora começa no primeiro evento real — mão inicial, marcador de
turno ou "--- Turn N ---" — e descarta o que vem antes. A mão inicial é
justamente o primeiro evento válido, então continua no topo.

### Altura da mesa

O centro virou grade de cinco faixas: mão do oponente, campo dele, divisória,
seu campo, sua mão. Os campos são as únicas faixas elásticas, então tudo que
sobra de altura vai para as cartas. Antes era coluna rolante e a mão saía da tela.

Sua mão a 76×96 px; a do oponente a 44 px, que basta para contar versos.

### Coluna lateral

Lore grande acima de Deck e Descarte, Tinteiro abaixo — na ordem pedida, espelhada
entre os dois jogadores. A tinta usa o verso da carta em 20 px, empilhado.

### Legenda fora, estado sobre a carta

O texto sob cada carta saiu. Força e vontade viram faixa translúcida no rodapé da
própria arte; dano em vermelho ao lado; **secando** vira etiqueta azul sobre o
canto superior. Menos linhas, mais carta.

Exercer não escurece mais a carta — reduzir opacidade escondia justamente o que se
queria olhar. E a rotação passou a ser transição, não salto.

### Ações e canções finalmente aparecem

Antes, uma ação resolvia invisível: o log dizia que aconteceu e nada na mesa se
mexia, porque ação não tem zona de campo. Agora, quando o evento atual é uma ação
ou canção, ela aparece como carta na divisória entre os dois campos, com seta
animada até o alvo quando a mesma linha nomeia uma criatura em jogo. Depois segue
para o descarte, que já era rastreado desde o M4.

O alvo é inferido do texto do evento — só é mostrado quando o nome bate com algo
que está em campo. Sem isso, seria seta apontando para lugar nenhum.

### Verificação

`replay-ux-contract` de 47 para **57**. As dez novas travam: banner removido,
preâmbulo filtrado sem perder a mão inicial, ação com carta e seta, ausência de
legenda sob a carta, etiqueta de secando, exercer sem opacidade, animação de
virada, coluna lateral com lore/deck/descarte/tinteiro, divisória entre campos,
mão legível.

Demais suítes verdes: a11y-perf 27, journey-cost 37, practice 36, meta 32,
shared 23, data-health 26, pwa 32, visual 18/18, i18n 9/9 (689 chaves).

Não visto rodando.

## Simulador — prontidão de deck e lançamento a partir do Inkwell (2026-08-09)

Pedido: codificar os decks cadastrados e recodificar ao concluir edição, import ou
criação. Entreguei outra coisa, e o motivo importa.

### Por que não codifiquei

"Codificar" uma carta, no simulador, é escrever a regra dela em TypeScript no
motor. Não é dado que o site tenha — é código no repositório do simulador.

Antes de concluir isso, medi. O catálogo tem `abilities` estruturado, então testei
gerar automaticamente. Dos 3.442 cards: 506 sem habilidade (vanilla) e 1.034 com
keyword — keyword tem parâmetro explícito e é puramente mecânica, dá para executar
sem interpretar texto. Os outros 2.612 têm `triggered`, `static`, `activated` ou
`rules_text`: texto livre em inglês.

Nos **seus dois decks**, o que a geração automática cobriria: **18%** e **10%** das
60 cartas. Não desbloqueia nenhum dos dois. E traduzir texto livre por heurística
daria partida silenciosamente errada — pior que a recusa atual, porque o erro não
aparece.

Então gerar "codificação" no site seria produzir um arquivo com cara de solução
que não faz o deck rodar.

### O que entreguei

**Prontidão no simulador**, painel na tela do deck. Lê `abilities` do catálogo e
classifica cada carta em três: vanilla, só-keyword (jogável) e precisa-de-mão.
Mostra percentual por **cópias**, não por nomes distintos — 1 carta bloqueada em 60
é 98%, e dizer "1 de 19 nomes" enganaria.

Lista quais cartas bloqueiam, recolhida por padrão. E as jogáveis por keyword com
a keyword e o parâmetro à mostra, porque é a evidência de que a classificação não
é chute.

**Seleção de deck cadastrado**, que era o item 12: seletor de oponente entre seus
outros decks, e botão que abre o simulador já com as duas listas. `deckToList`
exporta sem o sufixo "(10-60)" — o mesmo sufixo que quebrava o parser antes.

O botão de jogar só aparece quando existe um segundo deck. Abrir o simulador sem
oponente não leva a nada.

### O que isso resolve e o que não resolve

Resolve saber, antes de tentar, se o deck roda — e abrir com um clique quando
roda. Não resolve fazer os seus decks rodarem: para isso, alguém escreve as ~23
regras que faltam, no repo do simulador. A prontidão diz exatamente quais.

### Verificação

`tools/sim-readiness-contract.test.mjs`, nova, **25/25**, com os motores extraídos
e executados: classificação por tipo de ability, uma carta manual bloqueando o
deck, percentual por cópias, ordenação pelo maior bloqueador, export sem sufixo de
set, URL relativa, parâmetro ausente quando não há oponente.

Demais: replay-ux 57, a11y-perf 27, journey-cost 37, practice 36, meta 32,
shared 23, data-health 26, pwa 33, visual 18/18, i18n 9/9 (698 chaves).
`test:all` e CI em 23 suítes, sem divergência. Espelho byte a byte.

## Comunidades de loja (MVP em 05/11/2026) — próximos passos, fora do MVP

O MVP liga uma comunidade de loja a uma loja do Play Hub (`store.id`, aprovação por admin
da Inkwell) e mostra os eventos dela (`supabase/community_store.sql`, `rph-events ?store=`).
Ficam para depois, sem data:

- discussões por evento;
- notificações de campeonatos e alertas aos membros;
- estatísticas para lojas e ferramentas avançadas para organizadores;
- personalização comercial das páginas, patrocínios, parcerias e monetização.

## Decks · Montar — evolução do editor de decks (aprovada pelo Conselho em 21/11/2026)

Hoje, ao editar a lista, a busca mostra cartas de outras tintas bloqueadas com "Outra tinta".
A direção aprovada: o editor mostra as cartas que cabem nas tintas do deck, em grade visual,
como Dreamborn, lorcana.gg e duels.ink. Quatro fases, nesta ordem:

1. **Grade com filtros (Fase 1 — em implementação).** Ao tocar em "Editar lista":
   - tintas: sem tinta, escolha até duas; com uma, as cartas dela e a escolha da segunda; com duas,
     só cartas compatíveis (as de duas tintas só quando as duas são do deck); "Mostrar todas as
     tintas" para explorar. O editor nunca tira cartas nem muda as tintas sozinho;
   - grade de cartas com imagem, custo, tintável, `− n/4 +`, quantas você tem e quantas faltam,
     ampliar pelo botão do olho; uma entrada por carta (as impressões juntas); não ter a carta não
     impede de pôr no deck;
   - filtros: tintas, custo, tipo, legais no formato, "Só as que tenho"; em "Mais filtros", coleção,
     tintável ou não e mecânicas (Evasive, Bodyguard, Challenger, Shift, Singer…);
   - busca por nome e por texto de habilidade; o texto vem de `site/data/card-text.json`, buscado só
     quando usado;
   - celular primeiro (320–430 px): duas colunas, abas "Cartas" e "Meu deck 52/60", busca, filtros
     e rolagem mantidos ao pôr e tirar cartas.
2. **Painel do deck sempre visível (Fase 2 — PR #314, aprovada com ajustes em 23/11/2026).** Cartas, tintáveis,
   curva de 7 colunas, cartas que faltam e valor para completar, numa linha de 28 px no celular e num painel no
   computador.
3. **Mão de teste e mulligan.** Comprar uma mão inicial e treinar o mulligan com o deck.
4. **Exportar para jogar.** Levar a lista para os simuladores onde se joga.

As fases 2 a 4 são detalhadas e aprovadas antes de começar.

Melhoria futura (registrada na aprovação da Fase 1, 23/11/2026): quando alguém tira a última tinta
de um deck que tem cartas, essa escolha fica guardada só no navegador onde foi feita. Em outro
aparelho, o deck volta a mostrar as tintas das cartas. Para valer em todos os aparelhos, o deck
precisa guardar no banco que ficou sem tintas de propósito; isso exige uma mudança no banco, a ser
aprovada à parte.

Limitação de UX da Fase 1 (registrada na revisão da Fase 2, 23/11/2026): com o teclado do celular aberto, os
filtros (tintas, custo, tipo, tintabilidade) ficam entre a busca e a grade, então os resultados da busca não
aparecem logo abaixo do campo. O critério original da Fase 2 ("o começo da primeira fileira de cartas visível
com o teclado aberto") não foi atendido por isso. O PR #314 garante só o que depende do painel: busca inteira à
vista e barra fixa de no máximo 96 px. Resolver pede reorganizar os filtros da Fase 1 (por exemplo, recolhê-los
enquanto se digita), a decidir à parte.

Regras que valem para todas: legalidade, limite de cópias, coleção, desfazer, importação e as abas
Análise, Faltando, Jogos, Plano, Fada Madrinha, preparo para evento e compartilhamento continuam
as mesmas.


## Pendências novas — Preços e filtro de tintabilidade (23/11/2026)

Relato do usuário com captura de tela no iPhone, em Preços → Valor da coleção,
23/11/2026. Registro de investigação/aceite; **nenhuma correção de produção
autorizada por esta seção**.

### P1 — Divergência aparente entre valor destacado e gráfico da coleção

- Evidência visual: o KPI "Valor agora" começa com "R$ 29.918…" (texto cortado
  no cartão do celular), enquanto o gráfico mostra "R$ 24.655,15" no alto;
  o eixo temporal termina em 22/nov., e há 31 registros na série mostrada.
  Os valores exatos do KPI truncado não estão disponíveis na captura.
- Diagnóstico inicial no código `src/site/precos/precos.template.html`:
  o KPI usa `priceN/priceF` dos preços atuais; `valueAt(s.prices)` reavalia
  a coleção atual nos preços de cada snapshot histórico, com fallback para o
  preço atual quando falta cotação naquele snapshot; o texto superior do SVG
  representa `hi = max(pts.v)`, **não o último ponto da série**. Portanto,
  não é correto assumir que o número do gráfico é a avaliação de hoje. A causa
  quantitativa da diferença **ainda não foi demonstrada**.
- Investigar datas e cobertura dos datasets, preços Foil estimados, fallback
  Liga/TCGplayer, IDs sem cotação, alterações da coleção e diferenças entre
  base atual e série histórica. Registrar a reconciliação por fonte e data,
  sem forçar números distintos a coincidir artificialmente.
- Aceite: rotular claramente máximo da série, última data/valor e "Valor agora";
  quando houver diferença, explicá-la corretamente com data/fonte/coverage.
  A série deve usar a coleção atual em cada data, sem perder registros com
  preço ausente silenciosamente. Testes com snapshots defasados, preços
  ausentes, Foil estimado e conjuntos distintos de IDs.
- Corrigir o **corte/overflow do KPI em 320–430 px**: o valor completo e a
  unidade devem ficar legíveis sem invadir o cartão adjacente. Validar em
  WebKit e Chromium. Não alterar os preços salvos pelo coletor.

### P2 — Filtro Todas / Tintáveis / Não tintáveis em Decks e no construtor

- Já existe `B.inkw` com "Tintáveis" e "Não tintáveis" em **Mais filtros**
  da Fase 1 do construtor (`src/site/decks/decks.template.html`).
  O problema na montagem é principalmente **descoberta**: destacar o controle
  na área principal, sem duplicar lógica de inkability.
- Adicionar filtro equivalente para a **visualização das cartas de um deck**
  (não somente o catálogo da montagem), com três estados: Todas (padrão),
  Tintáveis, Não tintáveis. Preservar o contexto entre Cartas / Meu deck quando
  fizer sentido, com rótulos inequívocos.
- Aceite: usar a propriedade canônica `inkable`; atualizar somente os itens
  visíveis, sem remover cartas, recalcular incorretamente quantidades, mudar
  preços/estatísticas ou salvar mudanças no deck. Testar cores simples/duplas,
  cartas de diferentes sets, versões alternativas, acessibilidade e telas
  320–430 px. Considerar a coexistência com os filtros de custo/tipo/set.
- Coordenar a exposição do filtro com o painel da Fase 2; o novo painel deverá
  manter os totais **do deck inteiro**, não apenas das cartas filtradas.

Ordem sugerida: diagnosticar a divergência de Preços antes de considerar
concluída qualquer melhoria que exponha estimativas de valor. Implementações
em PRs separados e draft; não incluir modificações de banco, coletor,
produção ou merge automático.

### Situação em 23/11/2026 (reconciliação após os PRs #312, #313 e #314)

**Publicado em 23/11/2026**, na ordem aprovada pelo Conselho: #312 → #313 → #314 (rebaseado na `main`
depois do #313, com os 4 checks verdes na nova base) → este registro.
- O deploy do GitHub Pages publicou o commit `50cf41f` da `main`.
- As páginas servidas em inkwell.com.br (Decks e Preços) são idênticas às da `main` nesse commit.
- Os testes das três entregas rodaram contra o site publicado, com Supabase simulado e sem ler nem
  alterar dados reais: 36/36 no Chromium e 36/36 no WebKit (iPhone).
- Revisão visual em 1280, 390 e 320 px: sem erros de JavaScript, sem imagens quebradas e sem valor
  cortado.
- Nenhum teste foi feito em celular real.

- **P1 — Valor da coleção (#312, publicado).** A causa quantitativa foi demonstrada: são duas avaliações
  diferentes e as duas estão corretas.
  - O "Valor agora" usa os preços atuais, com a Liga Lorcana quando há cotação recente e o TCGplayer
    nas demais cartas.
  - O gráfico reavalia a coleção atual só no histórico do TCGplayer, para comparar as datas pela
    mesma fonte.
  - Com 1 cópia de cada carta com preço, o "Valor agora" fica 11,9% acima do TCGplayer do mesmo
    dia, e a diferença cresce numa coleção de cartas caras.
  - O texto no alto do gráfico era o máximo da série. Agora a página mostra o último registro, o
    maior valor e o primeiro, cada um com data.
  - Quando há diferença, a página lista o que pode contribuir para ela: preços da Liga, datas
    diferentes e cartas sem preço do TCGplayer em alguma data. Nenhum desses fatores é
    apresentado como causa única.
  - Uma carta ausente de um registro histórico passou a usar o preço de hoje do TCGplayer, e não
    mais o da Liga, e é contada à parte. Os registros com cobertura parcial também são informados.
  - O corte do valor em 320–430 px foi corrigido.
  - Nenhum preço salvo, coletor ou banco foi alterado.
- **P2 — Todas / Tintáveis / Não tintáveis (#313, publicado).** O filtro está na lista do deck, com as
  contagens do deck inteiro. No construtor, saiu de "Mais filtros" para os filtros principais.
  - O estado é o mesmo na lista e no construtor.
  - É só visualização: nada é salvo, e contagem, Visão geral, Análise e preços usam o deck inteiro.
  - Usa a propriedade canônica `inkable`.
- **Fase 2 do Deck Builder (#314, publicado).** Contém:
  - no celular, uma linha de 28 px com cartas, tintáveis, curva de 7 colunas (≤1…7+, custo 0 em
    ≤1), cartas que faltam e valor para completar ("+ N sem preço" quando falta preço);
  - no computador, um painel no topo da coluna do deck;
  - tocar no valor abre a aba Faltando;
  - nenhuma requisição nova: os números vêm de `measure()` e `DV.summary()`, com os mesmos preços
    do "Valor agora".

Pendências conhecidas (sem duplicar as entradas já registradas em "Decks · Montar"):

- **Grade com o teclado aberto:** é uma limitação de UX da Fase 1, registrada em "Decks · Montar"
  pelo #314. O critério original da Fase 2 não foi atendido.
- **Tintas entre aparelhos:** a escolha "sem tinta" fica só no navegador onde foi feita. É melhoria
  futura em "Decks · Montar" e depende de uma mudança no banco a ser aprovada à parte.
- **Termo "tintáveis":** a aba Análise ainda diz "inkáveis", e o resto do site diz "tintáveis".
  Padronizar numa mudança própria, sem alterar cálculos.
- **WebKit instável (#286):** os testes J1 e o de histórico do sharedeck às vezes falham no WebKit
  sob carga e passam ao repetir. Isso já aconteceu também em PRs que não mexem em Decks (#312).
  Não é regressão destas entregas, mas continua aberto e ficou mais frequente. Em 23/11, depois que o
  #314 acrescentou testes de WebKit, o J1 falhou em 5 de 9 execuções do CI do #314 e uma vez na
  `main` (`50cf41f`), o que adiou o deploy até repetir o job. Localmente, o J1 passou 12/12 isolado
  e a suíte WebKit completa passou 85/85, o que indica falha sob carga e não defeito funcional.
  Prioridade: tratar a causa no #286 antes que os checks vermelhos virem rotina.

## Ciclo de 24/11/2026 — Scanner 2.0 e Inkwell Mobile (prioridades do Conselho)

O Inkwell Web continua sendo o produto principal até os apps serem validados. As frentes andam em branches e
PRs separados; nenhuma altera banco, políticas de segurança ou o site publicado sem autorização.

**Publicado no site em 24/11/2026** (autorização do Conselho após a 2ª rodada no Android real): Escanear página 3×3
em **beta** (#324), scanner contínuo (#328) e o Início que diz por que não carregou e se recupera sozinho (#331).
Em 25/11, a correção do rótulo "mesma arte" no editor de posição (#332). Smoke tests no site publicado nos dois dias.
O app (#325) e a versão de testes integrada (#329) continuam fora da `main` neste ciclo.

### Estágios (vale para as três frentes)

| Estágio | Significa | Quem usa | Exige |
|---|---|---|---|
| **Protótipo** | Funciona em testes automatizados e em dados sintéticos ou emulação; arquitetura ainda pode mudar | Equipe | PR draft, testes Chromium/WebKit, evidências |
| **Beta** | Medido em aparelhos e dados reais, com os critérios cumpridos; publicado para um grupo fechado | Testadores convidados | Medição real, revisão do Conselho, autorização de publicação |
| **Beta público** | No site para todos, com o selo "beta" na tela; a precisão ainda não está comprovada com o conjunto completo de fotos reais | Todos | Autorização expressa do Conselho |
| **Publicação** | Disponível a todos (site ou lojas) | Todos | Beta aprovado, autorização expressa; para as lojas, PI resolvida e builds assinados |

Situação em 24/11 (fim do dia): **Escanear página em beta público; scanner contínuo publicado; Mobile em protótipo.**

### Frente A — Scanner 2.0: página de fichário inteira (prioridade principal)

| Etapa | Entrega | Situação | Critério de conclusão |
|---|---|---|---|
| A1 — Auditoria e arquitetura (#319) | `docs/scanner-2.0.md` | **Aprovada** pelo Conselho (24/11) | — |
| A2 — "Escanear página" 3×3 (#320) | #324 (na `main`) | **Publicado em beta público (24/11)** | Fluxo completo, nada gravado antes da confirmação, Chromium e WebKit. Motor em 1 a 3 Web Workers, aquecidos ao escolher o modo. Bolsos vazios nunca excluídos em silêncio. Índice com 100% das cartas com imagem. Correção tocando na foto, pendências em sequência, rolagem no Android, OCR das reimpressões fora do caminho crítico, tempos por etapa. 2 rodadas no Android real; a 2ª aprovada pelo Conselho. |
| A3 — Medição com fotos reais (#321) | `docs/scanner-2.0-avaliacao.md` + `tools/pagescan-annotate.html` | **Aberta: aguarda as fotos** | ≥ 30 páginas reais, de 3 aparelhos. Métricas separadas (automática, 1ª sugestão, alternativas, falsos positivos, carta tomada por vazio). Tempo em celulares reais. **Meta: 95% de identificação; falso positivo 0.** |

Os resultados com imagens sintéticas (`docs/scanner-2.0.md`) servem para comparar versões do motor; **não** são
desempenho do produto e não aparecem no site. A tela distingue reconhecimento automático (✓), sugestão a confirmar e
correção manual; nada disso vira número público até A3.

Para sair do beta: A3 cumprida (meta de 95% de identificação, falso positivo 0) e tempos medidos em celulares reais.
Até lá o modo segue com o selo **beta** no site.

Abertos depois da publicação (sem funcionalidade nova):
- #333: intermitência do teste de página duplicada no WebKit do CI (instabilidade do teste ou defeito real).
- #334: toque perdido quando a leitura dos números (OCR) atualiza a tela de conferência.

### Frente A′ — Scanner contínuo: melhoria de experiência (#327, #328 — publicado em 24/11)

Pedido do Conselho a partir do modo Single do Evolens. É **independente** do Escanear página. Traz faixa de
miniaturas, contador e valor acumulado com avisos de preço, sem toques entre cartas, e mantém a confirmação final e a
proteção contra duplicação. Medido com câmera falsa: 20/20 cartas com OCR simulado, 0 toques, 1,4 s por carta; 15/20
sem OCR. Reimpressões que o OCR não decide ficam pendentes na revisão (a pessoa escolhe; "Adicionar" bloqueado até
lá), e o foil se marca por linha na revisão. Usado no Android real nas duas rodadas. Falta: a sessão de 20 cartas
medida em celular real.

### Frente B — Inkwell Mobile: apps para App Store e Google Play (em paralelo)

| Etapa | Entrega | Situação | Critério de conclusão |
|---|---|---|---|
| B1 — Auditoria técnica (#322) | `mobile/README.md`, `docs/mobile-dominios.md`, `docs/mobile-pi-lojas.md` | Protótipo técnico **aprovado** (24/11), não como arquitetura de publicação | — |
| B2 — Primeiro app (#323) | PR draft #325; versão de testes #329 | Protótipo. APK de testes instalado no Android real (2 rodadas; a 2ª aprovada). App no simulador iOS. | Dev (site remoto) **só para desenvolvimento**. Release embarca o essencial (sem o catálogo de imagens). Falta iPhone real via TestFlight. Fica fora da `main`. |
| B3 — Domínios, links e passkeys | `docs/mobile-dominios.md`, `docs/mobile-well-known/` | Arquivos preparados, **não publicados** | Publicar `assetlinks.json` e AASA (autorização), Associated Domains com a conta Apple, tratamento de `appUrlOpen`. Até lá, o app usa login por código. |
| B4 — PI para as lojas | `docs/mobile-pi-lojas.md` | **Risco alto**; decisão do titular | Autorização documentada de Ravensburger/Disney (ou decisão de não enviar às lojas) antes de qualquer envio. |

Para chegar a beta: APK de release instalado em Android real e TestFlight interno, com login, Coleção, Decks e
scanner conferidos no aparelho. Para publicação: B4 resolvida, builds assinados, fichas de privacidade das lojas.

## Situação em 26/11/2026 — Scanner A3: PRs integrados, validação real pendente

**Origem da atualização:** relatório entregue pelo Claude ao titular, confrontado com o
estado dos PRs no GitHub. A integração na main foi verificada; a afirmação de
que cada deploy está servido no site real vem do relatório do Claude, não de
uma nova medição independente nesta revisão. **Não declarar ganho de precisão.**

### Encerramento das partes do #344

| PR | Conteúdo | Situação verificada |
|---|---|---|
| #339 | Protocolo e relatório de avaliação A3 | Integrado na main (7fb96c6) |
| #341 | Gestos e OCR do Escanear página | Integrado na main (e47eb89) |
| #349 | Busca completa no editor do bolso | Integrado na main (cd4ef46) |
| #350 | Número de colecionador e filtro experimental de reflexo | Integrado na main (cc9ad19) |
| #351 | Captura fotográfica opt-in e medição A3 | Integrado na main (8599c76) |
| #352 | Comparação vídeo × foto e roteiro de aparelho | Integrado na main (e52400d) |
| #358 | Relatório A3 "não avaliável" sem o conjunto completo e real (a parte restante do #344) | Integrado na main (5082e55, 30/11) |
| #356 | Teste de gestos: toque só depois que a rolagem do deslize para (#342) | Integrado na main (aec3c20, 30/11) |

**Atualização 30/11:** os diffs foram comparados (#344, comentários de 27 e 29/11):
não restou alteração exclusiva, e o #344 foi **fechado como substituído** pelos
#349–#352 e #358. A separação dos PRs
evitou misturar revisão, publicação e medição, e preservou o modo-padrão.

**Deploy e CI:** o relatório do Claude registra checks obrigatórios e
deploys aprovados e revisão do site após cada merge. A política de deploy
recebeu correções adicionais por #348 (build e deploy em jobs separados) e
#340 (deploy manual limitado a SHA da main validado, rollback com autorização
independente). A observação anterior de aparente deploy antes dos checks
foi **reconciliada por IDs de execução e SHA** (27/11): o rótulo de um run de
deploy mostra o topo da main quando ele começou, e o commit publicado é o do
log do build ("HEAD is now at"); todos os deploys conferidos publicaram commits
aprovados. Desde o #355 (30/11), `tools/verify-published-deploy.sh` faz essa
conferência a partir dos logs do run, inclusive as permissões por job.

### Padrões de comportamento e evidência disponível

- Sem parâmetros, o scanner usa quadro de vídeo; reflexo, captura fotográfica
  e medição são experimentos **desligados**. As flags funcionam por aba.
- `?medicao=a3` instrumenta vídeo e foto; `?captura=foto` seleciona a
  foto quando o caminho estiver disponível e o alinhamento for válido.
- Smoke no Chromium relatado pelo Claude: página sintética de nove posições,
  seis reconhecimentos automáticos, uma sugestão, uma escolha de impressão e
  um bolso vazio; zero falsos positivos na amostra artificial, cerca de 1,2 s.
  **Essa bateria não mede acurácia real e não satisfaz o gate A3.**
- Busca relatada: “minnie mouse” com 38 resultados, incluindo impressões que
  eram cortadas pelo limite anterior; número de colecionador trata conflito
  como sugestão em vez de sobrescrever uma identidade visual incerta.
- O navegador sem login/câmera não cobriu a jornada completa de captura e
  confirmação. Não inferir compatibilidade de todas as versões de iOS.

### Próximo gate — A3 no iPhone real, sem modificar a coleção

1. Testar captura normal, `?medicao=a3` e
   `?medicao=a3&captura=foto` em abas novas, com conta e câmera;
   registrar modelo/versão do iOS, luz, reflexo, foil, inclinação, falhas
   de gesto/OCR, tempo e fallback, sem depender só de fotos sintéticas.
2. Registrar manualmente a carta correta para cada uma das nove posições,
   inclusive os bolsos vazios e as reimpressões, e comparar os resultados
   do vídeo e da fotografia na mesma página.
3. Atingir os critérios A3 já definidos em #321: pelo menos 30 páginas reais
   de três aparelhos, taxa de identificação de 95% e nenhum falso positivo,
   separando automático, primeira sugestão, correção manual e erro.
4. **Não tocar em “Adicionar” durante a medição**; anotar e conferir o total
   da coleção antes e depois. Armazenar JSONs/fotos de medição fora do GitHub
   público, sem dados pessoais, coleção ou fotos no repositório.
5. Produzir relatório por aparelho e condição; manter a opção fotográfica
   desligada por padrão até evidência real suficiente e autorização.

**Relação com outras frentes:** esta atualização é exclusivamente do
Scanner 2.0. Não altera o escopo nem desbloqueia o ciclo **Inteligência
competitiva Core** do PR #353, que depende de dados de torneios verificáveis.
Nenhuma alteração de runtime, banco, coleções ou produção neste PR.

## Ciclo de 26/11/2026 — Inteligência competitiva Core (plano, sem implementação)

**Origem:** solicitação do titular em 26/11 e parecer **simulado** das seis
perspectivas do Conselho de Coaches Lorcana (competidor, educador, designers de
Lorcana e Magic, alto rendimento e estatística). Não constitui reunião real do
Conselho nem aprovação de publicação. **Situação:** escopo e critérios
documentados; cada implementação futura depende de PR separado, testes e
revisão. Nenhuma mudança em produção é autorizada por este plano.

**Objetivo:** transformar dados confiáveis do meta e do deck do jogador em
orientações competitivas *explicáveis*, e testar hipóteses de alteração sem
confundir popularidade, heurística, replay observado, vitória simulada e
desempenho de torneio.

**Formato deste ciclo:** Disney Lorcana **Core Constructed**, aplicando
legalidade/rotação/banimentos vigentes **na data do evento e no formato
selecionado**. Primeira referência de estudo: meta do Set 14, sem congelar o
formato no Set 14 para atualizações futuras. **Fora do escopo:** Coconut,
Infinity, multiplayer, novos modos de jogo e novo construtor independente.
Nenhuma modalidade fora de Core deve receber selos de meta competitivo por
inferência.

### Reaproveitamento obrigatório

- **M1.8 Meta Scout:** utilizar e validar o contrato opcional do artefato
  site/data/meta-decks.json e seu manifesto; o estado histórico
  SCOPED / blocked on data continua valendo até haver dados de torneio
  verificáveis. Não inventar tier ou win rate com listas populares.
- **M2.4 Meta-to-Collection Advisor + Decks:** manter posse, faltantes,
  reimpressões, custos, wishlist e legalidade já existentes. Nunca criar ou
  alterar decks automaticamente nem tratar substituto possuído como
  equivalente competitivo sem evidência.
- **M1.9 Player Academy e M2.5 Practice Loop:** aproveitar saúde do deck,
  laboratório de mulligan, revisão guiada, caderno de confrontos e métricas
  existentes; adicionar o contexto competitivo sem duplicar esses motores.
- **Match Center / Coach Estratégico V4 (#309, ainda draft):** consumir
  replays e decisões com perspectiva correta, distinguir linhas executadas,
  alternativas **legais verificadas** e hipóteses humanas. Não usar conteúdo
  da mão adversária oculta como se estivesse disponível ao jogador.

### Etapas e ordem de implantação

| Prioridade | Entrega | Incremento sobre o que já existe | Aceite verificável |
|---|---|---|---|
| **P0** | **Meta Scout competitivo** | Pipeline autorizado de resultados e decklists de torneios Core: arquétipo, lista canônica, evento, região, data, formato, colocação, registro, fonte, tamanho de amostra e origem. Classificar separadamente lista comprovada, lista popular e dado insuficiente. | Dataset datado/reproduzível com validação de schema, IDs, duplicatas, formato, rotação e manifesto (sha256 e bytes); tela exibe proveniência, amostra, data e ausências; nenhum scraping no navegador. |
| **P1** | **Deck Fit competitivo e funções** | No analisador de Decks, mapear cartas por funções comprováveis: desenvolvimento, lore, compra/seleção, interação/remoção, proteção, recuperação, finalização. Mostrar curva, tintabilidade, redundância, respostas e lacunas, sem nota mágica. | Cada diagnóstico cita cartas/contagens e regra aplicada; adequação é heurística, não chance de vitória; casos sem dados exibem não avaliado; testes com reimpressões e cartas sem preço. |
| **P1** | **Deck vs. referência do meta** | Comparação reversível do deck salvo com listas por arquétipo e data: inclusão/frequência nas amostras, cartas em comum, diferenças, curva, custos e faltantes. | Não modificar o deck sem ação explícita; mostrar origem e denominador da inclusão; separar frequência da eficácia; respeitar coleção e legalidade. |
| **P2** | **Matchup Advisor + mulligan por confronto** | Para cada arquétipo com evidência suficiente, plano de jogo, ameaças, respostas, primeiros turnos e mãos iniciais; distinguir on the play/on the draw e Bo3 quando registrados. | Expor fundamento e grau de confiança; não classificar adversário apenas por cores; quando lista/mão não for conhecida, restringir recomendação à informação pública; comparar mãos sob o mesmo deck/seed. |
| **P2** | **Coach e treino direcionado** | Integrar ao Match Center e Coach V4: decisões de tinta, quest, challenge, canto e remoção; preservar comeback, disruption, outs e recuperação como dimensões separadas. | Feedback "fiz X; alternativa Y" somente com legalidade/estado verificáveis; inconclusivo se faltarem logs; manter feedback humano provisório e não treinar diretamente com rótulos humanos. |
| **P3** | **Otimizador competitivo experimental** | Estudar alterações de 1–4 slots e linhas de jogo no motor, com baseline pareado e mesma seed, política adversária, formato e ponto de partida. | Mostrar resultados por matchup, custo computacional, amostra, variabilidade, cobertura e limites do simulador; não recomendar alteração por um replay ou por score heurístico isolado. |

### Contratos de dados, evidência e métricas

1. **Hierarquia de evidência:** (a) resultado e decklist de torneio
   identificáveis; (b) partidas/replays reais com cobertura conhecida;
   (c) contrafactual executado pelo motor; (d) hipótese heurística/opinião
   de coach. Toda tela informa categoria e data.
2. **Meta:** participação por arquétipo exige numerador e denominador de
   listas/eventos elegíveis; win rate exige jogos ou matches com resultados
   atribuíveis e denominador explícito. Não inferir vantagem de matchup de
   poucas partidas, listas populares, apenas cores ou ensaios sintéticos.
   Informar recorte temporal, amostra e viés de cobertura.
3. **Identidades e regras:** unificar artes/reimpressões por identidade
   canônica da carta; preservar impressão, set, foil e preço para coleção.
   Legalidade Core versionada por data, validando formato e banimentos.
4. **Coach:** distinguir mão não vista, ação legal, ação observada,
   ação desfeita, hipótese não simulada e resultado simulado. Comprar um out
   não equivale a resposta jogável nem a vitória.
5. **Fontes:** usar dados com acesso permitido e rastreabilidade; conferir
   licença/termos antes de coleta e redistribuição. Dataset externo opcional,
   versionado e não bloqueante. Sem leitura ou escrita de produção no piloto.
6. **Qualidade:** isolamento por perfil, nenhuma alteração silenciosa da
   coleção/decks/partidas, nenhuma revelação prematura da mão adversária,
   interface PT/EN e verificação desktop/WebKit. Respeitar checks da main.

### Marcos de validação e limites de execução

- **Gate P0:** um lote rastreável de torneios Core validado por pipeline,
  schema e legalidade antes da UI competitiva. Se faltar evidência, manter
  listas populares com aviso explícito, sem títulos de melhores decks.
- **Gate P1:** diagnóstico determinístico com revisão de casos reais de
  tintabilidade, cartas redundantes, reimpressões e substituições legais
  ou ilegais; os scores não prometem win rate.
- **Gate P2:** planos e mulligans revisados em casos reais e alternativas
  enumeradas pelo motor; hipóteses separadas de decisões verificadas.
- **Gate P3:** piloto pequeno e pareado, seeds fixas e baseline imutável;
  ampliar após validar o motor e observar sinais em posições independentes.
  **Não reiniciar 100.000 Bo3 nem iniciar treinamentos pesados.**
- **Governança:** PRs pequenos e separados (pipeline, Decks, Advisor, Coach,
  otimizador). Submeter resultados a parecer **simulado** do Conselho antes
  de propor merge; nenhuma publicação, deploy, alteração de banco ou merge
  sem autorização explícita do titular.

**Próximo passo (atualizado em 30/11):** o contrato e os testes do pipeline
Core já estão na main (#365, cc7a614: `tools/meta-scout/contract.mjs`,
`docs/meta-scout-contrato.md`), sem coleta e sem dados publicados. A próxima
porta é a decisão do titular sobre as fontes permitidas e os limites
provisórios; só depois disso auditar M1.8/M2.4 contra o contrato, iniciar a
coleta e avançar frontend e Coach.
