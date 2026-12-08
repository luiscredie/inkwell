# LigaLorcana sem extensão — opções e rollout seguro (08/12/2026)

## Estado observado

- Última exportação recebida na branch `feature/ligalorcana-review-pipeline`: `2026-12-06T05:42:50.491Z`, snapshot com 2.394 registros.
- Importação automática em 08/12 completou sem erro, mas `changed_cards=0`, `older_or_equal=4210`: publicação não é a causa do atraso.
- Preços TCGplayer via Lorcast são coletados e publicados independentemente; `site/data/prices.json` contém `ligalorcana_last_valid_at` por carta/acabamento, e fallback depois de cinco dias.
- Sem acesso ao Windows/Chrome não é possível saber se a execução está parada, se a autenticação GitHub caiu ou se apareceu um bloqueio.

## Alternativa A — API oficial / feed licenciado (preferida)

Solicitar à LigaLorcana um endpoint autenticado ou arquivo diário contendo ID de edição, número da carta, preço mínimo/médio/máximo para normal/foil, data de referência, limites de uso e licença de publicação. Implementar fetch incremental em GitHub Actions, guardar respostas imutáveis em branch de revisão, validar `edition_id + idcard + num + nome`, histórico e atualizações só por PR protegido. **Não há API pública documentada confirmada até agora.**

## Alternativa B — Playwright na nuvem (experimento, NÃO habilitado)

O repo já tem um scraper independente da extensão, `tools/ligalorcana_price_agent_daily_v5.py`, usando Playwright/BeautifulSoup. Avaliar no GitHub Actions, inicialmente 1 página pública, sem login, sem contornar CAPTCHA ou HTTP 401/403/429. Confirmar acesso, termos/robots e se há permissão para coleta automatizada. Se for viável, dividir 3.000+ cartas em lotes com checkpoint durável e identificação exata, ritmo controlado e limites de custo/execução. Nunca adicionar proxy rotativo, evasão de bloqueios ou paralelismo agressivo. Nada entra em produção sem checks e aprovação.

Limite: ações agendadas podem sofrer atraso; jobs hospedados têm duração limitada; uma atualização de 3.000+ cartas com 8–30 segundos de intervalo pode exigir muitas horas e múltiplas execuções. Prever lock por fonte e concorrência 1. Não publicar lote incompleto como edição completa.

## Alternativa C — fonte BR alternativa, separada

Pesquisar licença e formato de dados de outras marketplaces brasileiras. Preço de anúncio não pode ser rotulado como "preço médio de venda da Liga". Só usar como fonte independente, com nome, atualização, parâmetros de foil e regras de normalização próprias. O fallback TCGplayer/Lorcast atual continua ativo.

## Controles implantados nesta proposta

`tools/ligalorcana_health.py` compara a data real `exported_at` do último snapshot com UTC (24h), valida schema e contagem, sem tocar nos preços. O workflow `ligalorcana-health.yml` pode abrir **um** incidente GitHub ao detectar atraso, não duplica alertas e encerra quando chega coleta nova. Não depende do PC, mas **não substitui** o coletor.

## Próxima versão da extensão (após acesso ao Chrome)

- Indicadores separados: `última carta capturada`, `último checkpoint local`, `último upload GitHub`, `último preço aceito em produção` e motivo da interrupção.
- Watchdog de inatividade e diferenciação `paused`, `stalled`, `upload_pending`, `challenge`, `complete`.
- Outbox de uploads persistente em `chrome.storage.local`, sem perder payload se OAuth expirar ou rede cair; reenvio idempotente por `run_id` e hash.
- Início automático da aba já existente/aba nova; edição vazia explicitamente reconhecida avança, sem jamais publicar preço zero.
- Atualização in-place, mantendo ID e checkpoint. **Não apagar a extensão atual nem recriar armazenamento.**
