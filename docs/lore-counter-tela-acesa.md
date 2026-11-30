# Lore Counter: manter a tela acesa (issue #363)

Enquanto o contador está aberto, na tela e com a partida em andamento, o Inkwell pede ao navegador que a tela não
apague sozinha. A página usa a API padrão Screen Wake Lock (`navigator.wakeLock.request('screen')`), sem vídeo
oculto ou outro artifício.

## Quando segura e quando solta

| Situação | O que acontece |
|---|---|
| Abrir o contador (`/counter/`) | pede **um** bloqueio de tela |
| Página oculta (outro app, outra aba, tela desligada) | solta na hora |
| Volta à tela, com o contador aberto e a opção ligada | pede de novo, uma vez |
| Sair do contador (outra área do Inkwell, fechar) | solta; nada é pedido fora do contador |
| Fim da partida ("Fim da partida") | solta; uma nova partida pede de novo |
| Ajustes → **Manter tela acesa** desligado | solta e não pede mais, nem ao recarregar, até ser religado (guardado só neste aparelho, em `inkwell-counter-awake`) |
| Contador dentro do Coach Review (build offline), escondido | solta (a área do contador fica com tamanho zero) |

**Indicação, discreta, no botão de menu do centro:**
- um ponto dourado = tela mantida acesa;
- um ponto vazado = o aparelho pode bloquear a tela.

O nome acessível do botão diz o mesmo ("Menu · tela sempre acesa" / "Menu · a tela pode bloquear"). Em Ajustes, o
interruptor mostra o estado em uma linha.

## Quando o navegador não deixa

- **Sem a API** (navegadores antigos; no iPhone, versões anteriores ao iOS 18.4 em app da Tela de Início): o contador
  funciona como sempre e mostra "O dispositivo pode bloquear a tela. Confira o bloqueio automático nas configurações."
- **Pedido recusado** (economia de bateria, política do navegador) ou **solto pelo sistema**: mesma mensagem. Não há
  laço de pedidos: o contador tenta de novo uma vez quando volta à tela, quando a opção é religada ou num toque, no
  máximo a cada 30 s.
- **Não impede** o bloqueio manual (botão lateral) nem as regras de bateria do sistema. A interface não promete isso.

## Pedidos concorrentes e vazamentos

Há no máximo um bloqueio e um pedido em andamento. Um pedido que chega depois que a pessoa saiu, escondeu a página,
encerrou a partida ou desligou a opção é solto assim que chega. Depois do `pagehide`, nada é pedido até a página voltar
pelo cache de navegação (`pageshow`). O placar, os gestos, o relógio e o registro da partida não dependem do bloqueio.

## Testes

`tools/counter-wake.spec.mjs` (Chromium e WebKit, no CI) usa uma API simulada que registra cada pedido, concessão e
liberação, inclusive na saída da página. Cobre:
- API disponível, ausente e recusada;
- entrar e sair do contador;
- aba oculta e retorno;
- desligar à mão (também pelo teclado);
- rajada de pedidos com resposta lenta;
- partida encerrada com pedido pendente;
- nova partida;
- liberação pelo sistema;
- vários ciclos sem vazamento, com o placar intacto e nenhuma chamada de rede do contador;
- textos PT/EN.

**Não testado:** a tela física permanecer acesa num aparelho real. Fica para os testes manuais adiados:
- iPhone com Safari e app na Tela de Início, iOS ≥ 18.4;
- Android com Chrome.

Roteiro sugerido: abrir o contador, deixar o aparelho parado além do tempo de bloqueio automático e conferir que a
tela não apaga. Depois, em Ajustes, desligar "Manter tela acesa" e conferir que volta a apagar.
