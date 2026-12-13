# Inkwell AI Lab — plano de execução offline (PMO + revisão técnica)

Data: 2026-12-13. Escopo: somente laboratório; **não alterar Inkwell live**.

## Revisão sênior simulada por IA — decisão: NO-GO para instalação

Esta revisão é uma análise de código feita por IA sob critérios de engenharia sênior, não uma aprovação independente de um engenheiro humano.

**Constatações verificadas no código do PR #309:**
- `strategic_v4_sparring_loss_batch.py` considera `inconclusive` reproduzido como resultado cacheável e reutilizável. Assim, a rotina diária pode relatar 42 revisões da memória e 0 executadas.
- `strategic_v4_sparring_lab.mjs` limita a investigação a 12 ramos, 6 prompts, 8 segundos, dois turnos e adversário `quest-first`. Um inconclusivo não comprova ausência de alternativa.
- A análise sintética não deve ser misturada com logs Observer nem taxa de vitória de partidas completas.
- O diagnóstico experimental do PR #457 reexecuta revisões em cache temporário; não resolve sozinho os limites do algoritmo.

## Arquitetura de operação offline

1. **Instalação/preparação (pode usar internet):** obter código, dependências Node/Python, engine fixado e bases de cartas; validar hashes e versões.
2. **Execução (sem internet):** simular partidas, gerar checkpoints, reexecutar investigações, classificar limites e salvar relatórios em disco.
3. **Persistência:** arquivos atômicos, manifesto com versão/hash/seed, retomada idempotente e logs com rotação.
4. **Sincronização opcional:** fila local; GitHub somente após conexão; nunca bloquear simulação por falta de rede.
5. **Recursos:** inicialmente CPU; limites configuráveis de paralelismo, memória e tempo; GPU opcional e somente se demonstrar ganho.

## Backlog PMO e critérios de aceite

| ID | Prioridade | Entrega | Gate de aceite |
| --- | --- | --- | --- |
| LAB-01 | P0 | Contratos de evidência e taxonomia de inconclusivas | Relatório separa timeout, branch cutoff, prompt cutoff, mismatch, erro e nenhuma alternativa |
| LAB-02 | P0 | Auditoria de cache e reexecução isolada | Cache original preservado; testes de integridade; reexecução identificada |
| LAB-03 | P0 | Dependências offline fixadas | Simulador e cartas funcionam com rede desativada após preparação |
| LAB-04 | P0 | Executor único idempotente | Preflight, descoberta de diretórios, retomada, logs e saída clara sem comandos múltiplos |
| LAB-05 | P1 | Testes de integração e recuperação | Interrupção, dados inválidos, cache incompatível, reinício e falta de rede cobertos |
| LAB-06 | P1 | Avaliação das 42 inconclusivas | 42 casos classificados, com motivo e evidência por caso; não prometer <10 |
| LAB-07 | P1 | Benchmark completo | Seeds pareadas, baseline fixo, ambos os lados, múltiplos decks, IC e regressões |
| LAB-08 | P2 | Sync opcional GitHub | Fila local, retries, sem credenciais em logs e sem dependência de internet |

**Sequência obrigatória:** LAB-01/02/03 → LAB-04/05 → LAB-06 → LAB-07 → LAB-08.

## Limites de autorização

- Não executar treinamento, não modificar produção, não fazer merge automático.
- Não exigir comandos locais do usuário antes de um instalador revisado e testado.
- Resultados locais devem ser identificados como `PC`; GitHub Actions é `CI remoto`; Observer é `evento observado`; benchmark sintético é `cenário controlado`.
- Operação offline **não** significa que o ChatGPT na nuvem possa acessar o PC desconectado. A análise remota depende de sincronização posterior.

## Situação

- LAB-01: especificação criada; implementação pendente.
- LAB-02: protótipo e testes unitários iniciais no PR #457; integração real pendente.
- LAB-03 a LAB-08: pendentes.
- **Gate atual: NO-GO** para instalação e execução de testes no PC.
