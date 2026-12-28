# Inkwell — Scanner iOS P0: linha de base e homologação cega

**Status: P0 técnico executado; homologação física pendente.** Não altera motor, site, iOS, Supabase, CI nem produção.

## 1. Baseline congelada

- Repositório: `luiscredie/inkwell`; commit de referência `7e632c650eb2d48acaad64b0580c88d81f8b02e7` (26/12/2026).
- [GitHub Actions, run 51990865330](https://github.com/luiscredie/inkwell/actions/runs/51990865330): todos os quatro jobs passaram. O log do job `js` confirma 108/108 verificações geométricas, 4/4 de captura, 25/25 de relatório de página, 10/10 de comparação A3, 36/36 de lote, inclusive Tinker Bell 33/P3 vs 34/P3. O job `python` confirma a lacuna de 27 impressões. O smoke de lote passou; WebKit passou (emulação, não dispositivo físico).
- Repetição no ambiente de pesquisa: 71/72 entradas Node passaram (a entrada de páginas contém 108 verificações); a única falha foi falta de acesso local ao binário de índice. O teste correspondente passou no CI do commit exato. Os testes locais usaram projeção fiel dos IDs do catálogo, pois o teste em questão só consulta os IDs. Nenhum teste foi falsificado ou pulado para obter verde.
- Evidência detalhada, hashes de blobs e resultados: `docs/scanner-ios-p0-baseline.json`.

### Cobertura do catálogo

| Métrica | Resultado |
|---|---:|
| Catálogo | 3.794 |
| Referência de imagem presente no repositório | 3.628 |
| Índice | 3.601 |
| Cobertura de todo o catálogo | 94,91% |
| Cobertura das referências presentes | 99,26% |
| Com imagem, mas sem índice | 27 |
| Sem imagem de referência | 166 |
| IDs órfãos/duplicados no índice | 0 |

As 27 lacunas são DLPC1. Essas impressões não podem ser recuperadas pela busca visual baseada no índice atual. O catalogador de OCR pode ter outro caminho; não confundir ausência no índice com impossibilidade de todo o scanner. Os 166 sem imagem são outro problema de cobertura. Não atribuir falha de catálogo ao reconhecimento.

**Correção candidata, separada da baseline:** em checkout completo e branch própria rodar `python3 tools/build_scan_index.py` e `python3 tools/scan_index_check.py --strict`. Comparar os IDs, dimensões e o fingerprint das 3.601 impressões anteriores por ID (não por posição), atualizar manifesto conforme o procedimento do repositório se necessário, testar as reimpressões e manter o índice antigo para comparação A/B. Nenhuma reconstrução foi executada aqui: o conector não entrega as imagens/binário. Não publicar essa correção sem revisão.

## 2. Baseline histórica, não resultado de iPhone

**Fichário:** 64 páginas sintéticas (553 cartas e 23 bolsas vazias), Chromium desktop, 24/11. Recontagem dos veredictos arquivados: 363 automáticas corretas (65,6%), 135 primeiras sugestões corretas, 48 alternativas corretas, 7 fora das sugestões, 22 vazios certos, 1 vazio perguntado, 0 aceites errados. Top-1 incluindo primeira sugestão 498/553 = 90,1%; ao alcance 546/553 = 98,7%; mediana 1.346 ms, máximo 1.779 ms. Foil simulado: apenas 24,3% automáticas. Esses tempos e percentuais não são validação iOS.

**Contínuo:** 20/20 eventos registrados no teste de câmera falsa, dos quais 5 com impressão pendente, sem OCR; 0 errados, 0 extras, mediana 1.396 ms, máximo 2.197 ms. Foil reconhecido como carta, não acabamento: 0/4 marcados foil. Não chamar os 20 eventos de 20 impressões exatas automáticas.

**Lote:** gabarito atual contém 11 fotos/105 pilhas: 9 fotos/97 pilhas marcadas treino e 2 fotos/8 pilhas marcadas validação. Fotografias não estão no repositório, nem as previsões congeladas foram localizadas nesta execução. Não recalcular precisão sem esses arquivos; os rótulos preliminares devem ser confirmados. O benchmark existente é `tools/batchscan-bench.mjs`, e `tools/batchscan-blind.md` define o teste cego. Não usar fotos de treino na homologação nova.

## 3. Comandos do P0

No checkout completo do commit/branch:

```bash
python3 tools/scanner_p0.py audit --out /tmp/inkwell-p0-baseline.json
python3 tools/scanner_p0.py audit --strict
python3 -m unittest tools.test_scanner_p0 -v
node --test tools/batchscan.test.mjs tools/pagescan.test.mjs tools/pagescan-report.test.mjs tools/pagescan-a3-compare.test.mjs
python3 tools/scanner_p0.py plan /tmp/inkwell-captures.csv
```

A auditoria padrão é somente leitura, registra commit, alterações locais relevantes, SHA-256 dos insumos, perdas de cobertura, recontagem da evidência histórica. `--strict` falha intencionalmente enquanto houver imagens disponíveis não indexadas, erros de índice ou binário ausente. Não altera os checks obrigatórios do CI.

## 4. Protocolo físico iOS — rodada 1

Gerar `capture-plan.csv` com 183 capturas: 120 cartas individuais, 30 páginas de fichário (270 posições potenciais), 18 fotografias de pilhas, 15 negativos. Três aparelhos iOS físicos, com ao menos um mais antigo; se só houver um iPhone, executar apenas as linhas D1 e marcar a rodada como parcial.

- **Individual:** 40 passagens/aparelho, incluindo cartas diferentes, repetidas consecutivamente, promo/reprint, foil, sleeve, reflexo, baixa luz, inclinação. Incluir uma sessão contínua de 20 cartas por aparelho. Uma passagem é uma decisão, não cada frame.
- **Fichário:** 10 páginas/aparelho: 4 limpas, 2 reflexo, 2 pouca luz, 2 inclinação. Pelo menos 2 fichários, 6 bolsos vazios, 15 foils, 3 páginas com repetidas e 3 com reimpressões. Utilizar o anotador existente `tools/pagescan-annotate.html`; se também for homologar o antigo protocolo A3 multiplataforma, cumprir separadamente o requisito de Android.
- **Pilhas:** 6 fotos/aparelho, fundos variados e custo inkable/uninkable, 1–8 cópias, horizontais/verticais, com oclusão parcial. Contar fisicamente cada pilha e registrar se há exemplares que nem uma pessoa pode ver. Não cobrar inferência de exemplares totalmente ocultos; exigir indicação de incerteza.
- **Negativos:** tapete vazio, logo, sleeve vazio, objeto semelhante, verso da carta.
- Registrar modelo, iOS, resolução se disponível, condição, temperatura/aquecimento se relevante, tempos de captura e de processamento. Reter originais sem edição. Nomear cada arquivo pelo capture_id e anotar grupo físico e sessão para separar treino, calibração e holdout por grupo, não por frames. Não colocar fotos pessoais no GitHub.
- A mesma entrada/arquivo pode ser usada em execução pareada dos motores A e B em casos de foto. Para câmera ao vivo registrar sessões pareadas sob condições semelhantes, e latência do enquadramento estável até o feedback visível; não usar só tempo de inferência.

### Congelamento e pontuação

Usar os mecanismos existentes de lote (`--predict`, `--score`) e de página (A3) para obter previsões reais do motor. O utilitário P0 aceita um formato comum, **não é um novo scanner nem um adaptador automático dos formatos antigos**. Exportar/converter registros sem corrigir previsões e sem olhar gabarito.

1. O manifesto CSV planejado deve conter apenas capturas realizadas; preencher modelo, iOS, sessão, grupo físico, arquivo relativo, SHA-256 do original, real=true (ou false para simulação). Não substituir arquivos, nem repetir hash.
2. Exportar `predictions.json` como array: cada item tem capture_id, position (posição da grade; na pilha, pareamento geométrico estável), status (auto/review/unknown/empty/not_detected), id (impressão prevista ou null), candidates (até cinco IDs em ordem), qty (inteiro ou null), capture_ms (latência total observada uma vez por captura, repetida se necessário). Para captura sem detecção, escrever explicitamente not_detected ou empty. Detecções não pareadas devem preservar uma posição extra distinta, nunca ser descartadas.
3. Congelar antes de abrir/preencher o gabarito:
```bash
python3 tools/scanner_p0.py freeze captures.csv predictions.json frozen.json --model 7e632c6 --captures-root /caminho/das/fotos
```
4. Outro avaliador rotula `truth.json`: array de capture_id, position, id (impressão exata ou null), qty (confirmada fisicamente ou null para desconhecida). Todos os eventos devem ter gabarito, inclusive negativos. Pontuar:
```bash
python3 tools/scanner_p0.py score captures.csv predictions.json truth.json frozen.json --out resultado.json
```
5. O relatório rejeita mudanças nas previsões/manifesto desde o congelamento, mede falso aceite, precisão/coverage de auto, top-1/top-5, quantidade, falsas detecções, perda e latência p50/p95 por modo. A integridade dos arquivos é conferida no congelamento; conservar os originais e não editar o JSON de congelamento. O utilitário não atesta por si mesmo que uma foto é real, que o gabarito é independente, ou que houve captura em um iPhone.
6. Congelar os mesmos thresholds e versões de modelo/índice antes de medir candidatos. Se ajustar por um erro da rodada, esses dados passam para desenvolvimento e é necessário um novo holdout independente. Sem novos dados, resultado inconclusivo.

## 5. Critérios de decisão

| Gate | Meta inicial (teste real comparável) |
|---|---|
| Índice | 100% das referências disponíveis; 0 duplicados ou órfãos |
| Deteção | ≥98% de cartas visíveis; nenhum falso aceite de negativos |
| Top-1 ID exato | ≥98%; Top-5 ≥99% |
| Auto | 0 aceites errados no piloto; coverage auto a reportar (meta ≥95% em condições limpas) |
| Quantidade | ≥95% de pilhas completamente observáveis; incerteza quando oculta |
| Contínuo | p95 de decisão ≤0,7 s em iPhone recente, sem duplicidade ou perda silenciosa |
| Fichário | p95 ≤2 s recente, ≤4 s no modelo mais lento da rodada |
| Segurança | avaliação real, mesmo protocolo por versão, sem misturar fotos de treino; nenhuma gravação indevida |

Metas são proposta, não promessa. A rodada 1 mede e revela gargalos; não demonstra 99,9% de precisão. Para sustentar taxa de erro automática <0,1% com limite unilateral de 95%, seriam necessárias aproximadamente 2.995 decisões aceitas independentes sem erro; idealmente amostragem estratificada de casos difíceis, aparelhos e sessões. Frames correlacionados não valem decisões independentes.

**P0 está tecnicamente pronto para a rodada física**, mas o gate de cobertura está vermelho (27 referências) e a homologação real permanece aberta. P1 pode começar como experimento offline; não publicar ou substituir o scanner atual até passar o protocolo.
