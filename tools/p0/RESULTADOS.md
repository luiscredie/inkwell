# Investigador offline — continuação de 78c5988

O entrypoint p0_complete.mts substitui o arquivo homônimo em engine/src/scripts do pacote completo. Compile com esbuild --bundle --platform=node --format=esm. Os candidatos retrospectivos são selecionados no fim do jogo; cada avaliação só recebe a visão anterior à decisão, o pedido, as observações anteriores do jogador e a própria lista. O motor de busca do simulador pontua opções em mundos hipotéticos com até 64 nós e três amostras. São pontuações heurísticas. Não usar como probabilidades de vitória. A lista adversária não é fornecida.

O teste de regressão usa a instrumentação do pacote G4 sobre o legado original. Execute upgrade_evaluator.py sobre o p0_test_hidden.mts instrumentado e compile o resultado em temp/visible-test.mjs. Rode check_invariance.py ENGINE FIXTURES. Foram 12 decisões com pontuações e 72 variantes com a mesma visão, menu e histórico: zero divergências, contra nove na versão anterior.

retrospective.py ORIGINAL OUTPUT gera o entrypoint de auditoria histórica. Compile no mesmo engine/src/scripts e execute com --seed 2 --budget 40. A busca reversa testou sete alternativas até encontrar uma vitória com Quest de Elinor no cenário sintético Emerald/Steel vs Detetives. A conclusão é condicionada ao mundo retrospectivo e ao bot baseline. Os 42 checkpoints anteriores contêm posição inicial da janela e passos posteriores, sem o histórico antes dessa janela. Nenhuma derrota foi classificada como inevitável.

Strength passou de 3/9 para 6/9 prompts reais pareados. Os frames 84 e 103 ainda têm efeitos não suportados; 54 tem Kit Cloudkicker ausente do catálogo. O caso de undo 53/55 agora também tem controle externo no Sparring para o ramo mantido.

No WSL execute uma vez sh tools/p0/connect_wsl.sh para exportar os pares originais e conectar a exportação ao hook diário existente. O script exige a configuração instalada, cria arquivos locais privados em ~/.local/share/inkwell-ai-lab/p0-private-export e só inclui pares novos ou alterados. O manifesto registra os hashes dos originais. Nenhum upload é automático; revise o conteúdo antes de compartilhar. Integração exercitada em diretório temporário, incluindo alterações de conteúdo e segunda instalação.

Homologação competitiva bloqueada: as partidas reais recuperadas não têm identificação confirmada de Lilo/Stitch Songs ou Detetives; falta validar mulligan e resposta adversária nesses matchups. O compilado do PC ainda precisa ser atualizado separadamente.
