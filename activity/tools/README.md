# Ferramentas de assets do Magna Games

Nada aqui entra na imagem do Docker. São scripts para gerar e trocar o som do jogo.

## Narração (`voice/`)

A narração atual foi gerada no [ElevenLabs](https://elevenlabs.io) com a voz "Larissa - Vibrant and Playful" (`xcNJswC7UcxsIiCuih19`), modelo `eleven_v4`, e é a que vale. Para uma fala nova ou refeita:

1. Gere várias falas numa tomada só, cada uma começando com uma tag de emoção (`[excited]`, `[whispers]`, `[shouting]`, `[dramatic]`...) e separadas por linha em branco. Nomes em inglês saem bem escritos normalmente: `Time Guesser!`, `Code Names!`.
2. Salve a lista `words` que vem com a tomada (os tempos de cada palavra) num JSON.
3. Corte com `python3 voice/split_take.py tomada.mp3 words.json ../public/vo/<caminho>.mp3 ...`, um destino por fala, na ordem.

O `generate.py` abaixo é o gerador local antigo. Não rode com `--force` nos caminhos já gravados, senão ele troca a voz da Larissa pela antiga.

A Magna fala com uma voz só, clonada de `voice/reference.wav`, que junta falas que já estavam no jogo. Cada linha de `voice/lines.txt` vira um MP3 em `public/vo/`.

```sh
cd activity/tools/voice
uv venv -p 3.11 .venv
uv pip install -p .venv/bin/python --override overrides.txt \
  --extra-index-url https://download.pytorch.org/whl/cu128 --index-strategy unsafe-best-match \
  chatterbox-tts kokoro soundfile faster-whisper
.venv/bin/python generate.py              # gera só o que falta
.venv/bin/python generate.py tribunal/ --force   # refaz um grupo
.venv/bin/python generate.py --names "Ana,Bruno" # nomes, em data/vo/names (fora do git)
```

- **Modelos:** Chatterbox Multilingual (MIT) clona a voz com controle de intensidade (a terceira coluna de `lines.txt`). Kokoro-82M (Apache-2.0) cobre falas curtas demais para o Chatterbox.
- **Conferência:** cada fala é gravada em 3 tomadas e transcrita pelo Whisper. Fica a mais fiel ao texto, cortada logo depois da última palavra. As abaixo de 85% aparecem como `<-- revisar`.
- **Pronúncia:** escreva como se fala e ponha a grafia real na quarta coluna, como em `Táime Guésser! | 0.8 | TimeGuessr`.
- **Nomes dos jogadores:** os arquivos ficam em `data/vo/names/` no servidor e nunca no repositório. O jogo junta "E o autor é..." com o nome da pessoa.

Requer GPU NVIDIA com CUDA 12.8. Ocupa cerca de 8 GB com os modelos.

## Efeitos (`sfx/build.py`)

Monta `public/audio/sfx/` a partir dos pacotes CC0 da Kenney (Interface Sounds, UI Audio, Impact Sounds, Casino Audio, Music Jingles e RPG Audio) e sintetiza com o ffmpeg o que falta: vush de transição, subida, rufar, batida e coração. Os jingles de vitória são os que sobem de tom (02, 10 e 15 em cada estilo); os de derrota, os que descem (01, 05 e 14).

## Música

As faixas em `public/audio/music/` são CC0 do OpenGameArt, normalizadas em -18 LUFS:

```sh
ffmpeg -i original.ogg -af "loudnorm=I=-18:TP=-1.5:LRA=11,aresample=44100" -ac 2 -c:a libmp3lame -b:a 96k faixa.mp3
```

Depois, registre título e autor em `src/engine/manifest.ts`.

### Onde buscar mais

| Fonte | Licença | Bom para |
| --- | --- | --- |
| [Kenney](https://kenney.nl/assets/category:Audio) | CC0 | Interface, cartas, impactos, jingles |
| [OpenGameArt](https://opengameart.org/art-search-advanced?field_art_type_tid%5B%5D=12&field_art_licenses_tid%5B%5D=4) | Filtro CC0 | Trilhas de jogo por clima |
| [Free Music Archive: Komiku](https://freemusicarchive.org/music/Komiku) | CC0 | Trilhas inteiras com cara de jogo |
| [Sonniss GDC Bundle](https://sonniss.com/gameaudiogdc) | Livre de royalties | Milhares de efeitos de cinema (multidão, tribunal, papel) |
| [ACE-Step 1.5](https://github.com/ACE-Step/ACE-Step-1.5) | MIT, roda na GPU local | Compor uma trilha original por jogo e por fase |

O ACE-Step é o próximo passo natural: uma trilha composta sob medida (noir para o Infiltrado, cordas de tribunal, bossa para o Quem disse isso?) no lugar de faixas avulsas. Ele pede cerca de 10 GB de disco e um ambiente Python próprio.
