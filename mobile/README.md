# Inkwell Mobile (experimental)

Apps Android e iOS feitos com **Capacitor 8**, que abrem o site do Inkwell (`https://inkwell.com.br`) dentro de um app nativo. O site continua sendo o produto principal e nada aqui altera a versão publicada.

Status: **protótipo técnico em PR draft** (aprovado pelo Conselho em 24/11 como protótipo, não como arquitetura de publicação). Os apps **compilam e rodam no CI**: Android num emulador e iOS no simulador. **Nenhum teste em aparelho real.**

## Como usar

```bash
cd mobile
npm ci
npm run check          # verificações estáticas (sem SDK): 25 itens
npx cap sync           # copia www/ e configura os projetos nativos
npm run android        # abre no Android Studio (precisa do Android SDK)
npm run ios            # abre no Xcode (precisa de macOS)
```

`playwright.webview.config.mjs` + `webview-smoke.spec.mjs` testam as telas que o app mostra em emulação de celular (Chromium/Android e WebKit/iPhone). Isso testa o conteúdo web, não o app nativo.

## Dev e release

| Alvo | `INKWELL_TARGET` | O app abre | Para quê |
|---|---|---|---|
| dev (padrão) | não definido ou `dev` | o site publicado (`https://inkwell.com.br/feed/`) | Desenvolvimento. **Nunca para as lojas.** |
| release | `release` | a própria cópia do site, gerada por `node build-release.mjs` (17,4 MB) | Base da versão de publicação. |

O pacote de release:
- **Embarca:** o código das páginas e o catálogo (cartas, textos, legalidade, arquétipos, índice do scanner).
- **Não embarca:** as imagens das cartas (988 MB) nem os preços, que mudam todo dia. Ambos vêm de `inkwell.com.br`; sem rede, as páginas abrem sem preço.
- **Reescreve nas cópias** (`src/site` e `site/` não mudam):
  - endereços de imagens e preços;
  - os links de página `../colecao/` → `../colecao/index.html`, porque o servidor local do Capacitor não tem índice de pasta e devolvia a página inicial, prendendo o app em "Abrir o Inkwell" (visto no emulador).
- **Testar no navegador como o app carrega:** `node build-release.mjs && node capserve.mjs 8091`, depois `INKWELL_BUNDLE=1 INKWELL_URL=http://localhost:8091/ npx playwright test -c playwright.webview.config.mjs`.

```bash
node build-release.mjs && INKWELL_TARGET=release npx cap sync   # projetos nativos no alvo release
```

## Builds nativos (CI: `.github/workflows/mobile-native.yml`)

A cada PR que mexe em `mobile/`, os dois alvos são compilados e executados:
- **Android:** APK de debug, instalado num emulador API 34. Abre o app online e sem conexão, lê o texto da tela e faz print.
- **iOS:** compilado no Xcode para o simulador, instalado e aberto, com print.

O APK e as capturas ficam nos artefatos do job. Emulador e simulador **não são aparelhos reais**.

Primeira execução (24/11, alvo dev):
- **Android:** `BUILD SUCCESSFUL`; APK de 5,2 MB (targetSdk 36, minSdk 24); o app abriu e mostrou "Seu lugar no mundo de Lorcana."; sem rede, mostrou "Sem conexão".
- **iOS:** `BUILD SUCCEEDED` (Xcode 16.4); o app abriu no simulador iPhone 17 Pro com a página carregada.

Execução de 24/11 com as correções (commit f377c0b), **as 4 combinações passaram**:

| | Compilação | Online | Sem conexão |
|---|---|---|---|
| Android dev | APK 5,2 MB | página do Inkwell | tela "Sem conexão" (com estilo) |
| Android release | APK 11,4 MB (com o pacote embarcado) | página do Inkwell | **abre normalmente** (páginas no aparelho) |
| iOS dev | Xcode 16.4, simulador | página do Inkwell | não testado (o simulador não desliga a rede pelo script) |
| iOS release | Xcode 16.4, simulador | página do Inkwell, a partir da cópia embarcada | não testado |

Evidência: `docs/evidencias/mobile/nativo-dev-release-2026-11-24.jpg`.

Dois bugs que só apareceram na execução nativa, ambos já corrigidos:
1. A página "Sem conexão" saía sem estilo, porque seus arquivos eram pedidos ao site fora do ar; agora ela é autocontida.
2. O release ficava preso na página inicial (índice de pasta, acima).

