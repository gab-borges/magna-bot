"""Dark-comedy courtroom improv in the call, private role cards and secret jury ballots."""
import itertools
import math
import secrets
import time
from dataclasses import dataclass

STAGES = (
    ("prep", 0),               # Sem tempo! Preparo livre para ler com calma e abrir a carta
    ("prosecution", 90),       # 1m30s - Promotoria abre o caso
    ("defendant", 60),         # 1m00s - Réu depõe
    ("defense", 90),           # 1m30s - Defesa defende o indefensável
    ("interrogation", 120),    # 2m00s - Júri interroga
    ("twist_prosecution", 45), # 45s   - Promotoria responde à reviravolta
    ("twist_defense", 45),     # 45s   - Defesa faz a última fala
)
STAGE_SECONDS = dict(STAGES)
MAIN_ROLES = ("prosecutor", "defendant", "defense")


@dataclass(frozen=True)
class Case:
    id: str
    title: str
    category: str
    defendant_role: str
    charge: str
    accusation: str
    prosecutor_evidence: tuple[str, str]
    defendant_confession: str
    defense_thesis: str
    defense_phrase: str
    twist: str
    sentence_guilty: str
    sentence_innocent: str


# Keep the case deck strictly server-side. All characters and situations are fictional.
CASES = (
    Case(
        id="descanse-em-paz-apos-os-anuncios",
        title="Descanse em paz, após os anúncios",
        category="Direito Funerário",
        defendant_role="Dono da funerária Último Clique",
        charge="Lucrar com o luto em transmissão de velório",
        accusation=(
            "O dono da funerária Último Clique vendeu um velório com transmissão gratuita pela internet. "
            "No meio da homenagem dos netos, a imagem congelou e entrou um comercial de colchões. "
            "A família o acusa de lucrar com o luto."
        ),
        prosecutor_evidence=(
            "O botão de pular o anúncio custava R$ 49,90.",
            "A funerária cobrou de cada parente separadamente.",
        ),
        defendant_confession="Foi você quem escolheu a falecida como garota-propaganda.",
        defense_thesis="Sustente que o anúncio democratizou o acesso ao luto.",
        defense_phrase="Minha mãe teria feito de graça.",
        twist=(
            "O júri recebe uma captura da tela de cobrança. Ao clicar em 'Pular anúncio', "
            "o filho mais velho teve que responder à pergunta: "
            "'Sua mãe esperou nove meses por você. Você não pode esperar 30 segundos por ela?'"
        ),
        sentence_guilty=(
            "Condeno o réu a devolver os R$ 548,90 à família. "
            "Para ouvir a fundamentação desta sentença, aguarde o fim do anúncio."
        ),
        sentence_innocent=(
            "Absolvido. Este tribunal reconhece o direito constitucional ao luto com patrocínio "
            "e informa que a próxima audiência tem oferta especial em colchões."
        ),
    ),
    Case(
        id="a-vaga-era-pra-ontem",
        title="A vaga era pra ontem",
        category="Direito Corporativo",
        defendant_role="Diretor de RH da empresa",
        charge="Publicar vaga do funcionário antes de avisar a família da morte",
        accusation=(
            "O diretor de RH de uma empresa publicou a vaga de um funcionário antes de avisar a família "
            "que ele tinha morrido no escritório. O anúncio entrou no ar enquanto a ambulância ainda saía da garagem."
        ),
        prosecutor_evidence=(
            "A descrição da vaga pedia alguém com 'energia de sobra e disposição para dar a vida pela equipe'.",
            "O aviso de desligamento foi enviado para o e-mail pessoal do falecido com a etiqueta 'sem justa causa'.",
        ),
        defendant_confession="Você usou a conta do falecido pra divulgar a vaga no LinkedIn.",
        defense_thesis="Prove que a empresa respeitou o luto da família ao esperar até segunda-feira pra dar a notícia.",
        defense_phrase="O boleto da firma não tira folga só porque alguém faleceu.",
        twist="A viúva se candidatou. O RH recusou por considerar antiético contratar parentes.",
        sentence_guilty=(
            "Condeno o réu a pagar três salários de indenização e atualizar o próprio status no LinkedIn "
            "para 'Aberto a propostas no regime fechado'."
        ),
        sentence_innocent=(
            "Absolvido. A corte elogia a agilidade do processo seletivo "
            "e informa que a vaga de réu para a próxima rodada já está aberta."
        ),
    ),
    Case(
        id="o-ceu-e-o-limite-do-cartao",
        title="O céu é o limite do cartão",
        category="Estelionato Espiritual",
        defendant_role="Médium da linha direta",
        charge="Estelionato espiritual com cobrança por minuto",
        accusation=(
            "Um médium cobra por minuto pra colocar famílias em contato com parentes mortos. "
            "Toda sessão começa com oito minutos de música de espera. "
            "Os clientes o acusam de estelionato espiritual."
        ),
        prosecutor_evidence=(
            "A tabela de preços cobrava adicional noturno para espíritos que faleceram antes de 1990.",
            "A música de espera era um arquivo de MP3 chamado 'flauta_pan_enrolacao_10min.mp3'.",
        ),
        defendant_confession="É você quem faz todas as vozes. Inclusive a do cachorro.",
        defense_thesis="Convença o júri de que, se o atendimento fosse imediato, seria um sinal claro de fraude.",
        defense_phrase="Do outro lado também existe fila, Excelência.",
        twist="Uma cliente reconheceu a voz do marido e pediu pra voltar pra música.",
        sentence_guilty=(
            "Condeno o réu a devolver cada centavo cobrado na música de espera. "
            "O alvará de soltura sairá assim que o próximo atendente espiritual estiver disponível."
        ),
        sentence_innocent=(
            "Absolvido. Este tribunal confirma que oito minutos de flauta pan "
            "ainda é um tempo de espera menor do que o do plano de saúde."
        ),
    ),
    Case(
        id="filho-unico-ate-a-abertura-do-envelope",
        title="Filho único até a abertura do envelope",
        category="Direito Sucessório",
        defendant_role="Dono do laboratório de DNA",
        charge="Vender teste de DNA na porta de um velório",
        accusation=(
            "O dono de um laboratório montou uma barraca de testes de DNA na saída de um velório. "
            "A promoção acabava dez minutos antes da leitura do testamento. "
            "A família o processa por transformar o enterro num balcão de negócios."
        ),
        prosecutor_evidence=(
            "O banner da barraca dizia 'Descubra se o choro vale a pena' com desconto no Pix.",
            "O laboratório vendeu um pacote expresso com entrega do laudo diretamente na mesa do tabelião.",
        ),
        defendant_confession="Você sabia exatamente quantos kits levar porque também era filho do falecido.",
        defense_thesis="Sustente que nenhum outro serviço prestado naquele dia reuniu tantos membros da família.",
        defense_phrase="Amor de pai não tem preço, mas o cotonete tem custo.",
        twist="O único resultado negativo foi o do rapaz que bancou o enterro.",
        sentence_guilty=(
            "Condeno o réu a dividir o lucro da barraca em partes iguais com todos os herdeiros. "
            "Os novos primos serão notificados por WhatsApp."
        ),
        sentence_innocent=(
            "Absolvido. A corte entende que o réu apenas prestou utilidade pública "
            "e economizou três anos de briga no inventário."
        ),
    ),
    Case(
        id="alta-por-obito",
        title="Alta por óbito",
        category="Saúde & Lucro",
        defendant_role="Diretor do hospital",
        charge="Dar alta por morte para lucrar com redução da fila cirúrgica",
        accusation=(
            "O diretor de um hospital ganhou um bônus por reduzir a fila de cirurgia. "
            "Ele mandou a equipe ligar primeiro pros pacientes que estavam esperando havia mais de dez anos "
            "e dar baixa em quem já tinha morrido."
        ),
        prosecutor_evidence=(
            "A planilha interna registrava os falecidos na coluna 'Curados por força maior'.",
            "O diretor recebeu um troféu de gestão eficiente com a frase 'Zerando filas, salvando planilhas'.",
        ),
        defendant_confession="Você ainda mandou às famílias uma pesquisa de satisfação perguntando se o paciente voltaria ao hospital.",
        defense_thesis="Demonstre que o diretor foi o primeiro gestor a se preocupar com o destino dessas pessoas.",
        defense_phrase="Tecnicamente, ninguém daquela lista está mais sentindo dor.",
        twist="A diretoria contabilizou o silêncio dos mortos como ausência de reclamações e dobrou o bônus.",
        sentence_guilty=(
            "Condeno o réu a devolver o bônus e aguardar a análise do recurso "
            "na mesma fila de cirurgia que ele administrou."
        ),
        sentence_innocent=(
            "Absolvido. Este tribunal arquiva o processo com nota dez na pesquisa de satisfação, "
            "já que nenhum falecido apresentou recurso."
        ),
    ),
    Case(
        id="ate-que-a-morte-nos-de-desconto",
        title="Até que a morte nos dê desconto",
        category="Turismo de Risco",
        defendant_role="Dono da agência de viagens",
        charge="Vender lua de mel com seguro contra viuvez",
        accusation=(
            "O dono de uma agência de viagens vendeu pacotes de lua de mel com seguro contra viuvez. "
            "Se um dos dois morresse durante a viagem, o sobrevivente ganhava uma segunda lua de mel grátis."
        ),
        prosecutor_evidence=(
            "O contrato exigia que o sobrevivente marcasse a agência na foto do segundo casamento.",
            "A cláusula de cobertura incluía um bônus de café da manhã se o acidente fosse em passeio radical.",
        ),
        defendant_confession="Você aceitava indicar o próximo acompanhante já no ato da compra.",
        defense_thesis="Explique por que oferecer o benefício com validade de 30 dias ajuda a pessoa a superar o luto.",
        defense_phrase="Ninguém merece ficar preso no passado com duas passagens aéreas na mão.",
        twist="Os dois noivos preencheram esse campo. Escolheram a mesma pessoa.",
        sentence_guilty=(
            "Condeno o réu a pagar indenização ao casal e passar trinta dias de férias em regime fechado, "
            "sem direito a acompanhante."
        ),
        sentence_innocent=(
            "Absolvido. O tribunal reconhece a visão romântica do réu "
            "e lembra que o voucher da segunda lua de mel vence na próxima terça."
        ),
    ),
    Case(
        id="voo-em-pe-com-vista-pro-caos",
        title="Voo em pé com vista pro caos",
        category="Aviação de Baixo Custo",
        defendant_role="CEO da companhia aérea Quase Lá",
        charge="Vender passagens no banheiro do avião em voos comerciais",
        accusation=(
            "O CEO da companhia aérea Quase Lá lançou a tarifa 'Respiro Econômico', vendendo bilhetes no banheiro "
            "do avião para voos de até quatro horas. Os passageiros o denunciaram depois que um homem ficou preso "
            "em turbulência segurando a pia."
        ),
        prosecutor_evidence=(
            "A passagem custava R$ 199, mas o uso da descarga era cobrado à parte como serviço de bordo.",
            "O manual dos comissários proibia outros passageiros de usar o banheiro se o assento já estivesse ocupado.",
        ),
        defendant_confession="Você batia na porta de vinte em vinte minutos para perguntar se o passageiro queria comprar amendoim.",
        defense_thesis="Sustente que viajar no banheiro oferece mais privacidade e espaço para as pernas do que a classe executiva.",
        defense_phrase="Pelo menos ele tinha pia privativa e espelho o voo inteiro.",
        twist=(
            "A companhia recebeu uma multa da agência reguladora e transformou o valor "
            "em uma nova taxa chamada 'Adicional de Gravidade'."
        ),
        sentence_guilty=(
            "Condeno o réu a ressarcir todos os passageiros e cumprir pena em cela sem janela, "
            "com direito a uma bagagem de mão de até dois quilos."
        ),
        sentence_innocent=(
            "Absolvido. A corte entende que viajar no banheiro ainda é mais confortável "
            "do que ficar no assento do meio sem reclinar."
        ),
    ),
    Case(
        id="buffet-de-despedida-por-quilo",
        title="Buffet de despedida por quilo",
        category="Direito do Consumidor",
        defendant_role="Gerente do restaurante por quilo",
        charge="Pesar cliente passando mal na cadeira para recalcular o buffet",
        accusation=(
            "O gerente de um restaurante por quilo instalou uma balança escondida sob a cadeira de um cliente "
            "que passava mal no salão. Enquanto o homem aguardava o socorro, o gerente recalculou a conta "
            "alegando que o cliente ainda tinha comida no prato."
        ),
        prosecutor_evidence=(
            "A comanda impressa trazia um acréscimo de R$ 18,40 listado como 'taxa de ocupação de mesa em emergência'.",
            "O gerente só destrancou a catraca para os paramédicos depois que alguém passou o cartão de débito.",
        ),
        defendant_confession="Você aproveitou o tumulto pra pesar a bolsa da esposa dele junto com o prato.",
        defense_thesis="Prove que o gerente apenas evitou um calote disfarçado de crise médica e protegeu a integridade fiscal da casa.",
        defense_phrase="O enfarte passa, mas o prejuízo da picanha fica no caixa.",
        twist="O laudo médico revelou que o cliente só passou mal por causa do strogonoff vencido do próprio restaurante.",
        sentence_guilty=(
            "Condeno o réu a fechar o buffet por trinta dias e pagar uma indenização "
            "calculada no preço do quilo de domingo."
        ),
        sentence_innocent=(
            "Absolvido. Este tribunal lembra que a comanda perdida custa cem reais, "
            "mesmo que o portador esteja numa maca."
        ),
    ),
    Case(
        id="demissao-por-desenho-animado",
        title="Demissão por desenho animado",
        category="Inovação Imoral",
        defendant_role="Fundador da startup de demissões",
        charge="Demitir funcionários com vídeo musical de esquilo animado",
        accusation=(
            "O fundador de uma startup de tecnologia criou um aplicativo que terceiriza demissões "
            "usando vídeos animados de bichinhos fofos. Um engenheiro com doze anos de casa descobriu "
            "que estava desempregado por um esquilo cantando um jingle alegre."
        ),
        prosecutor_evidence=(
            "O vídeo terminava com chuva de confete digital e a frase 'Parabéns pela promoção para o mercado aberto!'.",
            "O aplicativo cobrava extra para o esquilo bloquear o crachá do funcionário no meio do refrão.",
        ),
        defendant_confession="Você testou o aplicativo demitindo o próprio tio no dia do aniversário dele pra gravar o depoimento pro site.",
        defense_thesis="Convença o júri de que receber uma demissão cantada por um esquilo reduz o trauma emocional e humaniza o corte de custos.",
        defense_phrase="Ninguém consegue ficar triste ouvindo um roedor afinar em dó maior.",
        twist=(
            "O ex-funcionário usou o mesmo aplicativo para demitir a própria esposa do casamento, "
            "e a startup republicou o caso como história de sucesso."
        ),
        sentence_guilty=(
            "Condeno o réu a pagar danos morais e assistir seis horas seguidas ao jingle do esquilo "
            "enquanto devolve o crachá da liberdade."
        ),
        sentence_innocent=(
            "Absolvido. A corte aprova a disrupção do desemprego "
            "e pede que a sentença da próxima audiência venha com dancinha."
        ),
    ),
    Case(
        id="aluguel-por-temporada-no-jazigo",
        title="Aluguel por temporada no jazigo",
        category="Direito Imobiliário",
        defendant_role="Herdeiro do jazigo de luxo",
        charge="Sublocar gavetas de jazigo por temporada em aplicativo",
        accusation=(
            "O herdeiro de um jazigo luxuoso passou a sublocar gavetas vazias por temporada em um aplicativo "
            "de hospedagem alternativa. As famílias descobriram o esquema quando dois defuntos apareceram "
            "agendados para o mesmo fim de semana."
        ),
        prosecutor_evidence=(
            "O anúncio descrevia o túmulo como 'espaço silencioso, vizinhança tranquila e excelente ventilação subterrânea'.",
            "O réu cobrava taxa de limpeza de R$ 600 caso a família deixasse flores naturais murcharem no mármore.",
        ),
        defendant_confession="Você deu nota baixa pra uma viúva porque ela chorou alto demais e atrapalhou o descanso dos outros inquilinos.",
        defense_thesis="Sustente que manter um jazigo ocioso em pleno centro urbano é um desperdício imobiliário resolvido com economia compartilhada.",
        defense_phrase="Morto parado não gera renda, Excelência.",
        twist=(
            "O aplicativo não baniu o anúncio; promoveu o réu a 'Superanfitrião do Além' "
            "porque nenhum hóspede nunca reclamou do barulho."
        ),
        sentence_guilty=(
            "Condeno o réu a devolver os aluguéis e receber avaliação de uma estrela no histórico criminal, "
            "com comentário público da juíza."
        ),
        sentence_innocent=(
            "Absolvido. Este tribunal reconhece que o déficit habitacional chegou à eternidade "
            "e agradece pela taxa de limpeza dispensada."
        ),
    ),
    Case(
        id="buffet-bloqueado-no-altar",
        title="Buffet bloqueado no altar",
        category="Direito de Família",
        defendant_role="Cerimonialista do casamento",
        charge="Trancar 200 convidados no casamento por dívida de padrinho",
        accusation=(
            "Um cerimonialista travou as portas do salão de festas e desligou o ar-condicionado durante um casamento "
            "porque o padrinho do noivo não pagou a cota do presente coletivo. Duzentos convidados ficaram trancados "
            "ouvindo o DJ tocar somente propagandas da empresa."
        ),
        prosecutor_evidence=(
            "Um QR Code gigante foi projetado em cima do bolo com a barra de progresso da dívida em tempo real.",
            "Os garçons receberam ordem de recolher os bem-casados das mãos das crianças até o Pix cair.",
        ),
        defendant_confession="O padrinho já tinha pago na sexta-feira; você só não viu porque o comprovante caiu no spam.",
        defense_thesis="Demonstre que o sequestro relâmpago do buffet fortaleceu os laços entre os convidados e ensinou educação financeira ao casal.",
        defense_phrase="Se o amor supera tudo, também supera trinta e oito graus sem open bar.",
        twist=(
            "Os noivos desistiram da festa, mas o padrinho se apaixonou pela chefe do buffet dentro da sala trancada "
            "e fechou contrato para o ano seguinte."
        ),
        sentence_guilty=(
            "Condeno o réu a indenizar os noivos e devolver cada bem-casado com juros, "
            "correção monetária e cobertura de glacê."
        ),
        sentence_innocent=(
            "Absolvido. A corte entende que trancar duzentas pessoas sem ar-condicionado "
            "ainda é menos doloroso do que ouvir o discurso de um tio bêbado."
        ),
    ),
    Case(
        id="mindset-milionario-no-bercario",
        title="Mindset milionário no berçário",
        category="Direito Educacional",
        defendant_role="Dono da creche de elite",
        charge="Trocar soneca de bebês por palestras de produtividade",
        accusation=(
            "O dono de uma creche de elite foi denunciado por substituir o horário da soneca por palestras "
            "de produtividade para bebês de um ano. Pais revoltados descobriram que as crianças recebiam notas "
            "de desempenho baseadas no tempo que levavam pra empilhar blocos."
        ),
        prosecutor_evidence=(
            "O boletim bimestral classificou um bebê de quatorze meses como 'acomodado e sem visão de longo prazo'.",
            "A creche vendia mamadeiras com a frase 'Quem dorme demais perde o primeiro milhão'.",
        ),
        defendant_confession="Você colocou o filho do prefeito em plano de recuperação de performance porque ele chorou durante o gráfico de metas.",
        defense_thesis="Prove que o mercado de trabalho está competitivo demais para desperdiçar dois anos de vida tirando cochilo à tarde.",
        defense_phrase="Com dois anos de idade meu concorrente já sabia falar inglês e cobrar juros.",
        twist=(
            "Os pais que abriram o processo não retiraram os filhos da creche; "
            "só pediram desconto na mensalidade porque a criança ainda não abriu CNPJ."
        ),
        sentence_guilty=(
            "Condeno o réu a encerrar o curso de coaching infantil e cumprir quinze dias "
            "de soneca obrigatória sem celular."
        ),
        sentence_innocent=(
            "Absolvido. Este tribunal reconhece o mérito pedagógico da creche "
            "e pede que os bebês enviem currículo assim que aprenderem a andar."
        ),
    ),
    Case(
        id="bingo-da-anestesia",
        title="Bingo da anestesia",
        category="Saúde & Lucro",
        defendant_role="Presidente do plano de saúde",
        charge="Sortear cobertura de cirurgia em roleta de aplicativo",
        accusation=(
            "O presidente de uma operadora de saúde lançou o plano 'Sorte Boa', em que o paciente gira uma roleta "
            "no aplicativo para saber se o convênio vai cobrir a cirurgia ou apenas o curativo. "
            "Um segurado com apendicite caiu na casa 'Tente novamente amanhã'."
        ),
        prosecutor_evidence=(
            "A roleta tinha dezesseis fatias de 'Chá de boldo em casa' e apenas uma fatia minúscula de 'Internação completa'.",
            "Quem assistia a três anúncios seguidos no corredor do pronto-socorro ganhava direito a girar de novo.",
        ),
        defendant_confession="Você programou a roleta para nunca parar em cirurgia nos feriados prolongados.",
        defense_thesis="Explique por que transformar a autorização médica em jogo de azar reduz a ansiedade na sala de espera e torna o plano acessível.",
        defense_phrase="A saúde já é uma loteria, a gente só deixou o design mais honesto.",
        twist=(
            "Um paciente conseguiu tirar o prêmio máximo da roleta, mas a operadora negou a cirurgia "
            "alegando que ele usou um dedo não cadastrado na biometria."
        ),
        sentence_guilty=(
            "Condeno o réu a cobrir o tratamento integral do paciente e girar uma roleta "
            "onde todas as casas dizem 'Indenização máxima'."
        ),
        sentence_innocent=(
            "Absolvido. A corte entende que a transparência da roleta ainda supera "
            "a burocracia dos planos tradicionais que dizem não por escrito."
        ),
    ),
    Case(
        id="cativeiro-maromba",
        title="Cativeiro maromba",
        category="Direito do Consumidor",
        defendant_role="Dono da rede de academias",
        charge="Trancar alunos na academia até queimarem 400 calorias",
        accusation=(
            "O proprietário de uma rede de academias criou uma catraca inteligente que só libera a saída do aluno "
            "depois que ele queima quatrocentas calorias registradas no aplicativo. "
            "Uma advogada perdeu uma audiência porque ficou presa na esteira por quarenta minutos."
        ),
        prosecutor_evidence=(
            "O contrato tinha uma cláusula chamada 'Frango não sai cedo' em fonte tamanho quatro.",
            "Quem tentava cancelar a matrícula precisava vencer o instrutor-chefe numa queda de braço filmada.",
        ),
        defendant_confession="Você travava a catraca manualmente quando via alguém olhando o celular entre as séries.",
        defense_thesis="Sustente que o cárcere privado fitness foi um favor pedido implicitamente por todos que pagam academia em janeiro e somem em fevereiro.",
        defense_phrase="Ninguém me processou pelo bíceps que ganhou naquela tarde.",
        twist=(
            "O botão de emergência da porta realmente abria a catraca, mas disparava uma sirene "
            "anunciando 'DESISTENTE DETECTADO' para todo o bairro."
        ),
        sentence_guilty=(
            "Condeno o réu a destravar as catracas imediatamente e pagar indenização "
            "equivalente a doze meses de plano anual sem direito a cancelamento fácil."
        ),
        sentence_innocent=(
            "Absolvido. Este tribunal declara que a advogada chegou atrasada, mas com o cardio em dia, "
            "o que já é mais do que a maioria do júri."
        ),
    ),
    Case(
        id="bolao-da-bengala",
        title="Bolão da bengala",
        category="Jogos & Contravenção",
        defendant_role="Administrador da casa de repouso",
        charge="Organizar apostas clandestinas em corrida de idosos ao refeitório",
        accusation=(
            "O administrador de uma casa de repouso organizou uma liga clandestina de apostas sobre qual morador "
            "chegaria primeiro ao refeitório no dia do pudim. As famílias descobriram tudo quando viram um telão "
            "com cotações ao vivo atrás da mesa do bingo."
        ),
        prosecutor_evidence=(
            "Um caderno apreendido listava andadores turbinados com rodinhas de patins na categoria 'peso leve'.",
            "Os enfermeiros cobravam comissão de dez por cento por informação privilegiada sobre quem tinha cochilado depois do almoço.",
        ),
        defendant_confession="Você apagou a luz do corredor uma vez só pra derrubar a favorita que estava pagando oito pra um.",
        defense_thesis="Convença o júri de que o campeonato clandestino devolveu o espírito competitivo aos idosos e fez a fisioterapia render o triplo.",
        defense_phrase="Nunca vi um joelho operado correr tão bonito por um pudim de leite.",
        twist=(
            "A investigação descobriu que a dona Nair, de 91 anos, era a maior apostadora da casa "
            "e faturava mais do que a própria administração."
        ),
        sentence_guilty=(
            "Condeno o réu a encerrar a banca de apostas e servir pudim sem fila pelo resto do ano, "
            "sob supervisão direta da dona Nair."
        ),
        sentence_innocent=(
            "Absolvido. A corte reconhece os benefícios cardiovasculares da competição "
            "e pergunta baixinho quanto está pagando a favorita de quinta-feira."
        ),
    ),
    Case(
        id="taro-da-falencia",
        title="Tarô da falência",
        category="Estelionato Espiritual",
        defendant_role="Influenciador financeiro",
        charge="Vender fundo de investimentos operado por um gato",
        accusation=(
            "Um influenciador financeiro vendeu um fundo de investimentos cujas decisões eram tomadas por um gato "
            "escolhendo potes de ração com nomes de ações. Quando os investidores perderam oitenta por cento "
            "do dinheiro, ele alegou que o mercado estava em Mercúrio retrógrado."
        ),
        prosecutor_evidence=(
            "O contrato de risco chamava a estratégia de 'Análise Felina Quantitativa de Alta Frequência'.",
            "A taxa de administração cobrava R$ 40 mil por mês para comprar sachê importado pro analista-chefe.",
        ),
        defendant_confession="O gato fugiu no terceiro mês; desde então você decidia tudo jogando moeda no banheiro.",
        defense_thesis="Prove que o método do gato teve um desempenho estatisticamente igual ao de vários bancos tradicionais, com muito mais carisma.",
        defense_phrase="Pelo menos o gato nunca cobrou bônus milionário depois de quebrar o fundo.",
        twist=(
            "O gato foi encontrado na casa de um ex-cliente e, nos seis meses seguintes, "
            "os potes que ele escolheu valorizaram trezentos por cento."
        ),
        sentence_guilty=(
            "Condeno o réu a devolver o dinheiro dos investidores e transferir a gestão "
            "do próprio patrimônio para a pata direita do felino."
        ),
        sentence_innocent=(
            "Absolvido. Este tribunal conclui que quem confia a aposentadoria a um pote de ração "
            "merece o resultado da carteira."
        ),
    ),
    Case(
        id="reality-show-do-testamento",
        title="Reality show do testamento",
        category="Direito Sucessório",
        defendant_role="Milionário excêntrico",
        charge="Fingir doença terminal para transmitir disputa pela herança",
        accusation=(
            "Um milionário excêntrico fingiu estar em estado terminal para reunir seis sobrinhos numa mansão isolada "
            "e transmitir a disputa pela herança em um canal pago. Durante três dias, os parentes enfrentaram provas "
            "humilhantes valendo porcentagens da fazenda."
        ),
        prosecutor_evidence=(
            "A prova final exigia que cada sobrinho declarasse ao vivo qual primo merecia menos amor da família.",
            "O milionário vendeu pacotes de assinatura para os próprios funcionários assistirem aos patrões chorando na lama.",
        ),
        defendant_confession="Você nunca pretendeu deixar um centavo pra ninguém; o testamento já estava no nome do seu papagaio desde 2019.",
        defense_thesis="Sustente que o réu apenas revelou o caráter verdadeiro dos sobrinhos e promoveu o reencontro mais sincero da história da família.",
        defense_phrase="Quem não aguenta três dias de gincana não merece herdar um trator.",
        twist=(
            "Mesmo depois de descobrir a farsa, quatro sobrinhos assinaram contrato para a segunda temporada "
            "em troca de dez por cento da audiência."
        ),
        sentence_guilty=(
            "Condeno o réu a pagar indenização por danos morais aos sobrinhos "
            "e dividir a receita do pay-per-view com o papagaio herdeiro."
        ),
        sentence_innocent=(
            "Absolvido. A corte entende que o entretenimento superou o dano familiar "
            "e renova o processo para a segunda temporada."
        ),
    ),
    Case(
        id="sindico-com-poder-de-veto",
        title="Síndico com poder de veto",
        category="Direito Condominial",
        defendant_role="Síndico do condomínio",
        charge="Bloquear elevador por biometria para opositores do prédio",
        accusation=(
            "O síndico de um prédio residencial instalou reconhecimento facial nos elevadores para bloquear o acesso "
            "de moradores que votaram contra ele na assembleia. Um idoso do décimo segundo andar precisou subir "
            "de escada carregando compras por duas semanas."
        ),
        prosecutor_evidence=(
            "O visor do elevador exibia a mensagem 'Acesso negado: repense seu voto na próxima reunião'.",
            "O síndico usou o fundo de reserva do prédio para comprar um retrato pintado a óleo de si mesmo na portaria.",
        ),
        defendant_confession="Você também programou o interfone dos opositores pra tocar o hino do condomínio às seis da manhã.",
        defense_thesis="Demonstre que a medida incentivou a participação democrática nas assembleias e reduziu em quarenta por cento a conta de luz dos elevadores.",
        defense_phrase="Escada fortalece a panturrilha e acalma a oposição.",
        twist=(
            "Quando o síndico tentou entrar no próprio elevador com o rosto inchado depois de arrancar um siso, "
            "o sistema não o reconheceu e o mandou subir de escada."
        ),
        sentence_guilty=(
            "Condeno o réu a perder o cargo de síndico, remover o quadro da portaria "
            "e subir doze andares carregando os autos deste processo."
        ),
        sentence_innocent=(
            "Absolvido. Este tribunal considera o regime condominial dentro da normalidade brasileira "
            "e recomenda sapatos confortáveis à oposição."
        ),
    ),
    Case(
        id="harmonizacao-no-modo-surpresa",
        title="Harmonização no modo surpresa",
        category="Saúde & Lucro",
        defendant_role="Dono da clínica de estética",
        charge="Cobrar harmonização facial antes do cliente ver o resultado",
        accusation=(
            "O dono de uma clínica de estética ofereceu preenchimento facial com setenta por cento de desconto no pacote "
            "'Confie no Processo', em que o cliente só podia olhar no espelho depois de assinar a quitação no caixa. "
            "Doze pacientes saíram com o queixo idêntico ao de um personagem de desenho animado."
        ),
        prosecutor_evidence=(
            "Os espelhos da sala de atendimento foram cobertos com cartazes dizendo 'A beleza está nos olhos de quem pagou'.",
            "O recibo trazia um termo afirmando que simetria facial era um item opcional sujeito à disponibilidade de estoque.",
        ),
        defendant_confession="Você ficou sem produto na metade de um rosto e completou o outro lado com gel de cabelo vencido pra não perder o horário.",
        defense_thesis="Explique por que o resultado padronizado criou uma identidade visual marcante e poupou os clientes da indecisão estética.",
        defense_phrase="Beleza é relativa, mas um queixo geométrico impõe respeito na rua.",
        twist=(
            "Três clientes que abriram o processo acabaram virando influenciadores digitais com o novo rosto "
            "e tentaram patentear o formato do queixo."
        ),
        sentence_guilty=(
            "Condeno o réu a arcar com a reconstrução facial das vítimas "
            "e cumprir pena sem direito a filtro nas fotos do prontuário."
        ),
        sentence_innocent=(
            "Absolvido. A corte entende que quem compra harmonização facial em promoção relâmpago "
            "assume o risco artístico do resultado."
        ),
    ),
    Case(
        id="alibi-plus-com-entrega-em-casa",
        title="Álibi Plus com entrega em casa",
        category="Inovação Imoral",
        defendant_role="Criador do app Álibi Plus",
        charge="Vender álibis falsos que sabotaram almoços de família",
        accusation=(
            "O criador do aplicativo Álibi Plus passou a vender fotos falsas em restaurantes, recibos de oficina "
            "e ligações de emergência forjadas para ajudar assinantes a fugir de compromissos familiares. "
            "O caso foi parar na justiça quando metade de uma família usou o mesmo álibi no mesmo almoço de domingo."
        ),
        prosecutor_evidence=(
            "O plano ouro incluía um ator terceirizado que ligava gritando 'o servidor caiu' em qualquer horário.",
            "O banco de dados usou a mesma foto de pneu furado para seis parentes que moravam em estados diferentes.",
        ),
        defendant_confession="Você vendeu o histórico de mentiras de um assinante pra esposa dele quando o cartão do plano atrasou.",
        defense_thesis="Sustente que o aplicativo evitou brigas irreparáveis em almoços de domingo e manteve a paz de milhares de famílias brasileiras.",
        defense_phrase="Uma mentira bem editada salva mais casamentos do que terapia.",
        twist=(
            "A avó que organizou o almoço também era assinante do plano ouro "
            "e só foi descoberta porque mandou a mesma foto do pneu furado no grupo da família."
        ),
        sentence_guilty=(
            "Condeno o réu a devolver as mensalidades e comparecer a todos os almoços de domingo "
            "da família denunciante sem direito a celular."
        ),
        sentence_innocent=(
            "Absolvido. Este tribunal arquiva o processo por falta de tempo, "
            "pois o servidor do fórum acabou de cair misteriosamente."
        ),
    ),
    Case(
        id="vazamento-com-cupom-de-desconto",
        title="Vazamento com cupom de desconto",
        category="Direito Corporativo",
        defendant_role="CEO da mineradora de dados",
        charge="Compensar vazamento de 4 milhões de clientes com cupom de 5%",
        accusation=(
            "O CEO de uma mineradora de dados vazou senhas, endereços e faturas de cartão de quatro milhões de clientes. "
            "Para encerrar o escândalo, ele enviou a cada vítima um pedido de desculpas "
            "assinado digitalmente e um cupom de cinco por cento na assinatura premium da própria empresa."
        ),
        prosecutor_evidence=(
            "O cupom só funcionava se o cliente cadastrasse um novo cartão de crédito no site ainda vulnerável.",
            "O comunicado oficial chamou o vazamento de 'compartilhamento involuntário de experiências digitais'.",
        ),
        defendant_confession="Os dados vazaram porque você deixou a senha do banco principal como 'admin123' num post-it atrás da live da empresa.",
        defense_thesis="Convença o júri de que o cupom de desconto demonstrou humildade corporativa e incentivou os clientes a adotarem senhas mais criativas.",
        defense_phrase="Quem não tem nada a esconder não se incomoda de ver o CPF no fórum russo.",
        twist=(
            "Os invasores que roubaram o banco de dados enviaram um e-mail aos clientes "
            "oferecendo um serviço de proteção mais barato e com atendimento mais rápido."
        ),
        sentence_guilty=(
            "Condeno o réu a indenizar as vítimas em dinheiro vivo, sem cupons, "
            "e trocar todas as senhas do presídio com no mínimo dezesseis caracteres."
        ),
        sentence_innocent=(
            "Absolvido. A corte elogia a coragem do réu "
            "e aproveita para perguntar se o cupom de cinco por cento ainda está válido."
        ),
    ),
    Case(
        id="dizimo-no-debito-automatico",
        title="Dízimo no débito automático",
        category="Estelionato Espiritual",
        defendant_role="Líder da congregação moderna",
        charge="Cobrar dízimo por minuto em maquininha acoplada ao banco",
        accusation=(
            "O líder de uma congregação moderna substituiu a cesta de ofertas por uma maquininha de cartão "
            "acoplada ao banco da igreja que cobrava por minuto sentado durante o sermão. "
            "Fiéis denunciaram que o botão de encerrar a contribuição ficava escondido embaixo do assento."
        ),
        prosecutor_evidence=(
            "Quem se levantava antes da bênção final recebia uma cobrança de 'taxa de abandono espiritual'.",
            "O painel atrás do altar exibia o ranking dos três maiores pagantes da noite com efeitos sonoros de cassino.",
        ),
        defendant_confession="Você esticou o sermão de domingo por duas horas extras só porque o aluguel da sua lancha vencia na segunda.",
        defense_thesis="Prove que a cobrança proporcional ao tempo sentado estimula a pontualidade e garante transparência absoluta na arrecadação.",
        defense_phrase="A salvação é gratuita, mas o estofado do banco tem desgaste.",
        twist=(
            "O fiel que liderou o ranking durante seis meses era o auditor da Receita Federal "
            "reunindo comprovantes fiscais para a denúncia."
        ),
        sentence_guilty=(
            "Condeno o réu a restituir as contribuições e leiloar a lancha, "
            "cuja posse passa a integrar o patrimônio da fé pública."
        ),
        sentence_innocent=(
            "Absolvido. Este tribunal reconhece o modelo por assinatura celestial "
            "e lembra que a audiência já passou de trinta minutos no taxímetro."
        ),
    ),
    Case(
        id="toboagua-sem-previsao-de-pouso",
        title="Toboágua sem previsão de pouso",
        category="Turismo de Risco",
        defendant_role="Dono do parque aquático",
        charge="Inaugurar toboágua gigante sem piscina no fim da descida",
        accusation=(
            "O dono de um parque aquático inaugurou o maior toboágua da América Latina antes de construir a piscina "
            "no final da descida. Os primeiros dez visitantes frearam num monte de colchões velhos "
            "cobertos com lona azul pintada de água."
        ),
        prosecutor_evidence=(
            "O folheto prometia 'adrenalina do início ao impacto' sem mencionar a ausência de piscina.",
            "Na fila do brinquedo, um funcionário recolhia os celulares dos visitantes para impedir filmagens da aterrissagem.",
        ),
        defendant_confession="Você testou o brinquedo com um saco de cimento na véspera; o saco rasgou inteiro e você abriu o parque mesmo assim.",
        defense_thesis="Demonstre que economizar milhões de litros de água na inauguração foi uma decisão ecológica pioneira que salvou os turistas de afogamento.",
        defense_phrase="Ninguém morreu afogado no meu parque, Excelência.",
        twist=(
            "Um dos turistas acidentados gostou tanto da queda seca que pagou para descer mais três vezes "
            "e pediu emprego de salva-vidas."
        ),
        sentence_guilty=(
            "Condeno o réu a interditar o parque e inaugurar pessoalmente o próximo brinquedo, "
            "sem colchões e sem lona azul."
        ),
        sentence_innocent=(
            "Absolvido. A corte parabeniza o réu pelo recorde zero de afogamentos "
            "e recomenda apenas um tapete mais macio na próxima temporada."
        ),
    ),
    Case(
        id="velorio-em-formato-de-leilao",
        title="Velório em formato de leilão",
        category="Direito Funerário",
        defendant_role="Inventariante da família",
        charge="Leiloar móveis e joias da falecida dentro do próprio velório",
        accusation=(
            "O inventariante de uma família rica organizou um leilão silencioso dos móveis e joias da falecida "
            "dentro da própria capela do velório. Os convidados recebiam uma plaquinha numerada na entrada "
            "junto com o lenço de papel."
        ),
        prosecutor_evidence=(
            "O catálogo distribuído no salão trazia etiquetas de lance mínimo coladas nos castiçais ao lado do caixão.",
            "O inventariante cobrou cinco por cento de comissão sobre o anel de noivado que a neta arrematou chorando.",
        ),
        defendant_confession="Você deu lances falsos com um celular escondido no bolso só pra inflacionar o preço da cristaleira pra sua própria irmã.",
        defense_thesis="Explique por que leiloar os bens durante o velório evitou dez anos de briga judicial e manteve as memórias da falecida em circulação.",
        defense_phrase="Chorar na frente da cristaleira de graça não paga o imposto do inventário.",
        twist=(
            "O maior comprador da noite não era da família; era o vizinho do prédio ao lado "
            "que só entrou pelo café e saiu com o relógio de ouro do avô."
        ),
        sentence_guilty=(
            "Condeno o réu a anular todos os arremates, devolver as comissões "
            "e ouvir o martelo deste tribunal bater uma última vez: vendido para o regime fechado."
        ),
        sentence_innocent=(
            "Absolvido. Este tribunal elogia a liquidez imediata do espólio "
            "e abre o lance mínimo da próxima audiência em um ponto no placar."
        ),
    ),
)


