# Scanner de nova geração: resultados e situação (26/12/2026)

**Experimental. Nada aqui está na produção nem ligado ao app.** Fotos sintéticas, computador na nuvem e Mac: **não é homologação em iPhone**.

## 1. Situação

| Etapa | Status | Evidência | Próxima ação | Bloqueio |
|---|---|---|---|---|
| P0 · índice | Feito | PR #582: 27 cartas incluídas, 3.601 vetores antigos idênticos byte a byte | Revisar e publicar junto com #581 | Aprovação |
| Defeito das promos | Corrigido | PR #581 | Revisar | Aprovação |
| P1 · benchmark | Feito em sintético | `scanner-lab/reports/` | Repetir com fotos reais | Fotos |
| P2 · dados | Gerador e divisão por arte feitos | `synth.py`, `train_detector.py` | Validar o salto para fotos reais | Fotos |
| P3 · detector | Cartas soltas: feito, **fraco com sleeve opaco**. Várias cartas na mesma foto: não feito | seção 3, `reports/real-2.md` | Treinar com fotos reais | Fotos variadas |
| P3 · pilhas | Não iniciado | As 11 fotos do gabarito não estão no repositório | Fornecer as fotos | Fotos |
| P4 · rede de reconhecimento | **Não treinada:** o benchmark sintético não justificou | seção 5 | Reavaliar se as fotos reais pedirem | Fotos |
| P5 · cascata | Feita em Python e Swift | testes iguais nas duas linguagens | Curva de risco com fotos reais | Fotos |
| P6 · módulo iOS | Compila, passa nos testes e foi medido em Mac; não ligado ao app | seção 4 | Ligar atrás da flag (seção 7) | Aprovação |
| P7 · experiência | Lógica de sessão e vibração prontas; telas não alteradas | `ScanSession.swift` | Testar no aparelho | iPhone |
| P8 · homologação | Não iniciada | Protocolo do P0 | 183 capturas | 3 iPhones |

## 2. Comparação

650 cartas e 140 negativos sintéticos, em amostra nova (semente 8) que não ajustou nada. Metade são cartas com reimpressão, de propósito: é o caso difícil e **não** representa uma coleção comum. OCR real (Tesseract). Um núcleo de CPU.

| Motor | Top-1 (arte) | Impressão exata | Precisão automática | Cobertura | Latência p95 | Memória |
|---|---|---|---|---|---|---|
| A · produção | 94,0% | 81,4% | 94,8% (**18 erros**/346) | 53,2% | 495 ms | não comparável¹ |
| B · atual + detector + índice novo | 98,8% | 85,7% | 100% (0/317) | 48,8% | 250 ms | não comparável¹ |
| C · CollectorVision | 100% | 95,7% | 100% (0/478) | 73,5% | 263 ms | não medido |
| D · rede genérica | 99,8% | 92,6% | 100% (0/334) | 51,4% | 154 ms | não medido |
| **E · híbrido** | 99,4% | 92,3% | **100% (0/449)** | **69,1%** | **148 ms** | ver seção 4 |

¹ Medido no Node (≈510–540 MB, com as fotos na memória); não diz nada sobre o celular.

- **0 erros em 449 não prova 99,9%.** O limite superior de 95% para a taxa de erro é 0,66%.
- Só na amostra comum (metade "index"): ver `index_sample` em `p1-individual.json`.
- Os limiares de E foram endurecidos depois desta medição (margem de 1,25× para 2×), por erros vistos no fichário. A mudança só recusa mais; com a margem antiga, a cobertura era 70,5%, também com 0 erros.
- Carta de coleção ainda fora do índice: E aceitou 2 de 650; A, 8 de 650.
- Detector (cantos a até 6% da largura da carta): clássico 83,2%, nosso 96,6%, Cornelius 99,8%.

### Fichário (64 páginas, 557 cartas, mesmos recortes para os dois, sem OCR)

| | Produção | E |
|---|---|---|
| Automática certa | 61,9% | **80,1%** |
| Primeira opção certa | 89,9% | 94,6% |
| Carta errada aceita | 0 | 0 |
| Foil: automática certa | 33,3% | 82,6% |

Esta é a **quarta** amostra de páginas. Nas anteriores, E errou 1 carta em 488, 2 em 466 e aceitou 2 bolsos vazios. Cada falha virou um limiar mais rigoroso, sempre conferido em páginas novas.

### Fotos reais

53 fotos com carta (34 cartas diferentes, quase todas em sleeve opaco) e 2 negativos, de um iPhone:

| | Decidiu certo | Decidiu errado | Pediu confirmação |
|---|---|---|---|
| Produção, com moldura ideal | 30 | 0 | 23 |
| Motor E, medição cega | 35 | 0 | 18 |
| Motor E com segunda tentativa, limites finais (não é cega) | **38** | 0 | 15 |

