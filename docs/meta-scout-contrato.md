# Meta Scout competitivo (P0) — contrato técnico de evidência

Situação: **contrato, validador, pipeline, Most Played e adaptador Lorcanahunter inativo; sem coleta e sem interface.** Nada aqui muda o site, `site/data/**` ou o banco. Faz
parte do ciclo "Inteligência competitiva Core" (#353). Escopo exclusivo: **Core Constructed**; Coconut e Infinity ficam
fora.

## Por que o contrato vem antes

O app já prevê um artefato opcional `site/data/meta-decks.json` (M1.8). O que existe hoje é uma **semente comunitária**:
3 listas populares do Dreamborn (`dataset_status: current_community_seed`, `source_type: community_popular`), sem
nenhum resultado de torneio. O roadmap marca o M1.8 como "bloqueado por dados". Antes de coletar qualquer coisa ou
desenhar telas, este contrato define o que conta como evidência competitiva, como ela é validada e o que a tela pode
afirmar a partir dela.

## O conjunto de dados (schema 2)

```jsonc
{
  "schema_version": 2,
  "generated_at": "2026-11-28T12:00:00Z",
  "format": "core",                                  // só Core
  "sources": [{
    "id": "org", "name": "…", "url": "https://…",
    "kind": "tournament_results | decklists | community",
    "terms_url": "https://…", "terms_checked_at": "AAAA-MM-DD",   // termos conferidos por uma pessoa
    "redistribution": "allowed | link_only | unknown",            // unknown: nada desta fonte vai para o site
    "authorization": {                                            // permissão efetiva; termos lidos não bastam
      "status": "granted | pending_approval | not_authorized | not_requested",
      "basis": "api_agreement | written_permission | organizer_license | open_license",
      "granted_at": "AAAA-MM-DD", "evidence": "onde está a autorização (sem segredos)",
      "permits": { "store": true, "cache": true, "derived_stats": true, "lists": "allowed | link_only | none" }
    }
  }],
  "events": [{
    "event_id": "…", "name": "…", "date": "AAAA-MM-DD", "format": "core",
    "kind": "local | store_championship | set_championship | regional | national | continental | worlds | online_organized",
    "region": "BR-SP", "players": 32,                // null se a fonte não informa
    "source_id": "org", "source_url": "https://…"    // a página do resultado
  }],
  "decklists": [{
    "list_id": "…", "event_id": "…",
    "placement": 1, "record": { "w": 5, "l": 1, "d": 0 },   // pelo menos um dos dois
    "player": null,                                  // só o nome público como publicado, ou null
    "archetype": { "id": "amber-steel", "method": "manual | rules" },
    "cards": [{ "card_id": "LOR13-1", "count": 4 }],
    "source_id": "org", "source_url": "https://…"    // a lista publicada
  }],
  "legality_versions": []                            // versões anteriores de legalidade, para eventos antigos
}
```

**Não entram à mão:** `tier`, `win_rate`, `share` e `meta_share`. Se aparecem, o conjunto é recusado, porque esses
números são **calculados** pelo validador.

## Validação (`node tools/meta-scout/contract-cli.mjs DATASET.json`)

| Regra | Referência |
|---|---|
| Só Core; `schema_version` 2 | — |
| Fonte identificada, com termos conferidos **e autorização efetiva** (`granted`, data, evidência, permissão de armazenar); evento não pode vir de fonte `community` | sem `permits.derived_stats`: calcular localmente, não publicar |
| Evento com data ≤ `generated_at`, tipo e página do resultado | — |
| Lista com colocação ou campanha (senão não é evidência de torneio); colocação ≤ número de jogadores | — |
| Cartas no catálogo | `site/data/cards.json` |
| ≥ 60 cartas; até 4 cópias por **carta canônica** (impressões alternativas, Enchanted e promos contam juntas); no máximo 2 tintas | `site/data/legality.json` |
| **Legal na data do evento:** alguma impressão da carta num set legal; banidas recusadas. Data sem versão de legalidade que a cubra é **"não verificável"** (recusada) | `legality.json` + `legality_versions` |
| Duplicatas: ids repetidos (erro); lista idêntica no mesmo evento ou colocação repetida (aviso) | — |

O comando também gera a entrada do manifesto (`sha256` e `bytes`) que o site exige para qualquer artefato.

## O que a tela poderá afirmar

| Afirmação | Condição |
|---|---|
| Participação do arquétipo | sempre com **numerador e denominador** (listas do arquétipo / listas de torneio no conjunto) e a janela de datas |
| Top 8 | contagem de listas com colocação ≤ 8 |
| **Tier** | só com ≥ **12 listas** de ≥ **3 eventos**; abaixo disso, `tier_eligible: false` e o motivo ("amostra insuficiente: 4/12 listas, 1/3 eventos") |
| **Taxa de vitória** | só com ≥ **100 partidas** com resultado, de ≥ **3 eventos**; abaixo disso, `null` e o motivo |
| Publicação | só de fontes com redistribuição `allowed` ou `link_only` (nesta, só o link) |

As listas populares (Dreamborn) continuam sendo **sinal de popularidade**, sempre rotuladas como tal e nunca misturadas
à contagem de torneios. A semente atual (schema 1) é recusada por este contrato, como esperado.

## Fontes e autorização (status real em 30/11/2026)

Ler os termos (`terms_checked_at`) **não é permissão**. Uma fonte só entra num conjunto com
`authorization.status = "granted"` e com:

- `basis` (`api_agreement`, `written_permission`, `organizer_license` ou `open_license`) e `granted_at`;
- `evidence` **verificável**: `{ type, ref, date }`. Numa base pública (API, licença aberta), `ref` é o endereço
  dos termos ou da aprovação, e `terms_url`/`terms_checked_at` continuam obrigatórios. Numa **permissão escrita ou
  licença de organizador sem página pública**, os termos podem faltar, mas `evidence.sha256` (o hash do documento
  guardado fora do repositório) é obrigatório;
- `permits.store = true` e `permits.derived_stats` explícito (`true` ou `false`). Com `false`, os números são
  calculados só localmente e marcados como não publicáveis.

Registro: `tools/meta-scout/sources.json`.

| Fonte | Papel | Autorização | O que pode |
|---|---|---|---|
| **Lorcanahunter** | fonte principal pretendida de torneios e listas | `pending_approval`: cadastro de desenvolvedor pedido em 30/11/2026; escopos pretendidos `tournaments:read` e `decks:read` | nada ainda: sem credenciais e sem confirmação de armazenamento, cache ou divulgação de estatísticas derivadas; nenhuma integração real executa antes disso |
| **InkDecks** | complementar, só referência e links às páginas originais | `not_authorized`: termos consultados em 30/11/2026 (https://inkdecks.com/pages/terms); extração automatizada exige autorização escrita, e a reutilização e a republicação são restritas | só links; não importar dados, nem à mão nem por automação, sem uma autorização aplicável |

Decisões mantidas (provisórias): tier com 12 listas de 3 eventos; taxa de vitória com 100 partidas de 3 eventos;
nome de jogador nunca guardado (`player: null`). Esses mínimos **não garantem confiabilidade estatística**: além
deles, um arquétipo com mais de 50% das listas vindas de um só evento não recebe tier (`MAX_EVENT_SHARE`), e o
relatório mostra a concentração. Representatividade, período e vieses de seleção (só listas publicadas, só eventos
que a fonte cobre) continuam a ser lidos junto com os números; sem evidência suficiente, nada de tier ou win rate.

## Pipeline (`tools/meta-scout/ingest.mjs`)

Genérico, sem fonte embutida: lê um **lote** vindo de uma API autorizada (o adaptador abaixo), de um organizador que
forneça dados com permissão ou de outro provedor futuro, e gera o conjunto schema 2 já validado por este contrato.
Sem rede, sem raspagem; recusa gravar em `site/`; saída em `build/meta-scout/` (fora do Git).

```jsonc
// LOTE.json
{
  "events": [{ "event_id": "…", "name": "…", "date": "AAAA-MM-DD", "kind": "store_championship", "region": "BR-SP",
               "players": 32, "source_id": "<fonte autorizada>", "source_url": "https://…", "source_ref": "id no provedor" }],
  "decklists": [{ "list_id": "…", "event_id": "…", "placement": "Top8", "record": "4-1-0",
                  "cards": [{ "card_id": "LOR13-1", "count": 4 }, { "name": "Woody - Helping a Friend", "count": 4 }],
                  // ou "list_text": "4 Woody - Helping a Friend\n…"
                  "archetype": null, "source_id": "<fonte autorizada>", "source_url": "https://…", "source_ref": "…" }]
}
```

- Fonte não registrada ou sem autorização efetiva: o lote dela é recusado inteiro, com o motivo.
- Nome da carta → `card_id` pela impressão legal na data do evento (impressões alternativas contam como a mesma carta).
- Cartas de duas tintas gravadas com hífen (`Amber-Ruby`) contam como as duas tintas.
- Eventos e listas repetidos no lote: mantido o primeiro, com aviso. Proveniência: `source_url` e `source_ref`.
- Tudo que não é reconhecido vira problema listado; nada é adivinhado. Nenhum nome de jogador é guardado.

## Adaptador Lorcanahunter (`tools/meta-scout/lorcanahunter.mjs`): pronto, inativo

**Confirmado pelo titular na documentação oficial (30/11/2026)**, https://lorcanahunter.com/developers:

| Item | Valor |
|---|---|
| Fluxo OAuth2 | `client_credentials`, `POST /api/oauth/token` com autenticação Basic (client ID e secret) |
| Access token | 86.400 s (24 h) |
| Refresh token | 7.776.000 s (90 dias); **rotativo**; reutilizar um antigo revoga os tokens da aplicação |
| Torneios | `GET /api/v1/tournaments`: `page`, `limit` (máx. 100), `search`, `eventType`, `country`, `format`, `dateFrom`, `dateTo` |
| Listas | `GET /api/v1/tournaments/{id}/decklists` |
| Arquétipos | `GET /api/v1/archetypes`, períodos de 15, 30, 60 e 90 dias |
| Limites | 60 requisições/min, 10.000/dia, 20/min no endpoint OAuth |

**Ainda não confirmado:** o arquivo OpenAPI (https://lorcanahunter.com/openapi/developer-v1.yaml) não pôde ser
baixado deste ambiente em 30/11. O proxy recusa o host (HTTP 403 no túnel, também com
`Accept: application/octet-stream`), e a leitura pela web e pelo navegador falhou. Por isso continuam a confirmar os
nomes de campo de torneios, standings, decklists e cartas, os identificadores, a metadata de paginação, os valores de
status de torneio e o valor do filtro de Core. Até lá, `MAPPING_CONFIRMED = false`, `FORMAT_CORE` e `FINISHED`
ficam isolados na camada de mapeamento, e nenhum schema foi inventado.

- **Portão antes de qualquer requisição:** `assertAuthorized()` exige a autorização efetiva e os dois escopos;
  com o registro atual (`pending_approval`) nenhuma requisição é feita, nem de token.
- **Token:**
  - **Renovação antecipada:** quando resta 10% da vida do access token (2 h 24 min de 24 h; nunca menos de 5 min),
    sem esperar o `401`.
  - **Renovação única por vez:** single-flight dentro do processo e trava por arquivo entre processos; sob a
    trava, o refresh token guardado é relido.
  - **Persistência segura:** arquivo fora do repositório, permissão 0600, escrita atômica (temporário, `fsync`,
    `rename`) e versão com compare-and-swap. Guarda o refresh token e a data de expiração (90 dias); o access
    token fica só na memória.
  - **Bloqueio de reutilização (write-ahead):** antes de enviar um refresh token, ele é marcado `in_flight`; só
    a resposta com o token rotacionado, salvo **antes** de o access token novo ser usado, limpa a marca. Um token
    marcado, expirado ou ausente **nunca é enviado**.
  - **Falha:** se a renovação por refresh ficar incerta ou for recusada (rede, 4xx, 429, 5xx, resposta sem
    rotação), o token antigo é descartado e o adaptador usa `client_credentials`, que não reutiliza nada. Se o
    token rotacionado ou a marca não puderem ser salvos, o processo para e não renova mais; a marca impede o
    reenvio na execução seguinte.
  - **Expiração do refresh token:** passados os 90 dias, ele não é enviado; um token novo vem por
    `client_credentials`.
  - **Limite do endpoint OAuth:** pedidos de token espaçados para 20 por minuto; `429` espera `Retry-After`.
  - Segredos só no ambiente de um job protegido; `redact()` em todo log e erro.
- **Limites da API:** 1 requisição por segundo (60/min); cota diária própria de 9.000 (reserva sobre os 10.000),
  guardada no estado (`budget`), que interrompe a execução com o estado salvo e recomeça no dia seguinte; `429`
  espera `Retry-After`; `5xx` e falhas de rede com espera crescente; `401` renova o token uma vez; `403` interrompe.
- **Sincronização (`sync`):**
  - só parâmetros oficiais (`format`, `dateFrom`, `dateTo`, `eventType`, `country`, `page`, `limit`);
  - cada execução relê uma janela desde a anterior menos 14 dias, porque listas chegam atrasadas;
  - torneio em andamento (status não final) ou com data final igual ou posterior a hoje **espera**, sem gastar
    tentativas, e nunca é emitido;
  - um torneio só entra no lote quando todas as listas estão completas e verificadas (cartas válidas, 60 ou mais,
    colocação ou campanha) e o número anunciado de listas foi atingido; caso contrário, vai para a **fila de
    pendências**, reprocessada primeiro na execução seguinte, e depois de 5 tentativas para `unresolved`;
  - **commit em duas etapas:** os torneios do lote ficam em `staged`; só `commitSync()`, chamado depois que o lote
    foi salvo, os torna `done`. Se a execução cair entre os dois, eles são importados de novo na próxima, nunca
    perdidos e nunca marcados como concluídos sem o lote;
  - o estado (`done`, `staged`, `pending`, `unresolved`, `page`, `last_run`, `budget`) é JSON sem segredos;
  - erro fatal devolve o estado como está; dados de jogador nunca entram no lote; o arquétipo do provedor fica em
    `provider_archetype`.

## Most Played Cards (`tools/meta-scout/most-played.mjs`)

Mede **inclusão de cartas em listas de torneio**, não cartas efetivamente jogadas em partidas, e não é desempenho
da carta nem causa de resultado (presença no Top 8 é correlação com os decks que se classificaram).

Para janelas de 15, 30, 60 e 90 dias até a data de referência, a partir de um conjunto que passou no contrato:

1. ranking das cartas mais presentes (impressões alternativas somadas);
2. percentual de listas que usam cada carta (numerador/denominador);
3. média de cópias entre as listas que usam a carta;
4. frequência por arquétipo e por combinação de tintas;
5. inclusão em listas do Top 8;
6. evolução de popularidade entre as janelas;
7. cartas em crescimento ou queda: últimos 30 dias contra os 30 anteriores. Toda carta recebe a **variação
   descritiva** (pontos percentuais, numeradores e denominadores). Uma direção ("subindo" ou "caindo") só aparece
   quando:
   - os dois períodos têm 20 listas de 3 eventos, e a carta aparece em pelo menos 5 listas;
   - a variância é estimada **por torneio** (listas do mesmo evento não são independentes; um salto dentro de um
     único torneio não vira tendência);
   - a mudança sobrevive à correção de comparações múltiplas **Benjamini-Hochberg** (FDR 5%) sobre todas as cartas
     testadas.

   Fora disso, só a variação descritiva, sem afirmar significância.

Cada janela traz período, eventos, listas analisadas, listas de Top 8, fontes, data da última atualização e a
concentração por evento. Com menos de 12 listas de 3 eventos, ou mais de 50% das listas de um só evento, a janela
não tem ranking, só o motivo. Limites provisórios em `MP_MIN`.

## Testes

`node --test tools/meta-scout/*.test.mjs`: contrato, pipeline, Most Played e adaptador (56 testes; `python3 tools/meta-scout/mutation-check.py` confere 35 mutações), com lotes, respostas de
API e servidor de token **simulados** (example.org) e o catálogo e a legalidade reais. Nenhum dado de torneio foi coletado.

## Próximas etapas (cada uma em PR separado e em rascunho)

- **P0, primeiro lote:** seguir `docs/meta-scout-ativacao.md` (pré-condições, piloto revisado e reversível). Depois da aprovação do Lorcanahunter e da verificação das permissões, confirmar o
  mapeamento e sincronizar um lote pequeno num job protegido; a entrada no manifesto e a publicação só com autorização.
- **P0, interface:** a aba "Meta" mostra procedência, amostra, data e ausências; "tier" e taxa de vitória só quando
  `tier_eligible` ou `win_rate` existirem.
- **P1, Deck Fit:** comparar o deck salvo com as listas do arquétipo (frequência de inclusão com denominador, cartas em
  comum, faltantes pela coleção), sem alterar o deck.
- **P2:** Matchup Advisor e Coach, conforme o #353.

## Testes

`tools/meta-scout/contract.test.mjs` (11 testes, catálogo e legalidade reais) cobre:
- conjunto válido;
- tier e taxa de vitória acima e abaixo da amostra;
- números derivados informados à mão;
- formato, fontes e eventos;
- 60 cartas, cópias, tintas e catálogo;
- carta rotacionada e data não verificável;
- duplicatas;
- fonte não publicável;
- identidade canônica;
- a semente atual;
- a linha de comando.

Uma checagem de mutação (desligando as regras de cópias e de legalidade) faz os testes correspondentes falharem.

## Interface (página Meta e aba Meta dos decks)

**Artefato publicado.** `site/data/meta-scout/meta-scout.json` (`schema: inkwell-meta-scout/1`) é gerado por
`tools/meta-scout/publish.mjs` a partir de um conjunto que passou no contrato. O gerador reaproveita
`mostPlayed()`, com rankings, recortes por arquétipo e tintas e tendências, e `archetypeProfiles()`, com os perfis
do Deck Fit. Só `--publish` grava em `site/`, e só com todas as fontes autorizadas para estatísticas derivadas e sem
dados de teste (fontes example.org ficam marcadas `synthetic`). Publicar ainda exige autorização e deploy. **Hoje o
arquivo não existe.**

**Sem recálculo no navegador.**
- `contract.mjs`, `deck-fit.mjs` e `artifact.mjs` são JavaScript puro. O build (`tools/build_site_pages.py`) os copia
  para `site/meta-scout/`, e o `--check` falha se as cópias divergirem.
- A parte Node do contrato (CLI e hash do manifesto) ficou em `contract-cli.mjs`.
- A página Meta só seleciona e ordena os números do artefato (`rankingView`, `archetypeOptions`).
- A aba Meta de um deck ("Comparar com o meta") roda `deckFit()` sobre uma cópia do deck e da coleção da pessoa,
  usando os perfis publicados.

**Dados indisponíveis.** `artifactStatus()` recusa o artefato quando ele está ausente, tem outro esquema ou formato,
não é evidência de torneio, é sintético, vem de fonte não autorizada, não é publicável ou não traz as quatro janelas.
Nesses casos as duas telas mostram o aviso de dados indisponíveis, sem rankings, percentuais, tendências ou
sugestões. A aba Meta do deck oferece a análise local (Análise, Faltando).

**Dados sintéticos nunca viram estatística no site.**
- Só `syntheticAllowed(window)` libera dados sintéticos, e só com o sinal de teste em `localhost`/`127.0.0.1`.
- Nenhum parâmetro de endereço tem efeito.
- O `publish.mjs` não grava dados sintéticos em `site/`.
- `tools/meta-scout/ui-guards.test.mjs` confere no código da aba e da página que não há gravação, mudança do deck
  nem checagem própria do sinal.

**Três tipos de dado, nunca misturados** (`EVIDENCE`):

| Tipo | O que é |
|---|---|
| Torneios | inclusão em listas de fontes autorizadas |
| Comunidade | o que pessoas do Inkwell montam; popularidade, não torneio |
| Seu deck | análise local, feita no aparelho |

Cada tela diz qual tipo está mostrando.

**Most Played (`site/meta/`, item "Meta" da navegação).**
- Filtros: Core (fixo), período (15, 30, 60 ou 90 dias), tintas e arquétipo, guardados no endereço.
- Cada linha mostra o percentual e "x de y listas", a média de cópias e o Top 8.
- A página mostra período, eventos, listas (e as do recorte), fonte e data de atualização.
- Um recorte sem evidência suficiente mostra o motivo, não um ranking.
- **Duas medidas de tendência, nunca trocadas** (contrato: `trends` e `segment_trends` em `mostPlayed()`; seleção:
  `trendView()`):
  - **Presença no campo competitivo** (sem filtro): variação da inclusão entre todas as listas. Também muda quando
    arquétipos ganham ou perdem espaço.
  - **Uso dentro do arquétipo** ou **das listas de uma combinação de tintas** (com filtro): variação da inclusão
    entre as listas daquele recorte nos dois períodos. Um recorte nunca reaproveita a tendência do campo.
- Cada medida exige, nos dois lados, 20 listas de 3 eventos e no máximo 50% de um evento, além da variância por
  torneio e de Benjamini-Hochberg sobre as cartas testadas **naquele recorte**. Sem isso, só aparece a variação
  descritiva, com o motivo.
- A comparação é sempre entre os últimos 30 dias e os 30 anteriores, e a tela diz isso.
- **Nomes:** quando só as tintas são conhecidas, o arquétipo aparece como a combinação em português ("Âmbar e Aço",
  marcado "só tintas"), com o aviso de que não há classificação mais precisa. Um nome dado pela fonte é mantido.
  Nenhum nome de estratégia é inventado (`segmentLabel()`).

**Aba Meta de um deck (Deck Fit, "Comparar com o meta").**
- Mostra as cartas comuns no campo que faltam no deck, as diferenças de cópias, as cartas pouco usuais ("não
  necessariamente ruim") e o que falta na coleção, sempre com numerador, denominador e evidência.
- Não há botão que altere o deck.

**Testes.**
- `tools/meta-scout/artifact.test.mjs` (Node).
- `tools/meta-scout-ui.spec.mjs` (Chromium e iPhone/WebKit): estados indisponíveis, recusa de artefato sintético ou
  não autorizado, filtros, denominadores, recortes insuficientes, tendências, Campo com e sem evidência, nada salvo e
  acessibilidade (axe sem violações sérias ou críticas e **contraste AA** nas telas novas, nos temas dia e noite).
  Também cobre as duas medidas de tendência, com o caso de uma carta presente em 100% do arquétipo enquanto o arquétipo
  perde espaço (no campo ela cai; dentro do arquétipo, não), e parâmetros de endereço que não liberam dados sintéticos. Os dados sintéticos são servidos só dentro do teste, com
  `window.__inkwellAllowSynthetic`.
- Capturas em `docs/evidencias/meta-scout-ui/`.
