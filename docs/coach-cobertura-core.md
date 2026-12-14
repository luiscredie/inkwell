# Cobertura do motor do Coach para o Core: lote 1

Data: 03/12/2026. PR draft, sem merge nem deploy.

## Onde está o motor
O Coach usa o motor de regras do simulador aposentado (`legacy/site/sim/game.js`, que não é publicado). O build gera `site/coach/rules-engine.js` a partir dele.

O lote 1 fica em `src/site/rules/core-lot1.js`. Ele usa a mesma linguagem de habilidades e o mesmo registro do simulador; o build o acrescenta ao motor. O motor ganhou duas condições pequenas que faltavam:
- `youControlNamed`: "se/enquanto você tem um personagem chamado X em jogo". Usa os nomes da carta, então "A & B" conta como A e como B (CR 5.2.6);
- `opponentHasMoreCardsInHand`: "se um oponente tem mais cartas na mão que você".

## O que conta como "modelada"
Uma carta só é modelada quando **todo** o texto dela está implementado: palavras-chave **e** habilidades nomeadas. Reconhecer Evasive ou Resist no texto não basta.

Exemplo: Mushu - Stealthy Dragon só entrou porque a compra condicional (TIP THE SCALES) também foi implementada. O teste do lote confere que toda habilidade nomeada no texto impresso tem uma implementação com o mesmo nome.

## Auditoria (dados locais)
- **Frequência:** cartas jogadas, que fizeram quest, desafiaram ou usaram habilidade nas partidas Core da conta do dono importadas pelo Coach. Só contagens por carta, sem partidas, adversários nem nomes. A amostra é enviesada pelos decks do dono e pelos adversários que ele encontrou: não é o meta.
- **Textos:** `site/data/cards.json` (`ability_text`).
- **Prioridade:** frequência, mais o efeito sobre lore, desafios, banimento, proteção e recuperação, mais a presença no tabuleiro das partidas J1–J10.

## Lote 1 (11 cartas)

| Carta | O que foi implementado | Por que importa para o Coach |
|---|---|---|
| White Rabbit - Late Again | UNDERDOG; Evasive | 2ª carta mais presente nos tabuleiros J1–J10 |
| Angel - Siren Singer | UNDERDOG; Singer 3 | frequente |
| Vixey - Forest Friend | SHOWIN' UP (custo −1 com Tod); Evasive | frequente; desafios (Evasive) |
| Lilo - Snow Artist | +1 lore com personagem chamado Stitch | **ganho de lore**: o caso J4 |
| Tod - Clever Fox | compra 2, descarta 1 | frequente |
| Gaetan Moliere - Clever Burrower | Evasive; UNEARTH (pode comprar 2 e descartar 2 ao fazer quest) | aparecia nas respostas de J4 |
| Mushu - Stealthy Dragon | Evasive; TIP THE SCALES (compra condicional ao fazer quest) | frequente; desafios (Evasive) |
| Darkwing Duck - Shadowy Superhero | 1 de dano opcional ao entrar | dano e banimento |
| Judy Hopps - Helpful Officer | remove até 2 de dano | **recuperação** |
| Prince Phillip - Vanquisher of Foes | Shift 6; Evasive; bane todos os oponentes danificados | **banimento** e vitória iminente (lore 3) |
| Hamm - Piggy Bank | {e}: o próximo personagem custa 1 a menos | frequente |

## Antes e depois

| Medida | Antes | Depois |
|---|---|---|
| Definições modeladas no motor (3.258) | 704 | 719 |
| Top 30 cartas mais frequentes modeladas | 16 | 21 |
| Top 90 cartas mais frequentes modeladas | 40 | 50 |
| Peso por frequência (top 90) | 45,9% | 62,5% |
| **J1–J10:** cartas em jogo modeladas (486 ocorrências em 83 fins de turno) | 43,6% | **68,5%** |
| **J1–J10:** dúvidas por cobertura do motor (13 ameaças concretas) | 72 | **49** |
| **J1–J10:** dúvidas por falta de informação | 18 | 20 (+2: efeito duradouro não reproduzido, novo aviso) |
| **J1–J10:** vitórias demonstráveis | 0 | 0 |
| **J1–J10:** vereditos | 8 sem defesa encontrada, 1 inconclusivo, 1 respondida, 3 venceu antes, 6 hipotéticas | iguais |

