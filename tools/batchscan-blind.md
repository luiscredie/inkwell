# Escanear lote (beta) — teste cego

Mede o scanner em fotos que ele nunca viu, sem ajuste depois de conhecer o gabarito. As fotos de `tools/batchscan-truth.json`
marcadas `"split": "treino"` foram usadas para desenvolver o scanner: os resultados nelas **não** são validação.

## Regras

1. **Congelar antes de ver.** As previsões são gravadas com o commit e o hash dos parâmetros
   (`version`, `params`) antes de qualquer rótulo existir.
2. **Rotular depois.** O dono confere as pilhas na foto (carta exata e quantidade) só depois das previsões gravadas.
3. **Pontuar sem rodar de novo.** `--score` só compara as previsões congeladas com os rótulos; não roda o scanner.
4. **Nada de ajuste com essas fotos.** Se o resultado motivar mudanças, as fotos passam a `"treino"`, e a próxima validação
   precisa de fotos novas.
5. **Fotos fora do repositório.** Fotos e previsões ficam na máquina de quem mede; no repositório entram só os rótulos.

## Passos

```sh
# 1. fotos inéditas numa pasta fora do repositório (as já rotuladas são ignoradas)
node tools/batchscan-bench.mjs ~/lote-cego --ocr NODE_MODULES --predict ~/lote-cego/previsoes.json

# 2. só agora: rótulos em tools/batchscan-truth.json, com "split": "validação"
#    (id exato, quantidade e a região de cada pilha em frações da foto)

# 3. pontuar as previsões congeladas
node tools/batchscan-bench.mjs ~/lote-cego --score ~/lote-cego/previsoes.json --out ~/lote-cego/resultado.json
```

## Medidas (sempre separadas)

| Medida | O que conta |
|---|---|
| Pilhas detectadas | pilhas rotuladas que o scanner encontrou |
| Identificação certa | a carta nomeada é a do rótulo |
| Identificação errada | nomeou uma carta e errou (o pior erro: tem de ficar em 0) |
| Sem decisão | não nomeou: deixou opções para a pessoa escolher |
| Quantidade exata | contagem igual ao rótulo (a mais / a menos à parte) |
| Pilhas falsas | pilhas que não existem (logo do tapete, arte) |
| Sugestões "+1" | símbolos meio cobertos sugeridos, e quantos estavam certos |
| Tempo | total e OCR, por foto |

Uma pilha "sem decisão" não é acerto nem erro: na página, a pessoa escolhe a carta antes de confirmar.
Nada é gravado na coleção sem a confirmação manual.
