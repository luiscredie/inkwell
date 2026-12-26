# Inkwell Mobile: auditoria de código (14/12/2026)

O protótipo Capacitor (PR #325) foi feito em 24/11. Desde então o site mudou bastante, sobretudo o scanner e o contador. Esta auditoria olha o código de hoje da `main` e diz o que isso muda para o app. Ela complementa o diagnóstico B1 em `mobile/README.md`, o de domínios em `docs/mobile-dominios.md` e o de PI em `docs/mobile-pi-lojas.md`.

**Não é teste em aparelho.** O que foi rodado está na seção 1. Tudo o que depende de aparelho está marcado como "a validar".

## 1. O que foi rodado hoje

| Verificação | Resultado |
|---|---|
| `main` de 14/12 integrada na branch `feat/mobile-capacitor` | Sem conflitos |
| `npm run check` (verificações estáticas do projeto) | 26/26 |
| Pacote de release (`build-release.mjs`) | 120 arquivos, 18,8 MB, 21 páginas |
| Telas do app em emulação, site (Pixel 7 e iPhone 13) | 10/10 (2 só se aplicam ao pacote) |
| Telas do app em emulação, pacote de release atrás do servidor tipo Capacitor | 12/12 |
| Build e execução nativa (emulador Android API 34, simulador iOS) | No CI do PR #325 (`mobile-native.yml`) |

## 2. O que mudou no site desde 24/11 e o impacto no app

| Recurso | Como o site faz hoje | No app | Gravidade | O que fazer |
|---|---|---|---|---|
| **Câmera do scanner** | `getUserMedia` com 4032×3024 em 4:3, lanterna por `applyConstraints({ torch })` e modo Suporte (moldura guardada no aparelho) | `getUserMedia` funciona no WKWebView e no WebView do Android, com a permissão nativa (já declarada nos dois). Resolução máxima e lanterna variam por aparelho. | Média | Validar em aparelho: resolução obtida, foco, lanterna. Se a lanterna não responder no WKWebView, usar um plugin de lanterna só no app. |
| **Tela acesa no contador** | Screen Wake Lock e, no iPhone, um vídeo silencioso em loop que só começa depois de um toque (#465 e #467) | O vídeo com som pode disputar o áudio com a música do contador. A trava de tela do navegador depende da versão do WebView. | Média | No app, usar o bloqueio de tela nativo (plugin keep-awake) e desligar o vídeo quando `Capacitor.isNativePlatform()`. É simples e mais confiável que no site. |
| **Músicas do contador e do sampler** | Vídeos do YouTube incorporados (`youtube-nocookie.com`) | No iOS o app limita a navegação aos domínios vinculados (`limitsNavigationsToAppBoundDomains`, só `inkwell.com.br`). Iframes de outro domínio podem não carregar. No pacote de release a origem é `capacitor://localhost`, e o YouTube pode recusar incorporações sem um site de origem. | **Alta** para essa função | Testar no simulador iOS. Se falhar: abrir a música no app do YouTube (link externo) dentro do app, ou incluir `youtube-nocookie.com` nos domínios vinculados (o limite é 10). |
| **Leitor do número da carta (OCR)** | Tesseract baixado de `cdn.jsdelivr.net` na primeira leitura | Precisa de rede na primeira vez. É um terceiro recebendo o IP do aparelho, o que entra no formulário de privacidade das lojas. | Média | Servir o Tesseract e o arquivo de idioma do próprio `inkwell.com.br` (ou dentro do pacote). Resolve privacidade e offline juntos. |
| **Fontes** | Google Fonts em 20 páginas | Mesma questão de privacidade e de rede. Sem rede, as páginas abrem com a fonte do sistema. | Baixa | Servir as fontes do próprio site. Melhora também o site. |
| **Downloads** (faltantes, `.ics` de eventos, "Baixar meus dados", exportações) | `<a download>` com blob em 4 páginas | Não funciona no WebView do Android. No iOS o comportamento varia e precisa ser validado. | Média | No app, salvar com Filesystem e abrir o compartilhamento nativo. Uma função só, usada pelas 4 páginas. |
| **Compartilhar** | `navigator.share` em 6 lugares, com alternativa | Não existe no WebView do Android. | Baixa | Usar o plugin Share no app, na mesma função do item anterior. |
| **Notificações** | Web Push com service worker (`/push/sw.js`) | Não funciona no WKWebView, e no Android depende do WebView. | Média | Push nativo (APNs e FCM). Mexe em banco e segredos: exige aprovação. Até lá o app mostra só as notificações dentro da página. |
| **Service worker do contador** | Cache para abrir o contador sem rede | No iOS, service worker só funciona em domínio vinculado. `inkwell.com.br` está vinculado, então deve funcionar no modo remoto. | Baixa | Validar no simulador: contador abrindo sem rede. |
| **Login por código** | `fetch` para o Supabase | Funciona. | — | Nada. |
| **Passkeys e link mágico** | WebAuthn em `cloud.js` e link para `/entrar` | Dependem dos arquivos de associação ainda não publicados (`docs/mobile-dominios.md`). | Média | Sem mudança desde 24/11. Faltam o Team ID da Apple e a chave de assinatura do Android. |
| **Armazenamento** | 53 chaves no `localStorage`: sessão, coleção pendente, ajustes do scanner e do contador | Persiste nos dois sistemas, mas o iOS pode apagar dados do WebView quando falta espaço. Perder a sessão obriga a entrar de novo. Perder as pendências da coleção perde alterações não enviadas. | Média | Guardar a sessão e a fila de alterações pendentes também no armazenamento nativo (Preferences). O resto pode continuar no `localStorage`. |
| **Vibração** | `navigator.vibrate` (contador e scanner) | Funciona no Android; no iPhone não existe nem no site. | Baixa | Plugin Haptics no app dá vibração também no iPhone. |

## 3. Requisitos das lojas e riscos (situação em 14/12)

| Tema | Situação |
|---|---|
| Exclusão de conta dentro do app | Atende: Perfil → "Excluir minha conta". |
| Política de privacidade e formulários das lojas | A página existe. Os formulários precisam listar: e-mail, coleção, partidas, câmera (processada no aparelho), e os terceiros Supabase, YouTube, jsDelivr e Google Fonts. Os dois últimos somem se os itens da seção 2 forem feitos. |
| Funcionalidade mínima (Apple 4.2) | Risco médio, menor que em 24/11. Scanner de carta, de página e de lote, contador com tela acesa e (depois) push nativo são recursos de app, não um site embrulhado. |
| **Marca e artes de Disney Lorcana** | **Risco alto, sem mudança.** É o que mais pode impedir a publicação. Precisa de decisão do titular e, se for o caso, de contato com a Ravensburger antes de qualquer envio (`docs/mobile-pi-lojas.md`). |
| Contas e taxas | Apple Developer Program e Google Play Console, ambas em nome do titular. |

## 4. Manutenção do projeto mobile

- O Playwright do projeto mobile (1.62) está atrás do da raiz (1.65). Com duas versões, os testes de emulação não acham o WebKit instalado. Alinhar a versão ou usar a da raiz.
- O pacote de release não leva imagens (988 MB) nem preços. Continua sendo a decisão certa: as duas coisas vêm do site.
- O pacote de release (origem `capacitor://localhost`) quebra passkeys, link mágico e provavelmente o YouTube. O modo remoto (abre `inkwell.com.br`) é o caminho para a primeira versão nas lojas; o release embutido fica para quando houver offline de verdade.

## 5. Ordem sugerida

1. **Decisão do titular sobre PI** (marca e artes). Sem ela, nada vai para as lojas, e o resto pode esperar.
2. **Teste em aparelho real:** instalar o APK do CI num Android e, com a conta Apple, rodar pelo TestFlight. Conferir câmera, lanterna, tela acesa, música e login.
3. **Ajustes só para o app** (um PR pequeno, sem mudar o comportamento do site): tela acesa nativa, Filesystem e Share para downloads e compartilhar, Haptics, sessão em Preferences.
4. **Ajustes que também melhoram o site:** servir Tesseract e fontes do próprio domínio.
5. **Push nativo e arquivos de associação** (exigem autorização: banco, segredos e site publicado).
