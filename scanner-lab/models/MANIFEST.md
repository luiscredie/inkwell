# Modelos e dados do scanner experimental

| Arquivo | O que é | Origem e licença | Vai no app? |
|---|---|---|---|
| `InkwellCorners.mlpackage` (1,6 MB, Float16) | Detector dos 4 cantos | Treinado aqui. Base EfficientNet-Lite0 ImageNet (Apache-2.0). Treino só com cartas desenhadas por código e texturas CC0/domínio público | Sim |
| `detector.onnx` (3,1 MB, Float32), `detector.json` | O mesmo, para o laboratório; hashes, semente e histórico | idem | Não |
| `variants/` | Float32 e pesos de 8 bits (0,9 MB) para comparar no aparelho | idem | Não |
| `limits.json` | Limiares de decisão, tirados só da calibração | nosso | Sim |
| `card-index.bin` (6,8 MB) | Impressões digitais de 3.628 cartas; gerado por `export_native.py`, não versionado | Derivado das imagens de cartas, como o `scan-index.bin` atual | Sim |
| Milo e Cornelius (CollectorVision) | Referência de comparação | **AGPL-3.0** ou licença comercial. Medidos fora do repositório; nada foi copiado | **Não** |

Nenhuma rede foi treinada com arte de cartas até aqui. O uso das artes está liberado pelo titular (ver `docs/scanner-ng.md`, seção 5).
