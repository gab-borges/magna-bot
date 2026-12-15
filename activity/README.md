# Magna Games

Abra **Magna Games** em Apps dentro da call. O anfitrião escolhe **TimeGuessr**, **Infiltrado**, **Tribunal da WG**, **Codenames** ou **Quem disse isso?** no menu inicial. Todos usam a mesma Activity, instância, autenticação e conexão. A seleção vale para toda a sala. Na sala de espera, **Trocar jogo** leva todos de volta ao menu. Depois do fim da partida, use **Jogar de novo** para voltar à sala do mesmo jogo.

## Infiltrado

- Reúna de 3 a 12 jogadores. São 3 rodadas por padrão, configuráveis de 1 a 10. O servidor sorteia um infiltrado e a ordem de fala a cada rodada.
- Em **Palavra parecida**, uma pessoa recebe uma palavra diferente, como “rodoviária” em vez de “aeroporto”. Ninguém recebe o papel de infiltrado explicitamente. Em **Sem palavra**, o infiltrado sabe que é ele e improvisa.
- Abra sua carta sem compartilhar a tela. Na sua vez, dê uma dica em voz alta sem dizer a palavra e clique em **Já dei minha dica**. O anfitrião pode passar a vez de outro jogador. O jogo não grava nem interpreta o áudio.
- Depois da última dica, discutam e confirmem um voto por pessoa, sem votar em si. A apuração mostra apenas os totais. Se o infiltrado for o único mais votado, cada integrante do grupo ganha um ponto. Nos demais casos, incluindo empates, só o infiltrado ganha um ponto.
- Quem entra no meio assiste e joga a partir da rodada seguinte. A reconexão na mesma instância preserva a carta e o voto. Votos já dados continuam valendo. A apuração exige dois votos e todos os participantes ainda conectados. Se não houver quórum, aguarde o retorno de alguém ou encerre pelo **X**.

## Tribunal da WG

- Reúna de 4 a 12 jogadores. São 3 casos por padrão, configuráveis de 1 a 10, com opção de **Reviravoltas** (ativadas ou desativadas) e **Cronômetro** (**Oficial** ou **Livre**). A cada caso, o servidor sorteia Promotor, Réu e Advogado de Defesa, rotacionando os papéis principais; o restante vira Júri.
- A regra de ouro é defender o indefensável: os fatos do processo são verdadeiros. Os autos mostram quem interpreta o réu, o fato comprovado e a acusação formal. Promotor recebe duas provas secretas, Réu recebe uma confissão obrigatória e Defesa recebe uma tese absurda e uma frase obrigatória, com checklist local para marcar cada item durante a fala. Abra sua carta secreta sem compartilhar a tela.
- O preparo não tem limite de tempo para que todos leiam o caso com calma e abram suas cartas. No cronômetro oficial, as falas têm 1m30s (Promotoria e Defesa), 1m (Réu), 2m (interrogatório do Júri) e 45s (réplicas da reviravolta), sem cortar a fala ao zerar. Se as reviravoltas estiverem ativadas, a Magna abre uma prova surpresa antes das alegações finais. O anfitrião pode trocar o caso ou avançar etapas quando necessário. O jogo inclui 19 faixas musicais procedurais (variando entre lobby, início de cada rodada e cada etapa do julgamento) e efeitos de tribunal gerados localmente, com controle de som e troca de faixa no cabeçalho, sem gravar nem interpretar o áudio da call.
- Na votação, todas as cartas são reveladas e apenas os jurados votam em segredo entre **Culpado** e **Inocente**. Em caso de empate, o réu é absolvido. Promotor ganha uma vitória na condenação; Réu e Defesa ganham uma vitória na absolvição. Ao final, o arquivo da sessão reúne placar, vereditos e sentenças da Magna.
- Quem entra no meio assiste como espectador e participa do sorteio no caso seguinte. A reconexão na mesma instância preserva papel, carta e voto. O anfitrião pode encerrar a votação após pelo menos um voto se algum jurado ficar ausente.

## Codenames

