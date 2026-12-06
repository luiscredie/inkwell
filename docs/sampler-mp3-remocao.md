# Inkwell Song Sampler — MP3 com duração por música e remoção

## Situação

O site já possui cerca de 101 mapeamentos de vídeo e tempo em `site/sampler/song-sources.json`. Esses registros **não são arquivos de áudio**. `site/sampler/audio-manifest.json` começa sem MP3 cadastrado; até haver fontes fornecidas e autorizadas, os botões permanecem no player oficial do YouTube.

A autorização para usar uma música não dá acesso automático ao arquivo original. Não baixar nem capturar streams do YouTube, Apple ou outras plataformas que vedam download/armazenamento fora de suas condições de uso. Usar arquivos obtidos por meio permitido pelo fornecedor, compatíveis com a autorização declarada.

## Gerar MP3s com arquivos fornecidos

Requisitos: Python 3.11+, FFmpeg/FFprobe. Coloque os arquivos originais fora do repositório (diretório local, que NÃO vai ao GitHub). Nomeie pelo título da carta, por exemplo `circle-of-life.wav` ou `mother-knows-best.m4a`.

```sh
python tools/build_song_clips.py --source-dir /caminho/arquivos-autorizados --only "Circle of Life"
python tools/build_song_clips.py --source-dir /caminho/arquivos-autorizados --only "Strength of a Raging Fire"
```

O gerador só processa arquivos presentes no diretório indicado. Não faz downloads. Padrão: início do trecho mapeado em `song-sources.json`, que pode diferir de uma gravação alternativa. Para ajustar o ponto inicial do arquivo local, crie `local-cues.json`, por exemplo `{"Circle of Life": 38.5}`, e passe `--cues local-cues.json`. A duração de saída segue cada carta em `song-sources.json` (de 2 a 20 segundos); os arquivos vão para `site/sampler/audio/` e são cadastrados em `audio-manifest.json`. Antes de publicar, validar de ouvido início/fim e direitos de uso, em especial da gravação específica.

`tools/test_build_song_clips.py` cobre normalização, limpeza e segurança dos caminhos, sem baixar material protegido.

## Salvaguarda — remoção ou bloqueio

O site existente recebe notificações de conteúdo por `inkwell.lorcana@gmail.com` e modera denúncias. O sampler acrescenta um bloqueio por música, independente do tipo de player:

1. Receber a notificação e identificar claramente nome da carta, fonte e URL.
2. **Bloquear** o nome, removendo o MP3 local no checkout de trabalho:
   ```sh
   python tools/build_song_clips.py --block "Circle of Life"
   ```
3. Em emergência geral, **desligar os MP3s e apagar os arquivos locais listados**:
   ```sh
   python tools/build_song_clips.py --disable-all
   ```
4. Abrir PR urgente com as alterações de `audio-manifest.json` e exclusões em `site/sampler/audio/`; passar as verificações, integrar e acompanhar o deploy. Confirmar depois que o endereço do MP3 removido não está acessível em produção e registrar a comunicação ao notificante.

Bloqueios do manifesto fazem o botão da música ficar desativado, inclusive sem fallback pelo YouTube. A flag `enabled:false` suspende apenas MP3s e mantém o YouTube oficial para músicas não bloqueadas. **O bloqueio no JSON não apaga bytes já publicados**; arquivos precisam ser excluídos e a mudança publicada. Caches do navegador e CDN podem manter cópias temporariamente. Não prometer remoção instantânea por um recurso estático do GitHub Pages.

## Avaliação de risco

O art. 46, VIII, da Lei 9.610/98 é uma exceção condicionada; **não estabelece isenção automática para qualquer excerto de até três segundos**. Separar direitos de composição musical e gravação/fonograma; avaliar a autorização alegada para hospedar e disponibilizar cada trecho. Este procedimento técnico de resposta a notificações não substitui avaliação jurídica prévia.