## Estrutura

| Arquivo | O que é |
|---|---|
| `capacitor.config.ts` | `appId br.com.inkwell.app`. Alvos dev e release (acima). No dev, só o Inkwell e o Supabase navegam dentro do app; os outros links vão para o navegador; sem conexão, mostra `www/offline.html` (autocontida). |
| `build-release.mjs`, `capserve.mjs` | Pacote de release e um servidor que imita o do Capacitor para testá-lo no navegador. |
| `native-run-android.sh`, `native-run-ios.sh` | Execução no emulador e no simulador (CI). |
| `www/` | Página "Sem conexão" (com "Tentar de novo") e uma página de entrada que só redireciona. |
| `android/` | Projeto Gradle gerado pela CLI, com: permissão de câmera (Escanear, sem exigir câmera para instalar); `allowBackup=false` e regras que mantêm a sessão fora de backups; links `https://inkwell.com.br` abrindo o app; ícones e splash do Inkwell. |
| `ios/` | Projeto Xcode gerado pela CLI (Swift Package Manager, sem CocoaPods), com texto de uso da câmera, `inkwell.com.br` como domínio vinculado (WKAppBoundDomains), ícone e splash. |
| `check.mjs` | Verificações estáticas, rodadas no CI pelo workflow `mobile.yml`. |

## B1: diagnóstico técnico

### Arquitetura atual e encaixe no Capacitor
- O site é estático, com várias páginas geradas em `site/`. Fala com o Supabase só por `fetch` (`src/site/cloud.js`) e guarda a sessão em `localStorage`. Não há framework nem build de JS. É o melhor caso para o Capacitor: **nada precisa ser reescrito.**
- Há duas formas de entregar o conteúdo:

| Opção | Vantagens | Riscos | Uso |
|---|---|---|---|
| **Remoto** (`server.url` = site publicado) | 100% do código compartilhado; atualização imediata; mesmo domínio para link mágico e passkeys; app pequeno. | Sem offline. A Apple pode ver como "site embrulhado" (diretriz 4.2). | **Base experimental (agora).** |
| **Embutido** (o site copiado no app) | Abre offline; mais "nativo". | O site tem 1,1 GB (988 MB são imagens): seria preciso embutir só o código e carregar imagens e dados da rede. A origem `capacitor://localhost` quebra passkeys e o link mágico. Versões do app ficam presas à loja. | Avaliar depois, junto com o offline. |

### Adaptações por função

| Função | Situação no app | O que falta |
|---|---|---|
| Inicialização e navegação | Abre `/feed/`. As barras superior e inferior já tratam a área segura. Teste de fumaça: 10/10. | Botão "voltar" do Android (plugin `@capacitor/app`, já instalado) ligado ao histórico. Splash definitivo. |
| Câmera e Escanear (atual e 2.0) | `getUserMedia` funciona no WKWebView (iOS 14.3+) com o texto de uso e num domínio vinculado. No Android, o Capacitor pede a permissão em tempo de uso. | Validar em aparelho: foco contínuo, lanterna e a resolução pedida (3840×2160). O OCR baixa o Tesseract de um CDN, o que conta para privacidade e para o uso offline. |
| Login por código (e-mail) | Funciona como no site (só `fetch`). | Nada. |
| Link mágico | O link abre `inkwell.com.br/entrar`. Com o intent filter, o Android oferece o app. | Publicar `/.well-known/assetlinks.json` (Android) e `apple-app-site-association` (iOS), mais o entitlement "Associated Domains". **Isso muda o site publicado e exige autorização.** |
| Passkeys | O relying party é `inkwell.com.br`, o mesmo domínio carregado pelo app. | iOS: entitlement `webcredentials:inkwell.com.br` e o arquivo AASA. Android: o WebView precisa da API de autenticação web (androidx.webkit) e do `assetlinks.json`. **A validar em aparelho.** Até lá, o login por código cobre tudo. |
| Compartilhar | O site usa `navigator.share` com alternativa. | Usar `@capacitor/share` no app (o WebView do Android não tem `navigator.share`; o compartilhamento de imagens de deck usa `files`). |
| Baixar arquivos (lista de faltantes, `.ics` de eventos, "Baixar meus dados") | São feitos com `blob` + `<a download>`, que não funciona no WebView do Android. | No app: Filesystem + Share. É uma pequena mudança no site, detectando `Capacitor.isNativePlatform()`. |
| Notificações | O site usa Web Push (`/push/sw.js`), que não funciona no WKWebView. | `@capacitor/push-notifications` com APNs/FCM e o envio pelo servidor. **Mexe em banco e segredos: exige aprovação.** |
| Armazenamento | `localStorage` persiste nos dois sistemas. O backup da sessão está desligado no Android. | Avaliar `@capacitor/preferences` para a sessão se o iOS limpar dados do WebView. |
| Offline e sincronização | Nenhum hoje. A página "Sem conexão" evita tela branca. | Fase 2: cache do catálogo e do índice do scanner (~34 MB em `data/`) e uma fila local das alterações de coleção (o site já agrupa alterações em `pending`/`flush`), com regras de conflito. Requer projeto próprio. |

