# Inkwell Worlds 2026 — central do Mundial

Página: `site/worlds-2026/` (gerada por `tools/worlds-2026/worlds.py build` a partir de `template.html` + `snapshot.json`).

## Reaproveitado do DLC Londres
- Mesma fonte (API pública do Play Hub usada pela própria página do evento) e o mesmo padrão de publicação:
  Action → branch de dados (`worlds-data`) → página lê `raw.githubusercontent.com`. A main não é tocada pela coleta.
- O que mudou: id estável (user.id do Play Hub), fusão sem regressão, snapshots históricos de classificação,
  saúde do coletor, formatos por fase e página única com abas.

## Estrutura oficial (regulamento: takaratomy.co.jp/products/disneylorcana/event/world-championship/)
| Fase Play Hub | Formato | Rodadas | Melhor de |
|---|---|---|---|
| Phase 1 (abre com construção) | Super Sealed | 3 suíças | BO3 |
| Phase 2 | Core (coleções 9–14) | 4 suíças | BO3 |
| Phase 3 | Infinity (coleções 1–14) | 4 suíças | BO3 |
| Phase 4 | Top 8 eliminatório, Core | quartas + semis | **BO5** (Play Hub registra BO3: divergência exibida) |
| — | Grande final (domingo) | Super Sealed BO3, Core BO3, Infinity BO3 se necessário | ainda não existe no Play Hub |

Corte para o top 8 após as 11 suíças. Super Sealed: 18 boosters (6 Wilds Unknown, 6 Attack of the Vine!, 6 Hyperia City),
deck de 50 cartas, até 3 tintas. Não confirmados na fonte oficial: tempo de construção (60 min, fonte secundária),
modificações entre partidas e se o deck Sealed da final é o mesmo do suíço.

## Regras de dados
- Classificação oficial = standings do Play Hub (pontos + OMW% → GW% → OGW%). O Inkwell não recalcula posições.
- Resultados por fase (Sealed, Core, Infinity) são W-L-D só daquela fase e nunca se misturam.
- País: só do campo oficial `country_code` (hoje nulo para todos) → "Desconhecido". Região = região da vaga.
- Brasil: vaga obtida no Brasil ≠ nacionalidade brasileira.
- Decks: só tintas expostas pelo Play Hub; listas apenas quando publicadas por fonte autorizada.
- robots.txt da API: `Content-Signal: use=reference, ai-train=no` → dados só para exibição; **não** exportar para treinamento no AI Lab.
- Fusão: COMPLETE nunca é trocado por incompleto; coleta mais antiga não sobrescreve; correções ficam em `corrections`;
  falha de rede mantém o último dado bom e registra a falha.

## Operação
- `python tools/worlds-2026/worlds.py collect --out tools/worlds-2026/snapshot.json` (coleta manual)
- `python tools/worlds-2026/worlds.py build` (regera a página)
- `npm run test:worlds`
- Workflow `.github/workflows/worlds-2026.yml`: a cada 5 min entre 4 e 7/12 (UTC). Só roda depois de estar na main.
- Importação manual: qualquer JSON no mesmo formato pode ser publicado em `worlds-data/worlds-2026.json`.
