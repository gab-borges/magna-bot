# Magna Games

Abra **Magna Games** em Apps dentro da call e toque na tela de título para entrar. O anfitrião escolhe **TimeGuessr**, **Infiltrado**, **Tribunal da WG**, **Codenames** ou **Quem disse isso?** no menu inicial. Todos usam a mesma Activity, instância, autenticação e conexão. A seleção vale para toda a sala. Na sala de espera, **Trocar jogo** leva todos de volta ao menu. Depois do fim da partida, use **Jogar de novo** para voltar à sala do mesmo jogo.

## Infiltrado

- Reúna de 3 a 12 jogadores. São 3 rodadas por padrão, configuráveis de 1 a 10. O servidor sorteia um infiltrado (rotacionando de forma justa entre quem ainda não foi) e a ordem de fala a cada rodada, usando um baralho com 140 pares de palavras.
- Em **Palavra parecida**, uma pessoa recebe uma palavra diferente, como “rodoviária” em vez de “aeroporto”. Ninguém recebe o papel de infiltrado explicitamente. Em **Sem palavra**, o infiltrado sabe que é ele e improvisa.
- Abra sua carta sem compartilhar a tela. Na sua vez, dê uma dica em voz alta sem dizer a palavra e clique em **Já dei minha dica**. O anfitrião pode passar a vez de outro jogador. O jogo não grava nem interpreta o áudio.
- Depois da última dica, discutam e confirmem um voto por pessoa, sem votar em si. A apuração mostra apenas os totais. Se o infiltrado for o único mais votado, ele tem uma **última chance**: digita a palavra do grupo e, se acertar, rouba a rodada. Acento, maiúsculas e plural não contam. Se ele sair durante a última chance, ela conta como erro. Quando o grupo vence, cada integrante ganha 1 ponto. Quando o infiltrado vence, por empate, voto errado do grupo ou palavra certa, ele ganha 2.
- Quem entra no meio assiste e joga a partir da rodada seguinte. A reconexão na mesma instância preserva a carta e o voto. Votos já dados continuam valendo. A apuração exige dois votos e todos os participantes ainda conectados. Se não houver quórum, aguarde o retorno de alguém ou encerre pelo **X**.

## Tribunal da WG

- Reúna de 4 a 12 jogadores. São 3 casos por padrão, configuráveis de 1 a 10, com opção de **Reviravoltas** (ativadas ou desativadas) e **Cronômetro** (**Oficial** ou **Livre**). A cada caso, o servidor sorteia Promotor, Réu e Advogado de Defesa, rotacionando os papéis principais; o restante vira Júri.
- A regra de ouro é defender o indefensável: os fatos do processo são verdadeiros. Os autos mostram quem interpreta o réu, o fato comprovado e a acusação formal. Promotor recebe duas provas secretas, Réu recebe uma confissão obrigatória e Defesa recebe uma tese absurda e uma frase obrigatória, com checklist local para marcar cada item durante a fala. Abra sua carta secreta sem compartilhar a tela.
- O preparo não tem limite de tempo para que todos leiam o caso com calma e abram suas cartas. No cronômetro oficial, as falas têm 1m30s (Promotoria e Defesa), 1m (Réu), 2m (interrogatório do Júri) e 45s (réplicas da reviravolta), sem cortar a fala ao zerar. Se as reviravoltas estiverem ativadas, a Magna abre uma prova surpresa antes das alegações finais. O anfitrião pode trocar o caso ou avançar etapas quando necessário. O jogo não grava nem interpreta o áudio da call.
- Na votação, todas as cartas são reveladas e apenas os jurados votam em segredo entre **Culpado** e **Inocente**. Em caso de empate, o réu é absolvido. Promotor ganha uma vitória na condenação; Réu e Defesa ganham uma vitória na absolvição. Na mesma cédula, cada jurado pode dar uma estrela de **melhor atuação** a Promotor, Réu ou Defesa. Quem recebe mais estrelas ganha mais uma vitória, mesmo do lado que perdeu. Empate nas estrelas premia todos os empatados, e sem estrelas ninguém ganha o bônus. Ao final, o arquivo da sessão reúne placar, vereditos e sentenças da Magna.
- Quem entra no meio assiste como espectador e participa do sorteio no caso seguinte. A reconexão na mesma instância preserva papel, carta e voto. O anfitrião pode encerrar a votação após pelo menos um voto se algum jurado ficar ausente.

