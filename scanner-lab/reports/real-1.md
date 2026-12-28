# Primeiras fotos reais (26/12/2026)

12 fotos de um iPhone (modelo e iOS a confirmar), 1512 × 2016, sobre tecido, luz fraca e quente: 10 com carta (7 cartas diferentes; `LOR14-178` aparece 4 vezes, 2 delas com sleeve) e 2 sem (tecido e verso). Fotos paradas, processadas na nuvem: **não medem velocidade nem câmera ao vivo**. As fotos não estão no repositório.

Previsões do motor E congeladas antes do gabarito (sha256 `f62a6ab11adab4645a03c3527fb084aac7729ac86f8c67d24c4e8330de52a9a8`). Gabarito: número impresso em cada carta.

| | Produção¹ | Motor E |
|---|---|---|
| Decidiu sozinho e certo | 6/10 | **9/10** |
| Decidiu sozinho e errado | 0 | 0 |
| Pediu para escolher a impressão | 1 (`LOR9-84`) | 1 (`LOR9-84` × `LOR4-84`) |
| Não reconheceu com segurança | 3 | 0 |
| Negativos aceitos | 0/2 | 0/2 |

¹ Com moldura marcada à mão, o melhor caso para a produção. Uma leitura por foto; ao vivo ela tenta várias vezes.

**Amostra pequena:** 0 erros em 9 é compatível com uma taxa real de erro de até 28% (limite de 95%).

## Retreino do detector com artes: não adotado

717 cartas, nenhuma usada na calibração nem no teste; 1.800 passos a partir do detector atual.

| Erro dos cantos (parte da largura) | Atual | Retreinado |
|---|---|---|
| Sintético inédito, mediana | 1,75% | **1,44%** |
| Sintético inédito, cantos a até 6% | **98,2%** | 95,8% |
| 10 fotos reais, média | **4,4%** | 4,9% |

Também testados e descartados: encaixe nas bordas (grudou na moldura interna) e segunda passada da rede (melhor no sintético, sem ganho nas fotos reais).

**Conclusão:** o erro dos cantos é cerca de 2,5 vezes maior em foto real do que no sintético. O que falta ao treino é foto real, não arte. A identificação resistiu, mas perde margem: na `LOR11-191`, a vantagem sobre a segunda carta sobe de 0,124 para 0,239 com cantos marcados à mão.