- Reúna de 4 a 16 jogadores em dois times, Vermelho e Azul, com pelo menos 2 pessoas em cada. Cada um escolhe o time na sala de espera, ou o anfitrião sorteia. Quem não escolher entra no time menor. São 5 rodadas por padrão, configuráveis de 1 a 10. O ritmo **Padrão** dá 45 segundos para a pista, 15 para a interceptação e 1 minuto para o debate. **Com calma** dobra os tempos, e **Sem tempo** remove o relógio (cada etapa avança quando os dois times concluírem, com botão de avanço para o anfitrião se alguém travar).
- Todos veem as mesmas 16 palavras. A cada rodada, o servidor sorteia 3 alvos conectados semanticamente para cada time, cercados por palavras tentadoras do mesmo tema e distratores neutros. Só o capitão de cada time vê os 3 alvos do próprio time. A capitania gira entre quem ainda não deu pistas.
- Os capitães escrevem ao mesmo tempo uma pista de uma palavra só, que não pode ser palavra do tabuleiro nem o plural dela. As duas aparecem juntas quando ambas forem enviadas ou o tempo acabar. Sem envio, o time joga sem pista.
- Na interceptação, em silêncio, o porta-voz de cada time lê a pista do adversário e marca uma palavra que acha ser alvo dele (ou pode pular no modo sem tempo / quando o rival não enviou pista). No debate, o time conversa na call, os investigadores sugerem com cliques e o porta-voz confirma até 3 palavras. As marcas de um time só aparecem para o próprio time. Se o tempo acabar, vale o que estiver marcado.
- Cada alvo do próprio time vale 1 ponto e a interceptação certa vale mais 1, sem pontos negativos. Empate no fim leva a uma rodada extra com outro tabuleiro. Se continuar empatado, os dois times dividem a vitória. O placar final separa pontos de palpites e de interceptações. O botão **Som** no topo controla trilha e efeitos locais.
- Quem entra no meio assiste sem ver alvos e escolhe o time para a próxima rodada. A reconexão preserva papel, pista e marcas. Se o porta-voz sair, outro investigador assume. Um time com menos de 2 pessoas conectadas pausa a partida até alguém voltar ou entrar.

## Quem disse isso?

- Reúna de 3 a 12 jogadores. O baralho é feito pela WG: em **Indicar uma pérola**, cada pessoa escreve a frase do jeito que foi mandada, quem disse, até 3 nomes que a call levaria a sério, a dificuldade, uma pista opcional e o que veio depois. Antes de enviar, a prévia mostra a carta como a call vai ver na rodada e na revelação.
- Uma carta só entra em jogo depois que todo mundo que aparece nela aprova. Quem aprova vê a carta inteira. Recusar ou retirar a autorização tira a carta de vez. Quem indicou pode editar, o que pede as aprovações de novo, ou apagar. Ninguém mais vê o conteúdo antes da rodada. Valem só conversas de canais que toda a WG vê, sem DM, desabafo ou briga de verdade.
- O baralho fica salvo por servidor do Discord e é o mesmo em todas as calls dele. A Magna escolhe até 12 rodadas, 7 por padrão, entre as cartas que têm pelo menos 2 pessoas na call sem saber a resposta. A partida abre com uma carta fácil, deixa uma difícil no meio, guarda uma reviravolta pro final e evita o mesmo autor duas vezes seguidas. Se não houver cartas boas suficientes, a partida fica menor.
- Cada rodada começa com 15 segundos em silêncio, em que cada um marca um palpite sem ver o dos outros, e segue com 20 segundos de debate na call. O ritmo **Com calma** dá 25 e 45 segundos. Quem não conhece a resposta pode pedir uma pista particular. Quem indicou, aprovou ou já viu a carta joga como cúmplice: pode marcar qualquer nome pra despistar, mas não pontua nela. Os cúmplices só aparecem na revelação.
- A revelação mostra uma coisa de cada vez: os votos, depois o autor e por fim o resto da conversa. O anfitrião avança para os pontos e para a próxima rodada. Acertar vale 2 pontos, ou 1 com pista. O placar usa a porcentagem dos pontos possíveis de cada um. Se alguém conhecer cartas demais para pontuar em pelo menos metade das rodadas, a partida vai sem placar.
- Depois da revelação, cada um pode marcar **Pérola**, **Sem graça** ou **Faltou contexto**. Cartas que a call achou sem graça ou confusas voltam para quem indicou. Quem viu uma resposta passa a ser cúmplice dela, então a carta sai das próximas partidas com as mesmas pessoas. No fim, a Magna mostra a pérola da partida, o inocente mais acusado e quantas vezes o debate fez alguém trocar a resposta certa pela errada.
- Qualquer pessoa pode retirar a carta da rodada sem explicar. A rodada é anulada e trocada por outra, se houver, e a carta sai do baralho. Quem entra no meio assiste e joga a partir da próxima rodada. A reconexão preserva o palpite e a pista.

## TimeGuessr