## Codenames

- Reúna de 4 a 16 jogadores em dois times, Vermelho e Azul, com pelo menos 2 pessoas em cada. Cada um escolhe o time na sala de espera, ou o anfitrião sorteia. Quem não escolher entra no time menor. São 5 rodadas por padrão, configuráveis de 1 a 10. O ritmo **Padrão** dá 45 segundos para a pista, 15 para a interceptação e 1 minuto para o debate. **Com calma** dobra os tempos, e **Sem tempo** remove o relógio (cada etapa avança quando os dois times concluírem, com botão de avanço para o anfitrião se alguém travar). O anfitrião também escolhe o tamanho do tabuleiro (12, 16, 20 ou 25 palavras, 16 por padrão) e se a carta preta entra no jogo.
- Todos veem as mesmas palavras. A cada rodada, o servidor sorteia 3 alvos conectados semanticamente para cada time, cercados por palavras tentadoras do mesmo tema e distratores neutros. Só o capitão de cada time vê os 3 alvos do próprio time. A capitania gira entre quem ainda não deu pistas.
- Com a carta preta ligada, uma das palavras que não são alvo de ninguém vira a carta preta, e só os dois capitães sabem qual é. O time que marcar a carta preta, como palpite ou como interceptação, é eliminado e perde a partida na apuração daquela rodada. Se os dois times marcarem na mesma rodada, a partida acaba e o placar decide.
- Os capitães escrevem ao mesmo tempo uma pista de uma palavra só, que não pode ser palavra do tabuleiro nem o plural dela, e dizem para quantas palavras ela vale (1 a 3). As duas aparecem juntas, com o número, quando ambas forem enviadas ou o tempo acabar. Sem envio, o time joga sem pista e pode tentar até 3 palavras.
- Na interceptação, em silêncio, o porta-voz de cada time lê a pista do adversário e marca uma palavra que acha ser alvo dele (ou pode pular no modo sem tempo, quando o rival não enviou pista ou quando a carta preta está no jogo). No debate, o time conversa na call, os investigadores sugerem com cliques e o porta-voz confirma no máximo o número que o capitão deu. As marcas de um time só aparecem para o próprio time. Se o tempo acabar, vale o que estiver marcado.
- Cada alvo do próprio time vale 1 ponto. Acertar todas as palavras que o capitão anunciou é uma pista certeira e vale mais 1, então uma pista para 2 acertada em cheio rende mais que 2 de 3. A interceptação certa vale mais 1, sem pontos negativos, até 5 pontos por rodada. Empate no fim leva a uma rodada extra com outro tabuleiro. Se continuar empatado, os dois times dividem a vitória. O placar final separa pontos de palpites e de interceptações.
- Quem entra no meio assiste sem ver alvos e escolhe o time para a próxima rodada. A reconexão preserva papel, pista e marcas. Se o porta-voz sair, outro investigador assume. Um time com menos de 2 pessoas conectadas pausa a partida até alguém voltar ou entrar.

## Quem disse isso?

