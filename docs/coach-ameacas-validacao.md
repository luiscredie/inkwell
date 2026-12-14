# Ameaças de vitória (Coach): validação em partidas reais

Validação pedida pelo Conselho Inkwell (avaliação simulada) antes do merge do #384. Data: 03/12/2026.

## Amostra
10 partidas reais do dono da conta, Core Constructed, encerradas por lore, importadas do duels.ink pelo conversor e lidas só para leitura. Nenhum dado foi alterado. Os registros ficaram fora do repositório: aqui as partidas aparecem como J1–J10, sem IDs nem nomes.

- J1–J7: as 7 derrotas por lore mais recentes (26/11 a 02/12).
- J8–J10: as 3 vitórias mais recentes em que o adversário terminou com 17.

## Método
1. Rodar `review()` em cada partida, com o motor do simulador e o catálogo atuais.
2. Para cada ameaça, refazer à mão o tabuleiro a partir do registro (entradas, quests, desafios com o dano, banimentos) e comparar com o desfecho do turno seguinte.
3. Para cada "havia resposta", conferir à mão a legalidade (alvo exaurido, força contra resistência mais dano anterior, Evasive e Bodyguard) e se a linha bastava.

## Resultado por partida (após as correções)

| Partida | Resultado | Ameaças marcadas | Veredito | Desfecho no turno seguinte | Conferência manual |
|---|---|---|---|---|---|
| J1 | derrota 7–20 | T12 hipotética (16); T14 concreta (20) | T14: nenhuma defesa encontrada | venceu (20) | ok: ameaça real. Duas cartas suas sem texto modelado; a página avisa |
| J2 | derrota 8–20 | T17 hipotética (16); T19 concreta (24) | T19: nenhuma defesa encontrada | venceu (20) | ok |
| J3 | derrota 10–20 | T14 hipotética (17); T16 concreta (23); T18 concreta (24) | nenhuma defesa encontrada | T16: chegou a 19 (atacou em vez de fazer quest); T18: venceu | ok: em T16 a ameaça era real e o adversário escolheu desafiar |
| J4 | derrota 2–20 | T10 concreta (20) | **inconclusivo** | venceu (20) | **falso positivo corrigido** (abaixo) |
| J5 | derrota 17–20 | T18 hipotética (18); T20 concreta (25) | nenhuma defesa encontrada | venceu (20) | ok |
| J6 | derrota 12–21 | T14 concreta (20; até 25); T16 concreta (23; até 33) | nenhuma defesa encontrada | T14: chegou a 18; T16: venceu | ok após correção: uma cópia com 8 de dano e sem banimento registrado contava 5 de lore; agora é "provavelmente banida" e só entra na estimativa alta |
| J7 | derrota 11–20 | T19 concreta (23) | nenhuma defesa encontrada | venceu (20) | ok após correção: Demona tinha dano somado igual à resistência mas fez quest depois (o registro não mostra a remoção do dano); agora volta a contar, com estado incerto. Só Elinor podia agir, e precisava tirar 4 de lore |
| J8 | vitória 20–17 | T15 concreta (25) | venceu antes | — | ok |
| J9 | vitória 20–17 | T13 hipotética (16); T15 concreta (21); T17 concreta (20) | T15 respondida; T17 venceu antes | T15: ficou em 17 | ok |
| J10 | vitória 21–17 | T11 hipotética (19); T13 concreta (29) | venceu antes | — | ok |

Os números entre parênteses são o lore alcançável pelo adversário: estimativa baixa e, quando diferente, a alta.

## Resumo
- **Derrotas por lore:** nas 7, a ameaça foi marcada no seu último turno antes da vitória do adversário. Nenhum caso "fora do tabuleiro".
- **Ameaças marcadas que não viraram vitória:** 2 (J3 T16 e J6 T14). Nas duas, o tabuleiro reconstruído confere com o registro, e o adversário preferiu desafiar a fazer quest.
- **Falsos positivos encontrados:** 3, todos corrigidos. J4: "havia resposta" que não bastava. J6: personagem banido contado. J7: personagem vivo descontado.
- **Vitória demonstrável:** nenhuma. Em todas as partidas havia em jogo cartas com texto não modelado pelo motor, que hoje modela 722 de 3.258 definições.
- **"Havia resposta":** 1 caso antes da correção, 0 depois. O caso era falso positivo; agora é inconclusivo.