1. **Jogo local implementado.** Sala, regras, fotos aleatórias ou diárias, zoom e movimento da imagem, pino no mapa ou país, ano, placar, revelação, pódio e revanche. O primeiro jogador é o anfitrião. O próximo assume se ele sair. Uma sala vazia aguarda cerca de dois minutos por reconexões. O cronômetro da rodada só começa quando todos carregam a foto, ou após 30 segundos. O servidor mantém a foto atual e as duas seguintes em memória, e cada jogador baixa a próxima foto durante a rodada. As fotos são recomprimidas em WebP de até 2560 px, com cerca de metade do tamanho. O placar mostra a latência de cada jogador, o cronômetro de cada um desconta a própria latência, e um palpite feito sem conexão é enviado quando ela volta.
2. **Integração implementada e simulada.** O Embedded App SDK pede apenas `identify`. O serviço confirma a conta, a aplicação, a participação na instância e a lista de servidores. Amigos que entram na mesma Activity compartilham a sala.
3. **Testado no Discord real.** Partida completa no servidor pessoal, com convite, avatares, mapa, fim da rodada e revanche funcionando.
4. **Hospedagem na Jennie.** Container separado com endereço fixo pelo Tailscale Funnel (ver [Jennie](#jennie)). Para a WG, falta a [verificação da aplicação](#verificação-da-aplicação).

## Mapa e foto

Na partida e no resultado, **Ampliar mapa** ou a tecla **M** troca o mapa de lugar com a foto. **Esc** volta à foto. O ponto marcado é preservado e só vai para a sala ao confirmar o palpite. No celular, a ampliação ocupa a área da foto e do mapa.

Marque uma região e use **Refinar ponto** para centralizar a rua. Clique de novo para ajustar a posição. **Ver local** aproxima a resposta no resultado. Os botões de enquadrar restauram a visão geral de cada imagem.

O atlas local permanece sob a camada de ruas. A partir do zoom 8, o serviço da partida repassa as imagens visíveis do OpenStreetMap pelo mesmo endereço da Activity. O servidor precisa de acesso HTTPS a `tile.openstreetmap.org`. Não é necessário configurar outra rota no Discord. O cache em memória é compartilhado entre jogadores, limitado a 32 MiB de imagens. Para uso em escala maior, reveja a [política de uso do serviço](https://operations.osmfoundation.org/policies/tiles/).

## Cartão da Activity no Discord

Para atualizar o cartão, abra a **aplicação existente** no [Developer Portal](https://discord.com/developers/applications) e edite **General Information**. Mantenha o ID, as credenciais e o URL Mapping atuais.

- **Name**: Magna Games
- **App Icon**: [magna-games.png](public/magna-games.png) (512 × 512). A abertura e o menu usam a [versão WebP](public/magna-games.webp) da mesma arte.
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

## Jennie

O jogo roda na Jennie com a mesma imagem ARM64 do Magna, num compose próprio, separado do bot. O endereço HTTPS fixo vem do [Tailscale Funnel](https://tailscale.com/kb/1223/funnel), num container ao lado do jogo. Não há domínio próprio, porta aberta no roteador nem instalação no host. Um atualizador próprio recria o jogo quando sai uma imagem nova, mas só quando ninguém está conectado: o servidor mantém `data/game_active` enquanto houver jogadores. Um firewall impede o jogo de alcançar a máquina, a rede local e os outros containers. As chamadas ao Discord têm um teto, para que tentativas falsas em massa não levem ao bloqueio do IP, que é o mesmo do bot.

O passo a passo, o `compose.yaml`, os scripts e o firewall ficam nas notas de servidor da Jennie, fora deste repositório. Depois do deploy, aponte o Root Mapping para `magna-timeguessr.<tailnet>.ts.net` e encerre o túnel temporário do teste local.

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

O mapa local usa dados de domínio público do [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/), incluindo 7.342 cidades. O gerador é `build_atlas.py`. A camada de ruas usa dados de [© colaboradores do OpenStreetMap](https://www.openstreetmap.org/copyright), ODbL. A lista de países é a do bot, de [mledoze/countries](https://github.com/mledoze/countries), ODbL. Os postais vêm do Wikimedia Commons, [Paris em 1889](https://commons.wikimedia.org/wiki/File:Exposition_Universelle_de_Paris_1889_-_Universit%C3%A4ts-_und_Landesbibliothek_Darmstadt.jpg) e [Nova York por volta de 1903](https://commons.wikimedia.org/wiki/File:Flatiron_Building_NYC_c1903.jpg). As fotos das partidas ao vivo vêm das fontes já usadas pelo comando `%tg`.