**Teste às cegas dos limites finais** (27/12, 17 fotos novas, outra superfície e luz do dia): **14 certas sozinhas, 0 erradas, 3 com confirmação**; produção com moldura ideal: 9. Detalhes em `scanner-lab/reports/real-3.md`.

Ponto fraco: o detector segue a borda do sleeve. Com cantos exatos, a arte sai certa e segura em 48 de 49. A segunda tentativa está em Python (`refine.py`) e em Swift (`SecondLook.swift`), mas as fotos reais só passaram pela versão Python. Detalhes em `scanner-lab/reports/real-1.md` e `real-2.md`.

## 3. Arquitetura escolhida

```
quadro da câmera (4K, só no aparelho)
 └ detector de cantos (Core ML, 1,6 MB)        sem carta → nada
    └ carta endireitada 300 × 420
       └ duas impressões digitais × 3.628 cartas (busca exata, vDSP)
            cor da carta inteira 16 × 22 · contraste local 24 × 33
          ├ vantagem baixa sobre a próxima arte → "não reconhecida"
          └ arte certa → Apple Vision lê o número (só no quadro que confirma)
               ├ número e imagem concordam → entra na lista
               ├ número de outra impressão, lido 2× → não aceita (coleção nova)
               └ dúvida entre impressões → "escolher na revisão"
```

**Por que não uma rede para reconhecer:** o contraste local acha a arte tão bem quanto o Milo nas fotos sintéticas, custa menos e uma coleção nova entra só gerando o índice. **Ressalva:** fotos reais podem favorecer a rede. O benchmark está pronto para reabrir a questão.

## 4. Execução nativa