- Jogue sozinho ou reúna até 12 jogadores. Com a busca do Discord configurada, o anfitrião clica em **Buscar no Discord** e pode começar a partida sem cadastrar cartas. A busca cita qualquer pessoa dos canais abertos do servidor, esteja ela na call ou não.
- A busca procura falas pessoais, fixadas e respostas diretas, em páginas recentes e antigas, e faz uma busca extra para quem apareceu sem uma fala boa. Os nomes falsos de cada rodada acompanham o autor: se ele não está na call, os outros nomes também vêm de quem não está. Para revisitar conversas antigas, escolha uma data limite em UTC. As cartas da busca valem para uma partida e expiram após cinco minutos na sala de espera.
- O baralho manual continua opcional. Em **Indicar uma pérola**, cada pessoa escreve a frase do jeito que foi mandada, quem disse, até 3 nomes que a call levaria a sério, a dificuldade, uma pista opcional e o que veio depois. Antes de enviar, a prévia mostra a carta como a call vai ver na rodada e na revelação.
- Uma carta manual só entra em jogo depois que todo mundo que aparece nela aprova. Quem aprova vê a carta inteira. Recusar ou retirar a autorização tira a carta de vez. Quem indicou pode editar, o que pede as aprovações de novo, ou apagar. Ninguém mais vê o conteúdo antes da rodada. Valem só conversas de canais que toda a WG vê, sem DM, desabafo ou briga de verdade.
- O baralho fica salvo por servidor do Discord e é o mesmo em todas as calls dele. A Magna escolhe até 12 rodadas, 7 por padrão, entre as cartas que têm pelo menos 2 pessoas na call sem saber a resposta. A partida abre com uma carta fácil, deixa uma difícil no meio, guarda uma reviravolta pro final e evita o mesmo autor duas vezes seguidas. Se não houver cartas boas suficientes, a partida fica menor.
- Cada rodada é um palpite só, secreto e cronometrado: 30 segundos no ritmo **Normal** e 45 no **Com calma**. Um acerto vale 100 pontos na hora e cai por igual até 50 no fim do relógio. A rodada termina quando todos responderem ou quando o tempo acabar, e quem não respondeu fica sem ponto.
- Nas cartas da busca, o palpite abre só com a frase, e a conversa de antes aparece aos poucos enquanto o relógio corre: 2, 4 e até 7 mensagens, em partes iguais do tempo. As falas do autor aparecem como "Alguém da WG". Quem ainda não respondeu pode pedir uma pista particular, que custa 20 pontos, com mínimo de 10 por acerto. Quem indicou, aprovou ou já viu a carta é cúmplice dela: só assiste e não pontua.
- A revelação não tem relógio e mostra uma coisa de cada vez: os votos, depois o autor e os cúmplices, e por fim a conversa inteira, com o canal, a data e a hora de cada mensagem e o que veio depois. A call conversa sobre a carta e o anfitrião avança para os pontos e para a próxima rodada. O placar usa a porcentagem dos pontos possíveis de cada um. Se alguém conhecer cartas demais para pontuar em pelo menos metade das rodadas, a partida vai sem placar.
- Depois da revelação, cada um pode marcar **Pérola**, **Sem graça** ou **Faltou contexto**. Cartas manuais que a call achou sem graça ou confusas voltam para quem indicou. Quem viu uma resposta passa a ser cúmplice dela, então a carta sai das próximas partidas com as mesmas pessoas. No fim, a Magna mostra a pérola da partida, o inocente mais acusado e o acerto mais rápido.
- Qualquer pessoa pode retirar a carta da rodada sem explicar. A rodada é anulada e trocada por outra, se houver, e a carta sai do baralho. Quem entra no meio assiste e joga a partir da próxima rodada. A reconexão preserva o palpite e a pista.

## TimeGuessr

