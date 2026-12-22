# LigaLorcana — integração na extensão Chrome (rascunho seguro)

**Não é uma atualização instalável da extensão.** O código original da extensão Chrome v0.8.13 não está versionado neste repositório; este módulo é uma proposta de integração, sem alterar a extensão instalada, a coleta existente ou a produção.

## Requisitos

1. Adicionar permissão `tabs` e `host_permissions: ["https://www.ligalorcana.com.br/*"]` no manifest da extensão atual, se ausentes.
2. No botão **Iniciar**, chamar `openOrReuseLigaTab(chrome)` e `waitForTabComplete(chrome, tab.id)`; na sequência acionar o **coletor atual** para aquela aba, sem criar segunda sessão, e preservar as funcionalidades Pausar/Retomar/Backup.
3. O content script atual deve emitir observações reais: documento pronto, loading, erro/CAPTCHA, contagem de **cartas** (não ofertas), e indicador explícito de resultado vazio visível na página. Inspecionar seletores atuais do site; não inferir vazio apenas de 0 elementos.
4. Recolher **duas observações independentes** após estabilização da página. Se `decideEditionAction([a,b]) === "skip_empty"`, registrar `skipped_empty`, salvar checkpoint e ir para a próxima edição da lista. Não apagar os preços anteriores nem marcar cartas como sem oferta.
5. `retry` exige tentativas limitadas/backoff. Na falha persistente, registrar `blocked` e alertar; não pular silenciosamente e não marcar como concluída.
6. Em `collect`, conferir que valores foram realmente extraídos, validados e persistidos. Mostrar contador de **cartas com preço salvo**, coletadas sem oferta e erros. Não confundir página sem ofertas com edição sem cartas.
7. Não usar `LOR15` como exceção hardcoded: o mesmo comportamento deve valer para qualquer edição futura vazia.

## Testes do módulo
`node --test tools/ligalorcana-extension-patch/liga-extension-helpers.test.mjs`

**Pendência de integração:** obter a pasta ou ZIP com `manifest.json` e os scripts da versão efetivamente instalada, conectar os hooks e validar em Chrome com a coleção 15. Não fazer merge/deploy até testes completos.
