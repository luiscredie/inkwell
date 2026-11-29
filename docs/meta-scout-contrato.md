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

## Decisões que dependem do titular

1. **Fontes permitidas:** quais organizadores e sites de resultados e listas, depois de conferir os termos de uso e de
   redistribuição. Sem isso, não há coleta.
2. **Amostras mínimas** (`MIN` em `contract.mjs`): os valores acima são a proposta inicial; mudá-los é mudar o
   contrato.
3. **Nome de jogador:** usar só o nome público como publicado, ou não guardar (`null`). A proposta é `null`.

## Próximas etapas (cada uma em PR separado e em rascunho)

- **P0, pipeline:** com as fontes aprovadas, montar um lote pequeno e rastreável, validado por este contrato, gerado
  fora do site e sem raspagem no navegador; depois, a entrada no manifesto.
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