1. **Jogo local implementado.** Sala, regras, fotos aleatórias ou diárias, zoom e movimento da imagem, pino no mapa ou país, ano com rótulo de década, indicador de prontidão, detalhamento de pontos (Local e Ano), placar, revelação, pódio e revanche. O primeiro jogador é o anfitrião. O próximo assume se ele sair. Uma sala vazia aguarda cerca de dois minutos por reconexões. O cronômetro da rodada só começa quando todos carregam a foto, ou após 30 segundos. O servidor mantém a foto atual e as duas seguintes em memória, e cada jogador baixa a próxima foto durante a rodada. As fotos são recomprimidas em WebP de até 2560 px, com cerca de metade do tamanho. O placar mostra a latência de cada jogador, o cronômetro de cada um desconta a própria latência, e um palpite feito sem conexão é enviado quando ela volta.
2. **Integração implementada e simulada.** O Embedded App SDK pede apenas `identify`. O serviço confirma a conta, a aplicação, a participação na instância e a lista de servidores. Amigos que entram na mesma Activity compartilham a sala.
3. **Testado no Discord real.** Partida completa no servidor pessoal, com convite, avatares, mapa, fim da rodada e revanche funcionando.
4. **Hospedado.** Roda num servidor próprio, separado do bot, com endereço HTTPS fixo (ver [Hospedagem](#hospedagem)).

## Som e narração

Todos os jogos dividem um só motor de áudio, com música, efeitos e a narração da Magna gravados em arquivo. O botão **Opções** (engrenagem) ajusta o volume geral, da música, dos efeitos e da narradora, mostra a música que está tocando e os créditos. A preferência fica salva no navegador de cada jogador, e o som é sempre local: nada vai para a call.

- **Narração:** a Magna anuncia o jogo escolhido, o número da rodada e os momentos de cada partida. As falas ficam em [public/vo](public/vo) e são geradas localmente por [tools/voice](tools/voice), a partir do roteiro em [lines.txt](tools/voice/lines.txt).
- **Efeitos:** pacotes [CC0 da Kenney](https://kenney.nl/assets/category:Audio), montados por [tools/sfx/build.py](tools/sfx/build.py).
- **Música:** faixas CC0 do [OpenGameArt](https://opengameart.org). A lista, com autores, fica em [src/engine/manifest.ts](src/engine/manifest.ts). Para trocar uma faixa, substitua o arquivo em `public/audio/music` e ajuste o título no manifesto.

## Busca opcional do Quem disse isso?

A busca vem desligada. Ela usa o bot da própria aplicação da Activity e a [busca oficial do Discord](https://docs.discord.com/developers/resources/message#search-guild-messages). O login dos jogadores continua pedindo apenas `identify`.

1. Em **Bot > Privileged Gateway Intents** no [Developer Portal](https://discord.com/developers/applications), habilite **Message Content Intent** na aplicação da Activity.
2. Em **Installation > Guild Install**, inclua o escopo `bot` e instale ou atualize a aplicação no servidor. Garanta **View Channel** e **Read Message History** nos canais escolhidos. A busca dispensa permissões de escrita e de administrador.
3. Configure `QUEM_DISCORD=ID_DO_SERVIDOR` no ambiente da Activity e reinicie o serviço, com um servidor de `GAME_GUILDS`. A busca usa todos os canais de texto que o servidor inteiro pode ler. Para limitar, liste os canais depois do servidor: `QUEM_DISCORD=ID_DO_SERVIDOR,ID_DO_CANAL,...` (até 25). Deixe em branco para desativar. O modo navegador continua com o baralho manual. A demonstração local usa a busca real com `--discord`, lendo `QUEM_DISCORD` e `ACTIVITY_BOT_TOKEN` do `.env.activity`.
4. Valide na sala de espera. A busca rejeita canais com restrição de idade ou exceções que neguem leitura a membros ou cargos. Use apenas canais de conversa adequados à turma. O filtro de informações sensíveis é parcial e qualquer pessoa pode retirar uma carta.

Cada busca consulta até onze páginas independentes de até 25 resultados e até seis mensagens originais de respostas. Cada rodada busca até 15 mensagens ao redor da frase, com intervalo de 30 segundos entre buscas por servidor. O jogo não percorre o histórico inteiro. A seleção usa regras locais e pode render menos rodadas que o solicitado. Para evitar repetições, apenas os últimos 400 identificadores de mensagens exibidas na revelação ou retiradas ficam registrados como hashes. Uma edição ou exclusão no Discord após a busca não atualiza uma partida em andamento.

## Mapa e foto

Na partida e no resultado, **Ampliar mapa** ou a tecla **M** troca o mapa de lugar com a foto. **Esc** volta à foto. O ponto marcado é preservado e só vai para a sala ao confirmar o palpite. No celular, a ampliação ocupa a área da foto e do mapa.

Marque uma região e use **Refinar ponto** para centralizar a rua. Clique de novo para ajustar a posição. **Ver local** aproxima a resposta no resultado. Os botões de enquadrar restauram a visão geral de cada imagem.

No atlas, as capitais nacionais têm uma estrela vermelha e o nome em vermelho. O tamanho do ponto e do nome das cidades cresce com a população, e capitais e cidades com mais de 5 milhões de habitantes têm prioridade quando os nomes disputam espaço. Com pouco zoom, as cidades mantêm distância entre si, e só a mais importante de cada região aparece.

O atlas local permanece sob a camada de ruas. A partir do zoom 8, o serviço da partida repassa as imagens visíveis do OpenStreetMap pelo mesmo endereço da Activity. O servidor precisa de acesso HTTPS a `tile.openstreetmap.org`. Não é necessário configurar outra rota no Discord. O cache em memória é compartilhado entre jogadores, limitado a 32 MiB de imagens. Para uso em escala maior, reveja a [política de uso do serviço](https://operations.osmfoundation.org/policies/tiles/).

## Cartão da Activity no Discord

Para atualizar o cartão, abra a **aplicação existente** no [Developer Portal](https://discord.com/developers/applications) e edite **General Information**. Mantenha o ID, as credenciais e o URL Mapping atuais.

- **Name**: Magna Games
- **App Icon**: [magna-games.png](public/magna-games.png) (1024 × 1024). A abertura e o menu usam a [versão WebP](public/magna-games.webp) da mesma arte.
- **Banner**: [magna-games-banner.png](public/magna-games-banner.png) (1360 × 480, proporção exata 680 × 240 em 2x).
- **Description**: Escolha um jogo e reúna a galera na call! No TimeGuessr, descubra onde e quando uma foto foi tirada. No Infiltrado, dê pistas, blefe e vote em quem está disfarçando. No Tribunal da WG, defenda o indefensável no banco dos réus e convença o júri. No Codenames, ligue três palavras com uma pista só e intercepte o outro time. No Quem disse isso?, adivinhe quem da galera mandou cada pérola do chat.

## Teste dentro do Discord

A [regra para Activities não verificadas](https://support-dev.discord.com/hc/en-us/articles/26576097154199-What-are-Verified-and-Unverified-Activities) exige servidor com menos de 25 membros no total. Com 33, a WG excede o limite mesmo em um canal privado. Para manter o teste privado, use um servidor menor. Para a WG, consulte a [lista de requisitos em App Verification](https://support-dev.discord.com/hc/en-us/articles/23926564536471-How-Do-I-Get-My-App-Verified). A verificação amplia a visibilidade. Discovery é uma opção separada. A lista GAME_GUILDS continua restringindo as partidas no serviço. Reveja permissões das fotos antes de distribuir o jogo a um público mais amplo.

1. No [Developer Portal](https://discord.com/developers/applications), crie uma aplicação separada chamada **Magna Games**. Assim o registro dos comandos do bot não interfere no comando de abertura da Activity. Deixe a ativação de Activities para depois do Root Mapping. Em **OAuth2 > Redirects**, adicione `https://127.0.0.1`, conforme o [guia do Discord](https://docs.discord.com/developers/activities/building-an-activity). Deixe Discovery desligado.
2. Ative **Configurações de usuário > Avançado > Modo desenvolvedor** no Discord. Copie o ID do servidor pessoal pelo menu do servidor. Em um terminal local, a partir da raiz, crie um arquivo privado, uma única vez.

```sh
umask 077
cp -n activity/.env.example .env.activity
```

3. Edite `.env.activity` localmente. Em `GAME_GUILDS`, coloque os IDs autorizados separados por vírgulas. Em `ACTIVITY_CLIENT_ID`, coloque o Application ID. Use o Client Secret de OAuth2 e o token da aba Bot **da aplicação nova** em `ACTIVITY_CLIENT_SECRET` e `ACTIVITY_BOT_TOKEN`. Este último é usado para [validar a instância e seus jogadores](https://docs.discord.com/developers/activities/development-guides/multiplayer-experience). Não reutilize o token do Magna, não envie segredos no chat e não os coloque na interface.
4. Para testar localmente sem publicar a imagem, use o Podman. O comando abaixo só expõe a porta no loopback da máquina de teste.

```sh
podman build -t localhost/magna-activity:preview .
podman run --rm --name magna-timeguessr-teste \
  --env-file .env.activity -p 127.0.0.1:8787:8787 \
  --cap-drop=ALL --security-opt=no-new-privileges --read-only \
  -v magna-timeguessr-teste:/app/data:U \
  localhost/magna-activity:preview python -m magna.activity
```

5. Quando estiver pronto para expor temporariamente o serviço autenticado, use outro terminal com [cloudflared](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) instalado. Nunca aponte o túnel para a demonstração sem autenticação, o Vite ou os serviços do NAS.

```sh
cloudflared tunnel --url http://127.0.0.1:8787
```

6. Em **Activities > URL Mappings**, mapeie `/` para o hostname temporário recebido, sem `https://`. O endereço precisa permitir WebSocket. Salve o Root Mapping. Em **Activities > Settings**, ative **Enable Activities**, mantenha o comando de abertura padrão e salve. Abra uma call no servidor pessoal e selecione **Apps > Magna Games**. Autorize a identidade quando solicitado. Os outros jogadores entram na atividade já aberta, sem navegador externo e sem VPN.
7. [Convide os amigos pelo menu App Testers](https://support-dev.discord.com/hc/en-us/articles/21204493235991-How-Can-Users-Discover-and-Play-My-Activity). Cada um deve aceitar por e-mail, ativar o Modo desenvolvedor e, em Avançado, habilitar Application Test Mode com o ID da aplicação. O convite da sala não substitui essa autorização.
8. Remova o mapeamento temporário ao terminar e encerre o túnel e o container. O hostname muda quando o túnel reinicia. O servidor mantém partidas em memória e grava o histórico de fotos em seu próprio volume.

## Hospedagem

O jogo roda num servidor próprio, com a mesma imagem do Magna, num container separado do bot. Os detalhes de deploy ficam fora deste repositório. Depois do deploy, aponte o Root Mapping para o endereço fixo e encerre o túnel temporário do teste local.

## Verificação da aplicação

Activities não verificadas só abrem em servidores com menos de 25 membros. Para a WG, a aplicação precisa da verificação em **App Verification**. Os links pedidos lá são os [Termos de Uso](TERMS.md) e a [Política de Privacidade](PRIVACY.md), publicados neste repositório:

- `https://github.com/gab-borges/magna-bot/blob/main/activity/TERMS.md`
- `https://github.com/gab-borges/magna-bot/blob/main/activity/PRIVACY.md`

## Desenvolvimento e alternativa opcional

- Com a .venv do bot, rode `.venv/bin/python -m unittest`. Para compilar a interface, use Node 24, `npm --prefix activity ci` e `npm --prefix activity run build`. A automação de navegador fica restrita ao GitHub Actions.
- O teste da demo verifica os controles do Infiltrado, do Tribunal da WG, do Codenames e do Quem disse isso? em cinco tamanhos de tela, da sala ao encerramento. As capturas ficam disponíveis por sete dias no artefato `magna-previews` da execução do GitHub Actions.
- A demonstração local opcional usa `.venv/bin/python -m magna.activity.demo`, porta 8787, sem credenciais, com dois postais repetidos e histórico temporário. O argumento `--live` consulta as mesmas fontes de fotos do bot. Para testar manualmente as ruas, use `--streets`. A demo padrão e os testes usam apenas recursos locais. Não publique a demonstração.
- O modo separado de navegador fica **desativado por padrão**. Para habilitar em outra implantação, defina `GAME_URL` com a origem HTTPS sem caminho e `GAME_GUILDS`, depois rode `.venv/bin/python -m magna.activity.keys` na raiz. Carregue `.env.invites` somente no Magna junto do ambiente habitual e `.env.game` somente no serviço de navegador. Use outra porta, volume e hostname se mantiver ambos os serviços. O comando `/timeguessr_web` emite um convite pessoal para a sala do canal de voz, válido por 120 segundos e um único uso. O bot verifica a presença na emissão. O convite dá acesso a quem o resgatar primeiro. A sessão dura até duas horas e não é revogada automaticamente ao sair da call.

## Créditos

O mapa local usa dados de domínio público do [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/), incluindo 7.342 cidades. O gerador é `build_atlas.py`. A camada de ruas usa dados de [© colaboradores do OpenStreetMap](https://www.openstreetmap.org/copyright), ODbL. A lista de países é a do bot, de [mledoze/countries](https://github.com/mledoze/countries), ODbL. Os postais vêm do Wikimedia Commons, [Paris em 1889](https://commons.wikimedia.org/wiki/File:Exposition_Universelle_de_Paris_1889_-_Universit%C3%A4ts-_und_Landesbibliothek_Darmstadt.jpg) e [Nova York por volta de 1903](https://commons.wikimedia.org/wiki/File:Flatiron_Building_NYC_c1903.jpg). As fotos das partidas ao vivo vêm das fontes já usadas pelo comando `%tg`. A narração da Magna foi gerada com o [ElevenLabs](https://elevenlabs.io).
