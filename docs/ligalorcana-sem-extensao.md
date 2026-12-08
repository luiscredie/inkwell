# LigaLorcana sem extensão — opções e rollout seguro (08/12/2026)

## Estado observado

- Última exportação recebida na branch `feature/ligalorcana-review-pipeline`: `2026-12-06T05:42:50.491Z`, snapshot com 2.394 registros.
- Importação automática em 08/12 completou sem erro, mas `changed_cards=0`, `older_or_equal=4210`: publicação não é a causa do atraso.
- Preços TCGplayer via Lorcast são coletados e publicados independentemente; `site/data/prices.json` contém `ligalorcana_last_valid_at` por carta/acabamento, e fallback depois de cinco dias.
- Sem acesso ao Windows/Chrome não é possível saber se a execução está parada, se a autenticação GitHub caiu ou se apareceu um bloqueio.

## API oficial negada

O usuário confirmou em 08/12/2026 que a LigaLorcana **negou acesso à API**. Não planejar integração oficial como alternativa viável sem uma nova autorização. A negativa não implica automaticamente permissão para scraping: confirmar condições de uso e respeitar bloqueios HTTP/CAPTCHA.

## Prova de acesso à hospedagem — obrigatória antes de Python

Já existe evidência objetiva de **HTTP 403** em infraestrutura hospedada do GitHub, portanto não gastar recursos preparando um coletor no GitHub Actions antes de resolver acesso permitido:

- Linux Chromium, execução 43971931590 em 16/11/2026: `DOCUMENT_STATUS: 403`, `ACCESS_DENIED` (job 133666009589).
- Windows Invoke-WebRequest, mesma execução: `WINDOWS_STATUS: 403`, `Forbidden` (job 133666010433).
- Também falhou o teste Linux anterior 43971530659 (`DOCUMENT_STATUS: 403`).
- Log: https://github.com/luiscredie/inkwell/actions/runs/43971931590

**Nenhum dos VPS abaixo foi comprovado como acessível.** Uma VM em São Paulo não garante disponibilidade: controles podem considerar ASN/IP e regras do site, não só localização.

### Hospedagens candidatas em São Paulo (levantamento 08/12/2026)

| Opção | Custo de referência | Evidência de hospedagem | Acesso à Liga |
|---|---|---|---|
| Akamai/Linode Nanode São Paulo | US$ 7/mês, 1 GB (plano 2 GB a confirmar) | região br-gru, página regional da Akamai | Não testado |
| Vultr Cloud Compute São Paulo | US$ 7,50/mês 1 GB; 2 GB ~US$ 15/mês (valores variam) | região São Paulo operacional | Não testado |
| Oracle OCI Brasil East | Always Free se a tenancy foi criada com região home Brasil e houver capacidade; ARM A1 2 OCPU/12 GB somados | região sa-saopaulo-1 | Não testado |
| AWS EC2 sa-east-1 | t4g.small (2 GiB) ~US$ 21/mês somente instância, + armazenamento/rede | região São Paulo | Não testado |
| Google Cloud Run southamerica-east1 | tarifação por uso; estimar com calculadora antes de criar | região São Paulo | Não testado |
| Mini servidor próprio em conexão doméstica | equipamento+energia e conectividade | rede local permitiu coleta histórica no Chrome | Não testado sem extensão; não presume autorização para automação |

Fontes: https://www.akamai.com/pt/cloud/pricing/sao-paulo ; https://www.akamai.com/why-akamai/global-infrastructure/availability ; https://status.vultr.com/ ; https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm ; https://vmprices.com/aws/sa-east-1/ ; https://docs.cloud.google.com/run/docs/locations.

**Método do primeiro teste, quando houver uma conta autorizada:** um único GET sem autenticação na página pública, registrar status HTTP, DNS, IP/ASN de saída, resposta, região e UTC; se HTTP 401/403/429, parar e buscar autorização/alternativa de fonte, sem proxy ou bypass. Não contratar ou iniciar scraping em massa antes deste teste e da revisão das condições do site.

## Coleta sem extensão — fase posterior, NÃO habilitada

O repo já tem um scraper independente da extensão, `tools/ligalorcana_price_agent_daily_v5.py`, usando Playwright/BeautifulSoup. **Não executar no GitHub Actions**: o ambiente foi bloqueado com HTTP 403 em Linux e Windows. Primeiro comprovar acesso *permitido* em outro host; só depois estudar a execução Python. Confirmar termos/robots e se há permissão para coleta automatizada. Se for viável, dividir 3.000+ cartas em lotes com checkpoint durável e identificação exata, ritmo controlado e limites de custo/execução. Nunca adicionar proxy rotativo, evasão de bloqueios ou paralelismo agressivo. Nada entra em produção sem checks e aprovação.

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
