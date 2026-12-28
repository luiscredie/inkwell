# Fotos reais, lote 5: teste às cegas dos limites finais (27/12/2026)

17 fotos de um iPhone 15 Pro, luz do dia, sobre pedra, 16 em sleeve verde opaco e 1 em sleeve transparente (promo `DLPC1-1-CC2`). 16 cartas nunca vistas pelo projeto; `LOR9-6` já tinha aparecido no lote 2. Nada foi ajustado com estas fotos. Previsões congeladas antes do gabarito: `b1193ce1…`, commit `cb109e5`. Motor em Python (Tesseract), não a versão Swift. As fotos não estão no repositório.

| 17 cartas | Certo sozinho | Errado | Pede confirmação | Primeira sugestão certa |
|---|---|---|---|---|
| Produção (`bbb3494`), com moldura ideal | 9 | 0 | 8 | não medido |
| Motor E, limites finais | **14** | **0** | 3 | **17** |

- As 3 em dúvida: `LOR9-21`, `LOR9-7`, `LOR12-26`. Em todas a primeira sugestão é a carta certa.
- Erro do detector: mediana de 4,4% da largura (era 5% a 7% no tecido, à noite).
- Somando os cinco lotes com os limites finais: 52 de 70 sozinho, 0 errado, 18 com confirmação. Só este lote é cego para esses limites.
- 0 em 14 não comprova a meta: ainda é compatível com até 19% de erro (limite de 95%).