O módulo Swift rodou inteiro (Core ML + Apple Vision) nas mesmas condições sintéticas da seção 2, num Mac M1 virtual do GitHub ([execução 52031049796](https://github.com/luiscredie/inkwell/actions/runs/52031049796)). **Não é um iPhone.** 14 de 14 testes passam e o plugin Capacitor compila para iOS.

| 650 cartas, 140 negativos | Detector próprio | Detector de retângulos da Apple |
|---|---|---|
| Impressão exata (1ª opção) | **97,1%** | 87,1% |
| Aceites automáticos errados | **0 de 554** | 0 de 493 |
| Cobertura automática | **85,2%** | 75,8% |
| Carta certa entre as opções, quando pergunta | 100% | 100% |
| Negativos aceitos | 0 de 140 | 0 de 140 |
| Carta fora do índice aceita | 3 de 650 | 4 de 650 |
| Memória | 144 MB (88 MB só com CPU) | 97 MB |

### Segunda tentativa no Swift, e dois erros achados (27/12)

17 de 17 testes passam e o plugin compila para iOS. Três amostras novas de 650 cartas e 140 negativos no mesmo tipo de Mac:

| Execução | Aceites automáticos errados | Cobertura | Negativos aceitos | Fora do índice aceita |
|---|---|---|---|---|
| [52055431307](https://github.com/luiscredie/inkwell/actions/runs/52055431307), semente 11 | 1 de 562 | 86,5% | 2 de 140 | 2 de 650 |
| [52066374792](https://github.com/luiscredie/inkwell/actions/runs/52066374792), semente 12, após a 1ª correção | 1 de 552 | 84,9% | 0 de 140 | 5 de 650 (outra variante da mesma carta) |
| [52070692340](https://github.com/luiscredie/inkwell/actions/runs/52070692340), semente 13, **limites finais** | **0 de 545** | 83,8% | 0 de 140 | 3 de 650 (outra variante da mesma carta) |

- **Correção 1:** o OCR às vezes perde a barra (`22/P2` vira `22P2`), e a promo foi registrada como a carta comum. Agora essa leitura vale, só antes de sufixo de promo.
- **Correção 2:** os dois erros foram a imagem escolhendo a reimpressão sozinha, por vantagem de 0,022 e 0,026. `rho` subiu de 0,0202 para 0,0303 (3 vezes o pior caso da calibração). O fator foi escolhido depois de ver esses erros; a semente 13, nova, é a que confere.
- **Limite da segunda tentativa:** calibrado no Swift, 0,1657. O do laboratório em Python (0,1075) deixava passar 3 falsos na calibração do Mac.
- **Ao vivo:** só entra após 3 quadros seguidos em dúvida e no máximo 8 vezes por carta. Custa cerca de 0,8 s nesse Mac.
- 0 em 545 ainda é compatível com até 0,55% de erro (limite de 95%). A meta de 0,1% não está comprovada.

### Observações da primeira execução

- O limite superior de 95% para o erro é 0,54%: ainda longe de comprovar 0,1%.
- O ganho de cobertura sobre o laboratório (69,1% → 85,2%) vem do Apple Vision, que lê o número melhor que o Tesseract.
- **Tempo por etapa (mediana):** detectar 11 ms, endireitar 13 ms, reconhecer 13 ms, **ler o número 530 ms**. Total p50 566 ms, p95 765 ms.
- Achar a carta leva ~37 ms. O gargalo é o OCR, medido aqui num Mac virtual; o tempo no iPhone é desconhecido. Se for parecido, a meta de 700 ms fica em risco. Primeira opção a testar: ler só quando houver reimpressão, o que reduz a proteção contra cartas fora do índice.
- Só CPU foi quase tão rápido quanto CPU + GPU + Neural Engine nesse Mac. As variantes Float32 e 8 bits não foram comparadas em execução.

## 5. CollectorVision e licenças

- **Código, pesos e modelos: AGPL-3.0**, com licença comercial à parte. Incorporar ao Inkwell sem ela obrigaria a abrir o app nos termos da AGPL. Foi usado só como régua, fora do repositório.
- **Cornelius:** MobileViT-XXS + SimCC, 384 × 384, 4,4 MB. **Milo:** MobileViT-XXS + ArcFace, 448 × 448, 128 dimensões, 5,2 MB. ONNX opset 18; conversão para Core ML não testada.
- O autor informa que o Milo **não foi treinado em Lorcana**. Mesmo assim, com um catálogo gerado das nossas imagens, acertou 100% das artes sintéticas.
- O autor relata 74–78% de acerto de edição com um quadro e 88–92% com cinco, num teste de uma só carta de Magic. Isso apoia ler o número impresso.
- Os dados de treino vêm de imagens de cartas de Magic; os textos lidos não dizem sob quais termos. Um dos seis artigos (gh-13) não abriu.
- **Arte das cartas:** o titular informa que a Ravensburger autorizou o uso, desde que o Inkwell seja gratuito, mencione os direitos e se identifique como não oficial (o rodapé do site já faz isso). O treino com as artes está liberado por ele. Um retreino do detector com 717 artes foi feito e **não adotado**: piorou nas fotos reais (`reports/real-1.md`). O modelo atual não as usou.
- YOLO da Ultralytics (também AGPL) não foi usado.

## 6. Conselho técnico (exercício interno, não são profissionais reais)

| Perspectiva | Objeção | O que mudou |
|---|---|---|
| Visão computacional | O primeiro detector foi perfeito nas cartas desenhadas e achou só 49% das ilustradas | Treino refeito com texturas naturais também no fundo |
| ML em celular | Para que uma rede de reconhecimento? | Retirada: duas grades de cor e brilho bastaram |
| iOS | Ler o número em todo quadro esquenta o aparelho | OCR só no quadro que confirma; menos quadros com o aparelho quente |
| Estatística | Ajustar no teste e publicar o teste | Cada correção foi medida em amostra nova; as falhas anteriores estão relatadas |
| Lorcana | `LOR12-184` e `184s` têm o mesmo número | Nem número nem imagem decidem: a pessoa escolhe |
| UX | Uma carta nova pode ser aceita como a antiga | Número contraditório bloqueia o aceite |

## 7. Ligar no app (não feito)

1. No projeto `mobile/`, adicionar o pacote `scanner-native` e registrar `bridge?.registerPluginInstance(InkwellScannerPlugin())` em `MainViewController`.
2. Incluir em *Resources*: `InkwellCorners.mlpackage`, `card-index.bin` e `limits.json` (cerca de 8,4 MB).
3. Carregar `scanner-native/web/native-scan.js` na Coleção. `onCard` chama o `addScanned(id, choose)` que já existe; a revisão e a gravação não mudam.
4. A flag `inkwell-scan-native` = `1` liga só naquele aparelho. Sem ela, sem o plugin ou com falha, abre o scanner de hoje. Apagar a flag é o rollback.

## 8. Reproduzir

**PC (Windows + WSL), um comando:**

```powershell
powershell -ExecutionPolicy Bypass -File scanner-lab\pc\run.ps1 bench    # mede tudo de novo
powershell -ExecutionPolicy Bypass -File scanner-lab\pc\run.ps1 train    # treino longo do detector na RTX 2060
```

Cria um ambiente próprio em `~/inkwell-scanner`, sem tocar no AI Lab, e gera um `.zip` com o relatório. O modo `photos` foi executado do zero num Linux limpo na nuvem. **No seu PC (Windows, WSL, placa de vídeo) nada foi executado ainda**, e os modos `bench` e `train` só tiveram suas etapas rodadas em separado.

**Fotos reais de iPhone:**

1. `python3 tools/scanner_p0.py plan captures.csv` e fotografar as linhas `single` e `negative` no maior tamanho.
2. No WSL: `bash scanner-lab/pc/run.sh photos captures.csv PASTA`.
3. `scanner_p0.py freeze` **antes** de abrir o gabarito e, depois, `score`.

## 9. O que ainda não se sabe

- Precisão, velocidade, aquecimento e foco num iPhone de verdade.
- Foil, sleeve e reflexo reais; os daqui são simulados.
- Pilhas, várias cartas soltas na mesma foto e cartas de cabeça para baixo: não tratados pelo motor novo. O scanner de lotes atual continua como está.
- As metas de 99,9% de precisão e 95% de cobertura **não** foram atingidas nem comprovadas.