### Lojas, privacidade e riscos

| Tema | Situação |
|---|---|
| Exclusão de conta dentro do app (Apple 5.1.1(v), Google Play) | **Atende:** Perfil → "Excluir minha conta". |
| Política de privacidade | `/privacidade/` existe. É preciso preencher o "Privacy Nutrition Label" (Apple) e o "Data safety" (Google): e-mail, coleção, jogos, câmera (processada no aparelho). |
| Sign in with Apple (4.8) | **Não exigido:** não há login social (só e-mail e passkeys). |
| Funcionalidade mínima (Apple 4.2) | **Risco médio:** app que só embrulha o site pode ser recusado. Mitigação: scanner 2.0, push nativo, compartilhamento nativo e offline antes do envio. |
| Marca e artes de Disney Lorcana (Apple 5.2, política de PI do Google Play) | **Risco alto.** O app exibe artes oficiais das cartas e usa o nome "Lorcana" (o site já declara que é projeto de fã, sem vínculo). As lojas costumam exigir autorização documentada do titular para conteúdo de terceiros. Precisa de análise jurídica e, se for o caso, de contato com a Ravensburger antes de qualquer envio. O nome "Inkwell" também merece verificação de marca. |
| Contas e taxas | Apple Developer Program e Google Play Console, ambos em nome do titular. |

## O que depende de quê

| Etapa | Feito aqui | Depende de |
|---|---|---|
| Gerar projetos Android e iOS | ✅ CLI do Capacitor 8.6.2 | — |
| Verificações estáticas | ✅ `npm run check`, 25/25 | — |
| Telas do app em emulação (Chromium e WebKit) | ✅ 10/10 | — |
| Compilar o APK de debug | ✅ no CI (GitHub Actions, Ubuntu) | — |
| Rodar no emulador Android | ✅ no CI (API 34) | — |
| Compilar e rodar no simulador iOS | ✅ no CI (macOS 15, Xcode 16.4) | — |
| Rodar no Android real | ❌ | Baixar o APK do artefato do CI e instalar (fontes desconhecidas) num aparelho. |
| Rodar no iPhone real | ❌ | Conta Apple Developer, assinatura e TestFlight ou instalação pelo Xcode. |
| AAB e IPA de publicação assinados | ❌ | Chaves de assinatura do titular (não ficam no repositório). |
| Links e passkeys no app | ❌ | Arquivos `.well-known` no site publicado (autorização), entitlements e chaves de assinatura. |
| Push nativo | ❌ | FCM/APNs, secrets e mudanças no servidor (aprovação). |

Os testes nativos rodaram em emulador e simulador, não em aparelho real. Auditoria de código de 14/12 (o que mudou no site e o impacto no app): `docs/mobile-auditoria-2026-12.md`. Auditoria de domínios e links: `docs/mobile-dominios.md`. Avaliação de PI para as lojas: `docs/mobile-pi-lojas.md`.

## Recursos do celular (plugins, 15/12/2026)

O app usa cinco plugins oficiais (versões 8.x, iguais ao Capacitor 8.6.2): `@capacitor-community/keep-awake`, `@capacitor/haptics`, `@capacitor/filesystem`, `@capacitor/share` e `@capacitor/preferences`. As páginas os chamam por `src/site/native.js`, que só roda dentro do app (no site, nada muda):

| No site | No app |
|---|---|
| Wake Lock e, no iPhone, vídeo silencioso (contador) | KeepAwake; sem vídeo |
| `<a download>` | arquivo no cache do app e folha de compartilhar (salvar em Arquivos, Drive, enviar) |
| `navigator.share` | Share (links e arquivos) |
| `navigator.vibrate` | Haptics (o iPhone também vibra) |
| Sessão, partida do contador, rascunho e decks não salvos só no `localStorage` | cópia em Preferences; volta se o iOS limpar o WebView |

