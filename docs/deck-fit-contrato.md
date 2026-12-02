# Deck Fit — contrato (Core Constructed)

Situação: **contrato e cálculo, com testes simulados; sem interface, sem API, sem dados reais, sem publicação.**

O Deck Fit compara o deck de uma pessoa com o que o campo competitivo coloca nas **listas do mesmo arquétipo** e
mostra o que a coleção dela ainda não tem para isso. Mede **inclusão em listas de torneio**:

- não mede cartas jogadas em partidas;
- não mede desempenho da carta e não indica causa de resultado.

Uma carta comum no campo é "comum nas listas", não "obrigatória". Uma carta rara no campo é "pouco usual", não "ruim".

## Entradas

- **Deck:** `{ cards: [{ card_id, count }] }`, validado contra o catálogo e a legalidade Core na data
  (60 cartas no mínimo, até 4 cópias por nome, até 2 tintas, só coleções legais). Um deck inválido devolve os
  problemas e não é analisado.
- **Coleção** (opcional): `{ card_id: quantidade }`.
- **Perfis do campo:** um por arquétipo, produzidos a partir de dados autorizados pelo cálculo Most Played do Meta
  Scout. Formato aceito:

```jsonc
{ "schema_version": 1, "format": "core", "archetype": "amber-steel", "inks": ["Amber", "Steel"],
  "period": { "from": "AAAA-MM-DD", "to": "AAAA-MM-DD" }, "lists": 40, "events": 6, "max_event_share": 0.2,
  "sources": [{ "id": "…", "name": "…", "url": "https://…" }], "updated_at": "ISO",
  "cards": [{ "card": "Nome - Versão", "card_id": "LOR13-1", "decks": { "numerator": 38, "denominator": 40 }, "avg_copies": 3.9 }] }
```

Um perfil inválido é recusado antes da comparação. Isso inclui: denominador diferente do número de listas, numerador
maior que o denominador, média de cópias fora de 1 a 4, ou falta de período, fontes, data de atualização ou
concentração por evento.

## Regras (`FIT_RULES`, provisórias)

| Regra | Valor |
|---|---|
| Arquétipo comparável | mesmas tintas do deck e semelhança (cosseno entre o deck e a frequência no campo) de pelo menos 0,4; vence o mais semelhante |
| Evidência mínima | 12 listas de 3 eventos, com no máximo 50% das listas de um único evento |
| Comum no campo | em 75% ou mais das listas do arquétipo |
| Diferença de cópias | 1,5 cópia ou mais em relação à média do campo |
| Pouco usual | em 10% ou menos das listas do arquétipo |

Impressões alternativas contam como a mesma carta, no deck e na coleção.

## Saída

| `status` | Significado |
|---|---|
| `deck_invalido` / `perfil_invalido` | problemas listados; nada comparado |
| `sem_arquetipo_comparavel` | nenhum perfil com as mesmas tintas, ou nenhum semelhante o bastante (motivo e candidatos) |
| `evidencia_insuficiente` | o perfil existe, mas a amostra não sustenta comparação; nada é recomendado |
| `comparado` | resultados abaixo |

Quando comparado:

- `common_missing`: cartas comuns no campo que o deck não usa, com fração (numerador/denominador), média de cópias
  e, com a coleção, `owned` e `to_acquire`;
- `copies`: cartas comuns no campo com contagem bem diferente da média;
- `unusual`: cartas do deck pouco usuais nas listas do arquétipo, com a nota de que isso não indica que sejam ruins;
- `summary`, `to_acquire_total` e `evidence` (arquétipo, período, listas, eventos, concentração, fontes, data de
  atualização e semelhança);
- `meta.measure`, que diz o que é medido.

## Testes

- `node --test tools/meta-scout/deck-fit.test.mjs`: 8 testes com perfis **sintéticos** (example.org, números
  inventados), com o catálogo e a legalidade reais.
- `python3 tools/meta-scout/deck-fit-mutation-check.py`: remove 12 garantias, uma de cada vez, e todas são detectadas.

## Perfis a partir do Most Played

`archetypeProfiles(dataset, { cards, legality }, { asOf, window })`, em `tools/meta-scout/most-played.mjs`, gera um
perfil por arquétipo neste formato. Ele parte de um conjunto que passou no contrato: uma fonte sem autorização efetiva
não gera perfil. Cada perfil traz:
- a fração de listas que incluem cada carta, com as impressões somadas;
- a média de cópias;
- período, eventos, concentração por evento, fontes e data de atualização;
- `publishable`, verdadeiro só quando a fonte permite estatísticas derivadas.

Um teste ponta a ponta vai de um conjunto simulado aos perfis e à comparação.

## Próximos passos

1. Gerar os perfis com dados reais, depois que houver dados autorizados (Lorcanahunter pendente).
2. Uma tela no construtor de decks com a comparação, mostrando sempre a evidência e o aviso do que é medido. Não
   sugerir trocas automáticas.
3. Revisar os limiares com dados reais, sem declarar ganho sem evidência.