O número de definições modeladas antes (704) conta definições distintas. O "722" citado no #384 somava aplicações do registro e do vanilla, com reimpressões contadas mais de uma vez.

**J4 continua inconclusivo, por outro motivo.** Antes, a resposta com dois desafios dependia de Gaetan Moliere, que não era modelado. Agora Gaetan é modelado, mas Pudge - Controls the Weather (texto não modelado, nunca visto em quest) fica em jogo e tem lore desconhecido. A resposta segue não verificada. É o critério funcionando, não uma regressão.

**Nenhuma vitória demonstrável ainda.** Todos os tabuleiros J1–J10 ainda têm pelo menos uma carta não modelada. As mais presentes estão na lista do lote 2.

## Mudanças no Coach junto com o lote
- **Efeitos "você pode" na busca:** são recusados e não contam como escolha do motor. A busca só olha lore e desafios, e recusar é sempre legal. Sem isso, cada quest de Gaetan ou Mushu marcaria a linha como "depende de uma escolha". Teste R8.
- **Novo aviso, "efeito duradouro não reproduzido":** quando uma carta modelada dispara uma habilidade que deixa um efeito com duração (bônus, palavra-chave, restrição) nos últimos dois turnos, o tabuleiro reconstruído não o contém. A ameaça então não é demonstrável. Teste R7.

## Testes
- `tools/rules-core-lot1.test.mjs` (59 verificações): cada habilidade jogada pelas ações do próprio motor, com o caso positivo e o negativo. Entre eles:
  - UNDERDOG no primeiro turno de quem joga em segundo, e não nos outros casos;
  - Vixey com e sem Tod;
  - Lilo com Stitch, com Lilo & Stitch, e com um Stitch adversário (que não conta);
  - Mushu com mãos maiores, iguais e menores;
  - Phillip banindo só os oponentes danificados;
  - Hamm valendo só para o próximo personagem.

  Também confere, para cada carta, que toda habilidade nomeada no texto impresso foi implementada.
- `tools/threatreview.test.mjs`: 65 verificações. R1 foi ajustado ao novo motivo do J4; R7 e R8 são novos.

## Lote 2 (precisa de primitivas novas no motor)

| Carta | Presença J1–J10 | Falta no motor |
|---|---|---|
| Angela - Night Warrior | 24 | um personagem perder uma habilidade nomeada (ETERNAL NIGHT) |
| Angel - Experiment 624 (2 impressões) | 13 | condição "sem cartas na mão"; descarte como custo |
| Flash - Efficient Clerk (2 impressões) | 16 | perder e não poder ganhar uma palavra-chave (Rush) |
| Mickey Mouse & Minnie Mouse - Adventuring Duo | 12 | Duo Shift; substituição de banimento por tinteiro |
| Mickey Mouse - Detective | 9 | pôr a carta do topo no tinteiro |
| Broadway - Sturdy and Strong | 8 | "não pode preparar" com 3+ cartas na mão |
| Nick Wilde - Toy Drive Officer | 7 | contagem de personagens jogados no turno |
| The Queen - Devious Disguise | — | condição de lore comparado ("oponente tem mais lore") |

## Limites
- O Coach ainda não reproduz habilidades disparadas no tabuleiro reconstruído, só as estáticas. O novo aviso diz quando isso pode importar.
- Ações e canções **não modeladas** jogadas no turno não geram aviso; só as modeladas com efeito duradouro geram.
- A frequência vem dos jogos de uma conta. Quando o Meta Scout estiver ativo, a prioridade dos próximos lotes deve vir dele.
