# Mundial 2026 — decklists Core: auditoria e metagame

Arquivos: `tools/worlds-2026/decklists_transcricao.json` (entrada, como recebida), `decklists.py` (validador),
`decklists.json` / `decklists.csv` (saída), `decklists_auditoria.md` (pendências e correções), testes em
`tools/test_worlds_2026_decklists.py`.

## A. Fontes (consultadas em 04/12/2026)

| Fonte | Tipo | O que mostra | Status |
|---|---|---|---|
| Transcrição do usuário (38 capturas) | dado de trabalho | 38 listas completas | base atual, **não oficial** |
| lorcana.unityleague.gg/decklists/events/53993/ | plataforma de inscrição de listas do evento (organizador Fanfinity) | 0 listas públicas; prazo 04/12 08:00 HST; rodapé proíbe reprodução sem consentimento | primária provável, **sem listas visíveis** |
| tcg.ravensburgerplay.com (evento 1294131) | oficial | `decklist_status: PUBLISHED`, mas listas não expostas ao público | sem listas acessíveis |
| inkdecks.com (torneios 364484/85/86: Super Sealed, Infinity, Core) | terceiros | páginas do Mundial com listas por jogador | **existe**; usada só como referência (termos restringem reuso; sem coleta) |

Fonte primária das 38 listas: **não localizada**. Nada foi atribuído a outra origem.
Conferência parcial por metadados (resultado de busca do InkDecks, sem abrir as listas): 8 jogadores aparecem com as
mesmas tintas da transcrição (HAYAO, CarlGoBoom, ShanersEdict, RHS_Zan Syed, MoleStar e Ed em Sapphire/Amber;
[LF] Clement Fusade em Ruby/Emerald; Frank Karsten em Steel/Amber). Isso confirma tintas, não cartas.

## B. Validação linha a linha

- 38 listas, 2.280 exemplares, todas com 60 cartas; nenhuma linha somada ou omitida (teste compara linha a linha).
- Todas as cartas resolvidas no catálogo do Inkwell, com ID, legais no Core (coleções 9–14) e na tinta do deck; ≤ 4 cópias.
- Normalizações tipográficas: hífen Unicode (`Alan‑A‑Dale`, `Good‑Natured`), aspas tipográficas, maiúsculas.
- Correção com evidência (1): `Stegmut - Clumsy Dinosaur` → `Stegmutt - Clumsy Dinosaur` (2 listas). Não existe "Stegmut" no catálogo.
- Jogador com identificação provável (1): `MTM-Booxsb` → `MTM-Baoxsb` (1 caractere; única correspondência no roster).
- Cobertura: 38/38 jogadores do roster oficial com exatamente uma lista Core.
- Nacionalidade: nenhuma informada (o Play Hub não publica; nada deduzido).

## D. Metagame observado (38 listas, composição — não resultados)

Detectives 10 · Leviathan 6 · Lilo & Stitch 5 · Evasives 4 · Circle of Life 4 · Elinor/Aggro 4 · Max Goof/Songs 3 ·
Retro Evolution 1 · Purple Steel 1. Os nomes de arquétipo são rótulos de trabalho.

Listas idênticas carta a carta: Frank Karsten = Fungus = PandemoniumHeart = Juancho Morales (Lilo & Stitch);
CharlesWang = vVonderland; TT_Cav0 = Saddler_hs; IHT_Alessandro Danesi = IHT_Michele_Carretta; MoleStar = CarlGoBoom;
s4iler = [OSA] Moluk.

## E/F. Arquétipos prioritários (observado)

**Detectives (10, Amber/Sapphire)** — 12 cartas em todas as listas (5 Judy Hopps, 2 Nick Wilde, Elisa Maza, Gaston,
Higgins, Fangmeyer, Besties, Assemble!). Semelhança média 81%; a dupla mais distante é Ed × Attackfortwo (68%).
Flex mais comum: Judy Hopps – On the Case (9), Grandmother Willow (8), Mowgli (8), Belle (7). Curva concentrada em
custo 2 e 4; 43–47 cartas com tinta.

**Evasives (4, Emerald/Steel)** — 11 cartas em todas as listas (Angel – Experiment 624, Angela, Broadway, Elinor,
Flash, Max Goof – Rebellious Teen, Strength of a Raging Fire, Tod – All Alone, Ursula – Deceiver, Vixey, White Rabbit).
Semelhança média 79%. Curva com pico em custo 3 (22–25 cartas); 48–52 cartas com tinta.

**Circle of Life (4, Amber/Emerald)** — 14 cartas em todas as listas; semelhança média 90% (o mais homogêneo dos
arquétipos com mais de 3 listas). Nenhuma carta de custo 1; pico em custo 3.

Comparação com o Emerald/Steel do usuário e planos de mulligan: **aguardam a lista do usuário**. Sem resultados do Mundial,
não há win rate nem matchup observado; qualquer recomendação até lá é hipótese de teste, não dado.

## Restrições de uso

- Listas exibidas com o selo "transcrição, não publicação oficial".
- Não alimentar Meta Scout nem treinamento de IA com estas listas até haver fonte autorizada.
- A lista não prova resultado nem classificação; Super Sealed e Infinity não estão incluídos.