### Origem das dúvidas nas ameaças concretas

| Partida e turno | Cobertura do motor | Falta de informação |
|---|---|---|
| J1 T14 | 5 | 0 |
| J2 T19 | 8 | 2 |
| J3 T16 | 5 | 2 |
| J3 T18 | 4 | 4 |
| J4 T10 | 2 | 0 |
| J5 T20 | 5 | 1 |
| J6 T14 | 5 | 2 |
| J6 T16 | 5 | 3 |
| J7 T19 | 2 | 2 |

Cobertura conta cartas sem texto modelado. Falta de informação conta estado incerto, eventos ausentes e banimentos implícitos. A página mostra essa separação em toda ameaça concreta.

## Falso positivo encontrado (J4, turno 10) e correções
- **Antes:** "havia resposta". A linha era um desafio só (Woolter & Jesse em Lilo & Stitch), e o motor dizia que o adversário ficaria com 19.
- **Conferência manual:** o desafio é legal e bane (força 4, Lilo & Stitch com 2 de dano do Shift, resistência 5). Mas o adversário ficaria com **20**, não 19: *Lilo - Snow Artist* tem lore impresso 1 e foi vista fazendo quest por **2**. O motor não modela o texto dela.
- **Correção:**
  - o lore alcançável passa a ter duas estimativas. A **baixa** (impressa e modelada, sem as cartas provavelmente banidas) mede a ameaça. A **alta** (o maior lore visto em quest e as cartas provavelmente banidas) é a que uma resposta precisa vencer;
  - uma resposta só é "verificada" se as cartas dela forem modeladas, se não depender de escolha do motor e se nenhum personagem do adversário que fica em jogo tiver lore desconhecido (texto não modelado e nunca visto em quest).
- **Agora:** inconclusivo. A linha com dois desafios (Woolter & Jesse em Lilo & Stitch e Gaetan Moliere em Lilo) deixaria o adversário com 18 e é legal na conferência manual. Mas o texto de Gaetan Moliere não é modelado, então a página não a chama de verificada.
- **Outras correções da validação:**
  - personagem com dano igual ou maior que a resistência e sem banimento no registro sai da estimativa baixa e fica na alta, com o aviso (J6);
  - se esse personagem age depois (quest, desafio, canto, habilidade), ele está vivo: volta a contar, com estado incerto. A cópia "provavelmente banida" é a última escolhida quando o registro não diz qual cópia agiu (J7);
  - o veredito sem linha passou a ser "Nenhuma defesa encontrada entre as ações analisadas (quests e desafios dos seus personagens em jogo). Não é tratado como erro de decisão." Quando algum personagem seu não é modelado, a página também diz que pode haver outras opções.
- **Testes de regressão:** R1–R6 em `tools/threatreview.test.mjs`. R1 reproduz J4 só com IDs de cartas; R2 e R6 cobrem J6 e J7.

## Limites que permanecem
- A busca não usa cartas da mão, porque o registro não as contém. Também não usa habilidades ativadas, Move nem Boost.
- Dez partidas validam o comportamento, não uma taxa de acerto.
- O corte de 4 de lore para o risco hipotético segue sem calibração.

## Pendências
- **Validação autenticada no site real (aberta em 03/12/2026).** O #384 foi publicado no commit `2a7dfbe` (deploy 47186799442). O motor e a página publicados são idênticos à main byte a byte. Falta abrir J4, J9 e J1 logado e conferir nas requisições de rede que nada é gravado. A página de Jogos exige login, que depende de um código enviado ao e-mail do dono. A pendência não bloqueia o desenvolvimento.
- **Lote Core 1 (`docs/coach-cobertura-core.md`).** J4 continua inconclusivo, agora porque o lore de Pudge - Controls the Weather é desconhecido; antes era porque Gaetan Moliere não era modelado.
