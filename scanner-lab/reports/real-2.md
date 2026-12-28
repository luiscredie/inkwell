# Fotos reais, lotes 2 a 4, e a segunda tentativa (26–27/12/2026)

Mais 43 fotos com carta do mesmo iPhone (modelo e iOS a confirmar), quase todas em **sleeve opaco** preto ou verde, sobre o mesmo tecido. Com o lote 1: **53 fotos com carta, 34 cartas diferentes**, e 2 sem carta. Dez fotos reenviadas eram idênticas às do lote 1 e não foram contadas. Fotos paradas, processadas na nuvem: não medem velocidade no iPhone nem câmera ao vivo. As fotos não estão no repositório.

## Resultado

| | Produção¹ | Motor E, medição cega² | Motor E com segunda tentativa³ |
|---|---|---|---|
| Decidiu sozinho e certo | 30/53 | 35/53 | **41/53** |
| Decidiu sozinho e errado | 0 | 0 | 0 |
| Pediu confirmação | 23/53 | 18/53 | 12/53 |
| Primeira sugestão certa | não medido | 45/53 | 47/53 |
| Negativos aceitos | não medido | 0/2 | 0/2 |

¹ `bbb3494`, com moldura ideal calculada a partir dos cantos da carta (em 4 fotos, dos cantos do detector). Uma leitura por foto; ao vivo ela tenta várias vezes.
² Previsões congeladas antes do gabarito: lote 2 `1758ef59…`, lote 3 `a46074e7…`, lote 4 `aa72af9c…`.
³ **Não é medição cega:** a ideia nasceu destas fotos. O limite dela veio só da calibração sintética. Falta confirmar em fotos novas.

| Lote | Cartas | Cega | Com segunda tentativa |
|---|---|---|---|
| 1 · quase todas sem sleeve | 10 | 9 | 9 |
| 2 · sleeve preto | 19 | 12 | 15 |
| 3 · sleeve verde, 3 em preto | 18 | 9 | 12 |
| 4 · sleeve verde | 6 | 5 | 5 |

**Amostra pequena e pouco variada** (um tecido, um aparelho, cartas repetidas): 0 erros em 41 ainda é compatível com até 7% de erro real (limite de 95%).

## Atualização: limites finais (27/12)

Aparelho informado pelo titular: iPhone 15 Pro. A calibração no Mac pediu limites mais rígidos (`tau2` 0,1657; `rho` 0,0303). Com eles, as mesmas 53 fotos dão **38 certas sozinhas, 0 erradas, 15 com pedido de confirmação** (lotes: 9, 14, 10 e 5). As 3 que saíram do automático mantêm a carta certa como primeira sugestão. A tabela acima e o `tau2` de 0,1075 citado abaixo são da versão anterior.

## Causa

`align.py` calcula os cantos verdadeiros alinhando a foto com a imagem da carta (SIFT; diferença de 0,9% a 1,9% para os marcados à mão). Funcionou em 49 das 53.

- O detector segue a **borda do sleeve**: erro mediano de 5,6% da largura, contra 1,75% no sintético.
- Com os cantos exatos, a arte foi reconhecida com certeza em **48 de 49**. O gargalo é o detector, não o reconhecimento.

## O que resolveu em parte: `refine.py`

Só quando a primeira tentativa não tem certeza: ajusta os cantos contra as 3 melhores artes, fica com o melhor encaixe e procura de novo no índice inteiro. Limite próprio (`tau2` = 0,1075), porque ajustar cantos também favorece candidatas falsas: com o limite normal, uma das 2 fotos reais sem carta passaria pela etapa da arte.

| Teste sintético novo (semente 10) | Só primeira | Segunda acrescenta |
|---|---|---|
| 648 cartas detectadas: arte certa e segura | 644 | +3, todas certas |
| As mesmas 648, com a arte fora do índice: aceites falsos na arte⁴ | 1 | 0 |
| 140 negativos (82 com algo detectado) | 0 | 0 |

⁴ Antes da etapa que confere a impressão.

Custo: cerca de 0,37 s a mais nesta CPU, só nas fotos em dúvida. Já portado para o Swift (`SecondLook.swift`).

## O que não funcionou: treinar com sleeves desenhados

| Detector, nas 53 fotos reais | Achou a carta | Arte certa e segura | Cantos a até 6% |
|---|---|---|---|
| Atual | 53 | **41** | **55%** |
| Cartas inventadas + sleeves opacos (1.600 passos) | 53 | 29 | 33% |
| Artes reais + sleeves opacos (800 passos, interrompido) | 43 | 29 | 49% |

O primeiro passou a tratar a moldura preta da carta como sleeve. O segundo deixou de achar 10 cartas. As artes das cartas fotografadas ficaram fora do treino. Nenhum foi adotado; o gerador ficou atrás de `--sleeves`, desligado.

## O que falta

- 5 das 12 dúvidas são escolha entre reimpressões da mesma arte (`LOR9-84`/`LOR4-84`, `LOR9-22`/`LOR4-25`, `LOR9-201`/`LOR2-201` duas vezes, `LOR9-90`/`LOR3-90`): perguntar é o correto quando o número não é lido.
- 2 são falhas de verdade: `LOR9-77` e uma foto cortada e tremida da `LOR12-79`.
- O próximo treino do detector precisa de fotos reais. `align.py` já gera o gabarito dos cantos sem marcação manual.
