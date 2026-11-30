# Meta Scout competitivo (P0) — contrato técnico de evidência

Situação: **contrato e validador, sem coleta e sem interface.** Nada aqui muda o site, `site/data/**` ou o banco. Faz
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
    "redistribution": "allowed | link_only | unknown"             // unknown: nada desta fonte vai para o site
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

## Validação (`node tools/meta-scout/contract.mjs DATASET.json`)

| Regra | Referência |
|---|---|
| Só Core; `schema_version` 2 | — |
| Fonte identificada, com termos conferidos; evento não pode vir de fonte `community` | — |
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

## Decisões do titular (30/11/2026)

1. **Fonte:** InkDecks, **só link** (`redistribution: link_only`), registrada em `tools/meta-scout/sources.json`.
   Os termos de uso ainda **não foram conferidos**: o site não abriu a página de termos e o ambiente de trabalho não
   alcança o domínio. Por isso `terms_url` e `terms_checked_at` estão vazios e o contrato recusa todo lote desta
   fonte até uma pessoa conferir os termos e preencher os dois campos. Os resultados do InkDecks são informados por
   colaboradores do site; o evento costuma trazer o link do Ravensburger Play Hub, que deve ir em `source_url`
   quando existir.
2. **Amostras mínimas:** mantidas como propostas (`MIN`: tier com 12 listas de 3 eventos; taxa de vitória com 100
   partidas de 3 eventos).
3. **Nome de jogador:** não é guardado (`player: null`), mesmo que o lote traga um.

## Pipeline P0 (`tools/meta-scout/ingest.mjs`)

Ferramenta local, sem rede e sem raspagem: lê um **lote** preparado por uma pessoa a partir da fonte aprovada e gera
o conjunto schema 2, já validado por este contrato. Não escreve em `site/` (recusa a saída), não publica e não muda o
manifesto.

```jsonc
// LOTE.json
{
  "events": [{ "event_id": "…", "name": "…", "date": "AAAA-MM-DD", "kind": "store_championship", "region": "BR-SP",
               "players": 32, "source_id": "inkdecks", "source_url": "https://…" }],
  "decklists": [{ "list_id": "…", "event_id": "…", "placement": "Top8", "record": "4-1-0",
                  "list_text": "4 Woody - Helping a Friend\n…",            // como a lista aparece na página
                  "archetype": null,                                         // opcional: id manual; senão, pelas tintas
                  "source_id": "inkdecks", "source_url": "https://…" }]
}
```

```
node tools/meta-scout/ingest.mjs LOTE.json --out build/meta-scout/dataset.json
```

- Nome da carta → `card_id` pela impressão legal na data do evento (nomes comparados como no contrato).
- Colocação `1st`, `Top8` ou número; campanha `5-1-0`.
- Arquétipo por regra = as tintas do deck (`amber-steel`), salvo id manual no lote.
- Tudo que não é reconhecido vira **problema listado** (fonte não aprovada, carta fora do catálogo, linha estranha,
  campanha ou colocação ilegível, evento ausente); nada é adivinhado.
- A saída (`build/meta-scout/`) fica fora do Git.

Testes: `tools/meta-scout/ingest.test.mjs`, com lotes **sintéticos** (example.org) e o catálogo e a legalidade
reais. Nenhum dado de torneio foi coletado.

Correção no contrato: cartas de duas tintas gravadas com hífen no catálogo (`Amber-Ruby`) passavam a contar como
uma terceira tinta e recusavam a lista; agora contam como as duas tintas.

## Próximas etapas (cada uma em PR separado e em rascunho)

- **P0, primeiro lote:** depois de conferidos os termos do InkDecks, montar um lote pequeno e rastreável com o
  pipeline acima; a entrada no manifesto e a publicação só com autorização.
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
