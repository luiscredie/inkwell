| Motor | Arte certa (top-1) | Impressão exata (top-1) | Top-5 | Precisão automática | Erros automáticos | Cobertura automática | Escolher impressão | Negativos aceitos | Carta fora do índice aceita | p50 / p95 |
|---|---|---|---|---|---|---|---|---|---|---|
| A · produção (moldura-guia) | 94.0% | 81.4% | 95.8% | 94.8% | 18 | 53.2% | 27.5% | 2/140 | 8/650 | 322 / 495 ms |
| B · motor atual + detector + índice corrigido | 98.8% | 85.7% | 98.9% | 100.0% | 0 | 48.8% | 38.8% | 2/140 | 8/650 | 208 / 250 ms |
| C · CollectorVision (referência AGPL) | 100.0% | 95.7% | 100.0% | 100.0% | 0 | 73.5% | 26.3% | 1/140 | 3/650 | 206 / 263 ms |
| D · rede genérica (EfficientNet-Lite0) | 99.8% | 92.6% | 100.0% | 100.0% | 0 | 51.4% | 45.4% | 0/140 | 4/650 | 116 / 154 ms |
| E · híbrido especializado (2 impressões digitais) | 99.4% | 92.3% | 99.7% | 100.0% | 0 | 69.1% | 29.2% | 0/140 | 2/650 | 110 / 148 ms |

| Detector | Achou a carta | Cantos a até 3% | Cantos a até 6% | Erro mediano | Falso em cena vazia | p50 / p95 |
|---|---|---|---|---|---|---|
| classic | 99.8% | 60.6% | 83.2% | 1.6% | 24/60 | 22 / 34 ms |
| own | 100.0% | 83.5% | 96.6% | 1.7% | 13/60 | 18 / 24 ms |
| cornelius | 100.0% | 97.1% | 99.8% | 1.2% | 5/60 | 50 / 67 ms |