Como o app abre o site publicado, essa parte só vale depois que `native.js` estiver na `main` e publicado.

## Branch oficial do app (26/12/2026)

O que vai para a App Store sai só da branch **`app`**. Cada push nela que mexe em `mobile/` ou `site/` gera um build no TestFlight (`mobile-testflight.yml`).

- Mudanças no app: PR para `app`.
- Mudanças no site que o app deve levar: primeiro na `main`; depois um PR "Sync main → app" (merge, não squash). Conflitos só nos dados gerados: `git checkout --theirs site/data-manifest.json site/data/validation-report.json`, depois `python3 tools/refresh_data_manifest.py` e `python3 tools/build_site_pages.py`.
- `feat/mobile-capacitor` (PR #325) fica parada como histórico; não gera mais builds.

## Leitor nativo de cartas (experimental, ramo `scanner/app-native-test`)

`scanner-native/` é um plugin local do Capacitor (`"inkwell-scanner": "file:../scanner-native"`). O `cap sync ios` o registra sozinho; no Android ele não existe e nada muda.

- **Tela (27/12/2026).** A câmera ocupa a tela toda, por baixo da página transparente; o vidro é do sistema (Liquid Glass no iOS 26, desfoque nos anteriores), desenhado pelo plugin onde a página diz que há controles (`place({ glass })`). A tela não apaga enquanto o leitor está aberto.
- **Reflexo.** Quando um quadro sozinho não decide, a média dos últimos 4 quadros da mesma carta pode decidir, com o mesmo limite; se há branco estourado, a exposição baixa. Medido só com reflexo sintético.
- **Idioma e foil.** O idioma vem da linha do número, quando lida; senão fica o idioma habitual. Foil não é detectado: um toque marca a última carta.
- **Moldura, lente e zoom (28/12/2026).** A pessoa encaixa a carta na moldura: ela já é o palpite dos cantos, e o detector só ajuda ao redor dela. Uma lente só, sem troca: a ultra-wide com zoom quando a principal não foca a 15 cm (distância medida na mão do Luis), senão a principal; o zoom faz a carta encher a moldura. Gravação e fotos do Luis: certeza em até 4 quadros em 96%, 0 erros.
- **Nota mínima, tamanhos e carta nova (28/12/2026).** Com a moldura, além da vantagem sobre a segunda carta, a semelhança tem de passar de 0,45. A moldura também é tentada menor (88% e 76%). Uma carta com duas artes tem duas linhas no índice (`scanner-lab/add_art.py`), com o mesmo id. Carta que não está na coleção: vibração longa e aviso "Carta nova!".
- **Suporte e página (28/12/2026).** Suporte usa o leitor nativo com moldura própria, arrastada e girada uma vez e guardada no aparelho. Página 3×3 usa o mesmo visual sobre a câmera da própria página; as nove cartas são lidas pelo leitor nativo (`readPage`), uma foto inteira por vez, no aparelho; o que ele deixa em dúvida passa pelo leitor da página.
- **Foto da página (28/12/2026).** A página 3×3 abre a câmera nativa em modo foto (lente principal, até 24 MP) e lê a foto inteira; a página recebe só uma cópia de até 2400 px para a conferência. Se a câmera nativa falhar, volta a câmera da página.
- **Desligado por padrão.** No app, em Coleção › Escanear › Uma carta, o botão "Leitor novo (teste)" liga e desliga. A escolha fica no aparelho (`inkwell-scan-native`). No site o botão não aparece.
- **Só "Uma carta".** Suporte, Página e Lote continuam com o leitor atual.
- **Se falhar** (plugin ausente, recurso ausente, sem resposta), abre o leitor atual.
- Nenhuma foto sai do aparelho nem passa pela página; a conferência antes de salvar é a mesma.
- Recursos em `scanner-native/Sources/InkwellScannerPlugin/Resources/`, gerados no ramo `scanner/ng-lab` (`scanner-lab/export_native.py`). `card-index.bin` precisa ser refeito quando entram cartas novas.
- Verificação: `node --test tools/nativescan.test.mjs`, `npx playwright test nativescan` e o workflow `scanner-app-test.yml` (simulador; não testa câmera).
