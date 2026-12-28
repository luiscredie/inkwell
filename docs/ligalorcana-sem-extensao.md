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

## Triagem ativa executada — 08/12/2026 (GitHub CI + CheckHost)

**Rodada concluída:** 12:58:38 UTC (09:58 Brasília). GET público somente na home da LigaLorcana.

| Nó de medição | Região | ASN informado pelo CheckHost | Código |
|---|---|---|---|
| br1 | São Paulo | AS268581 (QNAX) | **403 Forbidden** |
| br2 | Osasco/SP | AS208690 (JeskeSolutions/JSK Cloud) | **200 OK** |
| us4 | Miami | AS26141 | **403 Forbidden** |
| de1 | Nuremberg | AS24940 | **403 Forbidden** |

Relatório público: https://check-host.net/check-report/5de0c324k82

Execução no GitHub (sem coleta de preços): https://github.com/luiscredie/inkwell/actions/runs/48065100769

**Candidato preferencial agora: JeskeSolutions/HypeHost.** A rede AS208690 aparece como própria da JeskeSolutions em https://jeske.sh/ e a marca HypeHost oferece VPS Xeon em São Paulo 2 GB RAM/1 vCPU/25 GB a **R$ 39/mês** (ou 4 GB/2 vCPU a **R$ 59/mês**), preços de tabela em 08/12/2026 em https://hypehost.com.br/pricing. Note que o IP do nó de monitoramento não é o IP da futura VPS; um HTTP 200 por nó **não homologa** rede inteira, acesso a páginas de cartas, corpo correto, estabilidade ou autorização para scraping. Não contratar sem confirmar ASN da VPS/egress e uma prova de acesso permitida.

**Tentativa adicional:** em 13:00 UTC para a home e uma página pública de listagem (view=cards/search, LOR14), por nós brasileiros. **Inconclusiva**, porque o serviço de medição CheckHost respondeu HTTP **429 Too Many Requests** antes de iniciar as medições. Isso **não é** evidência de 429 da LigaLorcana. Respeitar o rate limit, não insistir. Execução: https://github.com/luiscredie/inkwell/actions/runs/48065336070. O workflow de triagem agora é **manual**, sem execução automática por PR.

### Próxima decisão

1. Solicitar à HypeHost confirmação de que uma VPS em São Paulo terá saída via AS208690, com IPv4 fixo e preço mensal, e se oferece teste reembolsável/curto. O nó br2 foi identificado como AS208690, mas não há garantia de que os clientes compartilhem a mesma rota.
2. Obter permissão aplicável ao acesso automatizado às páginas públicas; a Liga já negou **API**, o que não equivale a uma autorização para scraping.
3. Validar uma requisição de página pública de cartas na VPS real antes de instalar Python. Se houver 401/403/429 ou desafio, interromper e usar fonte alternativa, não contornar bloqueios.
4. Só então avaliar o coletor v5 Python/Playwright, respeitando controles de taxa, checkpoints e PR protegido.

**Resultado até aqui:** 1 de 4 nós públicos com 200 na home, mas **0 VPS homologadas** e **0 páginas de cartas verificadas**.


## Cloudflare/WAF — verificação real em 08/12/2026 10:05 BRT

Foi executado um único GET da home via GitHub Actions, sem cookies, sem login, sem reexecução e sem simulação de navegador, apenas para classificar o bloqueio. Resultado:

- HTTP **403 Forbidden**
- **server: cloudflare**
- **cf-ray: a66bfbac883b7f60-IAD**
- **content-type: text/plain; charset=UTF-8**
- sem cabeçalho cf-mitigated: challenge
- sem HTML de desafio detectado nos primeiros 16 KiB

Log verificável: https://github.com/luiscredie/inkwell/actions/runs/48066305977

**Conclusão:** Cloudflare está no caminho HTTP. Os dados não provam qual regra causou o 403, pois Cloudflare também pode encaminhar um 403 da origem. Não há evidência de desafio intersticial/CAPTCHA no GET observado. O HTTP 200 de Osasco na home não comprova acesso contínuo, nem acesso a listagens e cartas. Página de listagem não foi medida porque CheckHost retornou 429 na segunda tentativa (limite do próprio verificador).

**Risco contratual adicional:** HypeHost afirma que rotinas agressivas de web scraping em rede compartilhada sem acordo prévio podem ser moderadas/suspensas: https://ajuda.hypehost.com.br/pt-BR/articles/15258254-o-trafego-dos-planos-e-ilimitado. Consultar previamente o provedor e o site sobre uso permitido; não tentar driblar proteção do Cloudflare com proxies, rotação de IP ou camuflagem de cliente.

### Critérios obrigatórios antes de contratar VPS

1. Provedor confirma por escrito o IPv4 e ASN de saída da VPS, condições de teste e se a coleta planejada respeita sua política de rede.
2. Permissão de acesso automatizado ao site e limites de uso esclarecidos (negativa da API não equivale à permissão de scraping).
3. Requisição HTTP pontual na **VPS real** recebe conteúdo válido de uma página pública de cartas, não bloqueio ou desafio.
4. Verificar retorno com autorização em datas distintas, taxa modesta e parada imediata no primeiro 401/403/429.
5. Se não atender esses critérios, **não migrar** o coletor; manter fallback TCGplayer e diagnosticar coleta local existente.

Workflow de fingerprint agora apenas manual: .github/workflows/ligalorcana-cf-fingerprint.yml.