class Tribunal:
    def __init__(self):
        self.rounds = 3
        self.twists = True
        self.timed = True
        self.deck = []
        self.reset()

    def reset(self):
        self.main_counts = {}
        self.last_roles = {}
        self._prev_role = {}
        self.history = []
        self._clear_case()

    def _clear_case(self):
        self.case = None
        self.case_number = 0
        self.prosecutor = None
        self.defendant = None
        self.defense = None
        self.jury = []
        self.stage = None
        self.speaker = None
        self._stage_end = None
        self.ready = set()
        self.ballots = {}
        # Best performance: each juror may give one star to the prosecutor, defendant or defense.
        self.stars = {}
        self.verdict = None
        self.token = ""

    @property
    def roles(self):
        return dict(
            prosecutor=self.prosecutor,
            defendant=self.defendant,
            defense=self.defense,
            jury=list(self.jury),
        )

    def _set_stage(self, stage):
        self.stage = stage
        if stage is None:
            self.speaker = None
            self._stage_end = None
            return
        speakers = {
            "prosecution": self.prosecutor,
            "defendant": self.defendant,
            "defense": self.defense,
            "twist_prosecution": self.prosecutor,
            "twist_defense": self.defense,
        }
        self.speaker = speakers.get(stage)
        duration = STAGE_SECONDS[stage]
        self._stage_end = time.monotonic() + duration if (self.timed and duration > 0) else None

    def remaining_ms(self, phase):
        if not self.timed or phase != "trial" or self._stage_end is None:
            return 0
        return max(0, math.ceil((self._stage_end - time.monotonic()) * 1000))

    def _draw_case(self, exclude_id=None):
        if not self.deck:
            self.deck = [case for case in CASES if case.id != exclude_id]
            secrets.SystemRandom().shuffle(self.deck)
        case = self.deck.pop()
        if exclude_id is not None and case.id == exclude_id:
            if not self.deck:
                self.deck = [item for item in CASES if item.id != exclude_id]
                secrets.SystemRandom().shuffle(self.deck)
            case = self.deck.pop()
        return case

    def _assign_roles(self, online):
        rng = secrets.SystemRandom()
        pool = list(online)
        rng.shuffle(pool)
        pool.sort(key=lambda uid: self.main_counts.get(uid, 0))
        chosen, jury = pool[:3], pool[3:]
        perms = list(itertools.permutations(MAIN_ROLES))
        rng.shuffle(perms)
        best = min(
            perms,
            key=lambda perm: (
                sum(role in self.last_roles.get(uid, ()) for uid, role in zip(chosen, perm)),
                sum(role == self._prev_role.get(uid) for uid, role in zip(chosen, perm)),
            ),
        )
        mapping = {role: uid for uid, role in zip(chosen, best)}
        for uid, role in zip(chosen, best):
            self.main_counts[uid] = self.main_counts.get(uid, 0) + 1
            self.last_roles.setdefault(uid, set()).add(role)
            self._prev_role[uid] = role
        return mapping["prosecutor"], mapping["defendant"], mapping["defense"], jury

    def deal(self, room):
        online = [p.id for p in room.players.values() if p.online]
        if not 4 <= len(online) <= 12:
            raise ValueError("O Tribunal da WG precisa de 4 a 12 jogadores conectados.")
        previous_id = self.case.id if self.case else None
        self._clear_case()
        self.prosecutor, self.defendant, self.defense, self.jury = self._assign_roles(online)
        self.case = self._draw_case(exclude_id=previous_id)
        self.token = secrets.token_urlsafe(16)
        room.round += 1
        self.case_number = room.round
        room.phase = "trial"
        self._set_stage("prep")

    def _swap_case(self):
        current_id = self.case.id if self.case else None
        self.case = self._draw_case(exclude_id=current_id)
        self.ready = set()
        self.token = secrets.token_urlsafe(16)
        self._set_stage("prep")

    def _next_stage(self):
        transitions = {
            "prep": "prosecution",
            "prosecution": "defendant",
            "defendant": "defense",
            "defense": "interrogation",
            "interrogation": "twist_prosecution" if self.twists else None,
            "twist_prosecution": "twist_defense",
            "twist_defense": None,
        }
        return transitions[self.stage]

    def handle(self, room, uid, command):
        action = command.get("type")
        host = uid == room.host
        if action == "tribunalSettings" and host and room.phase == "lobby":
            rounds = command.get("rounds")
            twists = command.get("twists")
            timed = command.get("timed")
            if (type(rounds) is not int or not 1 <= rounds <= 10
                    or type(twists) is not bool or type(timed) is not bool):
                raise ValueError("Escolha de 1 a 10 casos e opções válidas.")
            self.rounds, self.twists, self.timed = rounds, twists, timed
        elif action == "start" and host and room.phase == "lobby":
            self.deal(room)
        elif action == "stop" and host and room.phase != "lobby":
            room._lobby()
        elif action == "rematch" and host and room.phase == "final":
            room._lobby()
        elif room.phase == "lobby" or command.get("roundId") != self.token:
            raise ValueError("Essa ação não vale para o processo atual.")
        elif action == "tribunalReady" and room.phase == "trial" and self.stage == "prep":
            if uid not in (self.prosecutor, self.defendant, self.defense):
                raise ValueError("Apenas Promotor, Réu e Defesa marcam pronto na preparação.")
            self.ready.add(uid)
        elif action == "tribunalSwapCase" and host and room.phase == "trial":
            self._swap_case()
        elif action == "tribunalAdvance" and room.phase == "trial":
            if command.get("stage") != self.stage:
                raise ValueError("Essa etapa já avançou.")
            if not host and (self.speaker is None or uid != self.speaker):
                raise ValueError("Aguarde quem está com a palavra ou o anfitrião.")
            upcoming = self._next_stage()
            if upcoming is None:
                room.phase = "verdict_vote"
                self._set_stage(None)
            else:
                self._set_stage(upcoming)
        elif action == "tribunalVote" and room.phase == "verdict_vote":
            if uid not in self.jury:
                raise ValueError("Apenas jurados votam neste processo.")
            if uid in self.ballots:
                raise ValueError("Seu voto já foi confirmado.")
            verdict = command.get("verdict")
            if verdict not in ("guilty", "innocent"):
                raise ValueError("Escolha Culpado ou Inocente.")
            star = command.get("star")
            if star is not None and star not in MAIN_ROLES:
                raise ValueError("Escolha a melhor atuação entre Promotor, Réu e Defesa.")
            self.ballots[uid] = verdict
            if star:
                self.stars[uid] = star
            self.check_votes(room)
        elif action == "tribunalCloseVote" and host and room.phase == "verdict_vote":
            if not self.ballots:
                raise ValueError("Aguarde pelo menos um voto do júri antes de encerrar.")
            self._finish_verdict(room)
        elif action == "next" and host and room.phase == "reveal":
            if room.round == self.rounds:
                room.phase = "final"
            else:
                self.deal(room)
        else:
            raise ValueError("Ação indisponível agora.")

    def check_votes(self, room):
        # Keep votes already cast, even if a juror disconnects.
        if room.phase != "verdict_vote" or len(self.ballots) < 1 or any(
            room.players[uid].online and uid not in self.ballots for uid in self.jury
        ):
            return
        self._finish_verdict(room)

    def _finish_verdict(self, room):
        guilty = sum(vote == "guilty" for vote in self.ballots.values())
        innocent = len(self.ballots) - guilty
        convicted = guilty > innocent
        tie = guilty == innocent
        winners = [self.prosecutor] if convicted else [self.defendant, self.defense]
        for uid in winners:
            room.players[uid].score += 1
        # The star goes to the best performance, win or lose. A tie shares it.
        stars = {role: 0 for role in MAIN_ROLES}
        for role in self.stars.values():
            stars[role] += 1
        top = max(stars.values())
        starred = [getattr(self, role) for role in MAIN_ROLES if top and stars[role] == top]
        for uid in starred:
            room.players[uid].score += 1
        sentence = self.case.sentence_guilty if convicted else self.case.sentence_innocent
        self.verdict = dict(
            guilty=guilty,
            innocent=innocent,
            convicted=convicted,
            tie=tie,
            sentence=sentence,
            winners=winners,
            stars=stars,
            starred=starred,
        )
        self.history.append(dict(
            caseNumber=room.round,
            title=self.case.title,
            category=self.case.category,
            defendantRole=self.case.defendant_role,
            charge=self.case.charge,
            accusation=self.case.accusation,
            roles=dict(
                prosecutor=self.prosecutor,
                defendant=self.defendant,
                defense=self.defense,
            ),
            verdict=dict(self.verdict),
            twist=self.case.twist if self.twists else None,
        ))
        room.phase = "reveal"

    def _secret_for(self, uid):
        c = self.case
        if uid == self.prosecutor:
            return dict(role="prosecutor", evidence=list(c.prosecutor_evidence))
        if uid == self.defendant:
            return dict(role="defendant", confession=c.defendant_confession)
        if uid == self.defense:
            return dict(role="defense", thesis=c.defense_thesis, phrase=c.defense_phrase)
        if uid in self.jury:
            return dict(role="jury")
        return dict(role="spectator")

    def snapshot(self, uid, phase):
        in_trial = phase == "trial"
        public = dict(
            rounds=self.rounds,
            twists=self.twists,
            timed=self.timed,
            stage=self.stage if in_trial else None,
            stageSeconds=STAGE_SECONDS.get(self.stage, 0) if (in_trial and self.timed) else 0,
            speaker=self.speaker if in_trial else None,
            history=list(self.history),
        )
        if phase in ("trial", "verdict_vote", "reveal") and self.case is not None:
            c = self.case
            public["case"] = dict(
                number=self.case_number,
                id=c.id,
                title=c.title,
                category=c.category,
                defendantRole=c.defendant_role,
                charge=c.charge,
                accusation=c.accusation,
            )
            public["roles"] = self.roles
            public["secret"] = self._secret_for(uid)
            if in_trial and self.stage == "prep":
                public["ready"] = sorted(self.ready)
            if self.twists and (
                self.stage in ("twist_prosecution", "twist_defense")
                or phase in ("verdict_vote", "reveal")
            ):
                public["twist"] = c.twist
            if phase in ("verdict_vote", "reveal"):
                public["revealedCards"] = dict(
                    evidence=list(c.prosecutor_evidence),
                    confession=c.defendant_confession,
                    thesis=c.defense_thesis,
                    phrase=c.defense_phrase,
                )
        if phase == "verdict_vote":
            public["voted"] = sorted(self.ballots)
            if uid in self.jury:
                public["myVote"] = self.ballots.get(uid)
                public["myStar"] = self.stars.get(uid)
        if phase == "reveal":
            public["verdict"] = dict(self.verdict)
        return public
