# Meta Scout — ativação do Lorcanahunter (checklist)

Situação em 02/12/2026: **nada é coletado.**
- `tools/meta-scout/sources.json`: Lorcanahunter está em `pending_approval`, sem credenciais.
- `MAPPING_CONFIRMED = false`.
- `node tools/meta-scout/pilot.mjs preflight` responde "piloto bloqueado" com a lista de pendências (código 3).
- As telas Meta mostram "dados indisponíveis".

O que já está confirmado (pelo titular, na documentação oficial): `client_credentials` em `POST /api/oauth/token`
com Basic; access token de 86.400 s; refresh token de 7.776.000 s, rotativo, e a reutilização revoga os tokens;
60 req/min, 10.000/dia e 20/min no OAuth; `GET /api/v1/tournaments` com `page`, `limit` (máx. 100), `search`,
`eventType`, `country`, `format`, `dateFrom` e `dateTo`; `/tournaments/{id}/decklists`; `/archetypes` (15, 30, 60
e 90 dias).

Ainda não confirmado (`TO_CONFIRM` em `lorcanahunter.mjs`): o valor do filtro de Core, os valores de `eventType`,
os campos de torneio, standings, decklist e carta, os identificadores das cartas, a metadata de paginação, o campo
`scope` do token, e o formato de erro e os cabeçalhos de limite. A OpenAPI
(`https://lorcanahunter.com/openapi/developer-v1.yaml`) não abre deste ambiente: o proxy recusa o domínio.

## Quando a aprovação chegar, nesta ordem

### 1. Registrar o que foi concedido (sem segredos)
- [ ] Guardar o e-mail ou a página de aprovação fora do repositório. Anotar a data e o endereço.
- [ ] Ler os termos da API e conferir, por escrito, três pontos:
  - armazenar os dados?
  - manter cache e por quanto tempo?
  - publicar estatísticas derivadas, e com que atribuição?

  Sem um "sim" explícito para armazenar **e** para publicar estatísticas derivadas, o piloto continua bloqueado.
- [ ] Atualizar `sources.json` → `lorcanahunter.authorization`:
  - `status: "granted"`, `basis: "api_agreement"`, `granted_at`;
  - `evidence: { type: "api_approval", ref: <endereço>, date }`;
  - `scopes: [...]`, só os concedidos de fato;
  - `permits: { store, cache, derived_stats, lists }`, exatamente como os termos dizem;
  - `terms_url` e `terms_checked_at`.

  Fazer isso num PR revisado.

### 2. Credenciais protegidas
- [ ] Criar no GitHub o environment `meta-scout` com revisão obrigatória (o titular aprova cada execução) e
  restrito à `main`.
- [ ] Cadastrar como **secrets do environment**: `LORCANAHUNTER_CLIENT_ID` e `LORCANAHUNTER_CLIENT_SECRET`.
  - Nunca em arquivo, commit, issue, log ou artefato.
  - O adaptador passa todo log e todo erro por `redact()`.
- [ ] `LORCANAHUNTER_TOKEN_DIR` fica fora do repositório. Num runner efêmero, o refresh token se perde a cada
  execução. Isso é seguro: o adaptador usa `client_credentials` e nunca reenvia um refresh token marcado. O custo é
  um pedido de token por execução, dentro do limite de 20/min.
- [ ] Na primeira execução, conferir que a resposta do token traz `scope` com `tournaments:read` e `decks:read`.
  Sem eles, o adaptador para antes de qualquer requisição.

### 3. Confirmar o mapeamento contra a OpenAPI oficial
- [ ] Baixar a OpenAPI com a conta aprovada, por um meio que funcione (navegador do titular) e anexar ao PR.
- [ ] Para cada item de `TO_CONFIRM`: ajustar `mapTournament`, `mapDecklist`, `FORMAT_CORE` e `FINISHED`, e criar
  fixtures **copiadas da documentação**, nunca inventadas.
- [ ] Rodar os testes de `lorcanahunter.test.mjs` com essas fixtures. Só então mudar `MAPPING_CONFIRMED` para
  `true`, num PR revisado.

### 4. Aprovar o piloto
- [ ] O titular registra `authorization.pilot` em `sources.json`: `approved_by`, `approved_at`,
  `date_from`/`date_to` (até 31 dias), `max_tournaments` (até 5), `max_lists` (até 400) e `max_requests` (até 300).
- [ ] `node tools/meta-scout/pilot.mjs preflight` precisa responder "pré-condições atendidas".

### 5. Rodar o piloto (job protegido, sem publicar)
- [ ] `runPilot()` grava só em `build/meta-scout/pilot/<execução>/`:
  - `batch.json` e `dataset.json`, sem nome de jogador;
  - `state.staged.json`, com os torneios em `staged`, não em `done`;
  - `report.json`, `REVIEW.md` e `MANIFEST.json`, com o SHA-256 de cada arquivo.
- [ ] Se vierem mais listas que o aprovado, a execução para e guarda só o relatório.
- [ ] Torneio incompleto fica pendente e fora do conjunto; o relatório diz por quê.

### 6. Revisar a origem, aceitar ou desfazer
- [ ] Comparar com a página da fonte a amostra fixa de listas (até 10) em `REVIEW.md`: cartas, quantidades e
  colocação.
- [ ] Ler os torneios pendentes e não resolvidos, os erros e os avisos do contrato.
- [ ] Para aceitar: criar `APPROVED` (nome e data) e rodar `pilot.mjs accept <dir> --state <arquivo>`.
  - O aceite recusa arquivos alterados depois da execução.
  - Antes de gravar o estado novo, guarda o anterior em `*.antes-do-piloto`.
- [ ] Para desfazer:
  - antes de aceitar: `pilot.mjs discard <dir>` (o estado nunca foi tocado);
  - depois de aceitar: `rollbackAccept(state)` devolve o estado anterior.

  Nada foi publicado, então não há o que despublicar.

### 7. Publicar (outra autorização)
- [ ] Só depois do piloto aceito, e com autorização explícita do titular:
  `node tools/meta-scout/publish.mjs <dataset> --publish`. Ele recusa dados sintéticos ou fontes sem
  `derived_stats`.
- [ ] PR com o artefato, os quatro checks, merge autorizado e deploy verificado com
  `node tools/follow-deploy.mjs --sha <sha>`.
- [ ] Conferir no site os denominadores, a fonte, o período e a atribuição exigida pelos termos.

## Acompanhamento de deploy (`tools/follow-deploy.mjs`)
Substitui o laço de shell que travou na execução 46924698270. O deploy é criado por `workflow_run` alguns minutos
depois dos checks, e uma espera de status sem prazo transformava qualquer erro da API numa espera infinita.

A ferramenta:
- localiza as execuções pelo SHA **e** pelo workflow;
- tem prazo em cada etapa;
- tenta de novo quando a API falha, com limite;
- não usa `git fetch`;
- roda `verify-published-deploy.sh` com timeout.

Códigos de saída: 0 publicado e verificado, 3 checks falharam, 4 execução ausente no prazo (diz qual execução existe),
5 deploy falhou, 6 verificação falhou ou outro commit publicado, 7 prazo com execução em andamento, 8 API falhando.
Testes em `tools/follow-deploy.test.mjs`, incluindo o caso de 46924698270.
