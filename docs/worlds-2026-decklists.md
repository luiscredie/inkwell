# Mundial 2026 — decklists Core: auditoria e metagame

Arquivos: `tools/worlds-2026/decklists_transcricao.json` (entrada, como recebida), `decklists.py` (validador),
`decklists.json` / `decklists.csv` (saída), `decklists_auditoria.md` (pendências e correções), testes em
`tools/test_worlds_2026_decklists.py`.

## A. Fontes (consultadas em 04/12/2026)

Cadeia encontrada, da origem à reprodução:

1. **Coleta oficial — Play Hub (evento 1294131).** A configuração do evento registra `decklist_status: PUBLISHED` e
   `decklists_on_spicerack: true`: as listas foram entregues pelo sistema do Play Hub (Spicerack). A página pública do
   evento não as mostra, e o Spicerack não abriu. Status: confirmado como metadado; conteúdo não acessível.
2. **Primeira publicação aberta — InkDecks**, três páginas do evento "@ Fanfinity" (Core 364486, Infinity 364485,
   Super Sealed 364484), 38 listas cada, data 04/12/26, organizador Fanfinity. A página Core bate com a transcrição em
   jogadores (inclusive `MTM-Baoxsb`) e na distribuição de tintas (11 Amber/Emerald, 10 Amber/Sapphire, 6 Emerald/Ruby,
   5 Amber/Steel, 4 Emerald/Steel, 1 Amethyst/Emerald, 1 Amethyst/Steel); a ordem dos dois carrosséis acompanha a ordem da
   página. As páginas de cada lista foram bloqueadas pelo Cloudflare e os termos do InkDecks restringem reuso: as cartas
   não foram conferidas lá nem coletadas.
3. **Reprodução — carrosséis em redes sociais**, de onde vieram as 38 capturas.

Não é fonte das listas: Unity League (`/decklists/events/53993/`, 0 listas públicas, prazo 04/12 08:00 HST) e o guia do
@illumineercarioca, que credita conteúdo e imagens a @onemorelore.au e não traz listas.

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
