"""Spoken clues in the call, private words and ballots over the room socket."""
import secrets
from collections import Counter

# Both orientations are playable. Keep the deck server-side.
PAIRS = (
    ("Aeroporto", "Rodoviária"), ("Hotel", "Pousada"), ("Praia", "Piscina"),
    ("Metrô", "Trem"), ("Balsa", "Cruzeiro"), ("Camping", "Piquenique"),
    ("Museu", "Galeria"), ("Biblioteca", "Livraria"), ("Escola", "Faculdade"),
    ("Zoológico", "Safári"), ("Parque", "Praça"), ("Teatro", "Cinema"),
    ("Estádio", "Ginásio"), ("Feira", "Mercado"), ("Padaria", "Confeitaria"),
    ("Farmácia", "Hospital"), ("Cachoeira", "Rio"), ("Ilha", "Península"),
    ("Caverna", "Túnel"), ("Deserto", "Duna"), ("Lago", "Lagoa"),
    ("Furacão", "Tornado"), ("Neve", "Granizo"), ("Neblina", "Fumaça"),
    ("Bolo", "Torta"), ("Pizza", "Esfiha"), ("Pastel", "Coxinha"),
    ("Sorvete", "Picolé"), ("Pudim", "Gelatina"), ("Café", "Chá"),
    ("Brigadeiro", "Beijinho"), ("Hambúrguer", "Cachorro-quente"),
    ("Ketchup", "Mostarda"), ("Panqueca", "Tapioca"), ("Suco", "Vitamina"),
    ("Lasanha", "Macarrão"), ("Pipoca", "Salgadinho"), ("Sushi", "Sashimi"),
    ("Melão", "Melancia"), ("Limão", "Laranja"), ("Queijo", "Requeijão"),
    ("Leão", "Tigre"), ("Jacaré", "Crocodilo"), ("Baleia", "Golfinho"),
    ("Pato", "Ganso"), ("Lobo", "Raposa"), ("Camelo", "Dromedário"),
    ("Abelha", "Vespa"), ("Cavalo", "Zebra"), ("Polvo", "Lula"),
    ("Skate", "Patins"), ("Futebol", "Futsal"), ("Tênis", "Pingue-pongue"),
    ("Surf", "Snowboard"), ("Basquete", "Vôlei"), ("Sinuca", "Boliche"),
    ("Violão", "Guitarra"), ("Piano", "Órgão"), ("Rádio", "Podcast"),
    ("Microfone", "Fone de ouvido"), ("Karaokê", "Show"), ("Filme", "Série"),
    ("Desenho", "Quadrinho"), ("Detetive", "Espião"), ("Pirata", "Marinheiro"),
    ("Robô", "Alienígena"), ("Dragão", "Dinossauro"), ("Vampiro", "Morcego"),
    ("Travesseiro", "Almofada"), ("Cama", "Sofá"), ("Cobertor", "Edredom"),
    ("Chinelo", "Sandália"), ("Mala", "Mochila"), ("Guarda-chuva", "Sombrinha"),
    ("Óculos", "Lente de contato"), ("Relógio", "Cronômetro"), ("Janela", "Porta"),
    ("Geladeira", "Freezer"), ("Fogão", "Micro-ondas"), ("Vela", "Lanterna"),
    ("Teclado", "Mouse"), ("Celular", "Tablet"), ("Controle", "Joystick"),
    ("Servidor", "Computador"), ("Senha", "Chave"), ("Wi-Fi", "Bluetooth"),
    ("Vídeo", "GIF"), ("Emoji", "Figurinha"), ("Bug", "Lag"),
    ("Churrasco", "Rodízio"), ("Aniversário", "Casamento"), ("Natal", "Ano-novo"),
    ("Bicicleta", "Moto"), ("Elevador", "Escada rolante"), ("Táxi", "Uber"),
    ("Ônibus", "Van"), ("Mapa", "Bússola"), ("Lua", "Sol"),
    ("Satélite", "Estação espacial"), ("Bateria", "Tambor"),
    ("Churros", "Donut"), ("Pão de queijo", "Biscoito de polvilho"),
    ("Açaí", "Milk-shake"), ("Sertanejo", "Pagode"),
    ("Carnaval", "Festa junina"), ("Audiolivro", "E-book"),
    ("Cachorro", "Gato"), ("Dentista", "Oftalmologista"),
    ("Academia", "Crossfit"), ("Netflix", "YouTube"),
    ("WhatsApp", "Discord"), ("Pix", "Cartão"),
    ("Boleto", "Fatura"), ("Férias", "Feriado"),
    ("Café da manhã", "Brunch"), ("Barbearia", "Salão"),
    ("Sogra", "Cunhado"), ("Bota", "Coturno"),
    ("Camiseta", "Regata"), ("Jaqueta", "Moletom"),
    ("Almoço", "Jantar"), ("Panetone", "Chocotone"),
    ("Pão francês", "Pão de forma"), ("Feijoada", "Virado"),
    ("Caipirinha", "Mojito"), ("Cerveja", "Chopp"),
    ("Sauna", "Hidromassagem"), ("Patinete", "Hoverboard"),
    ("Avião", "Helicóptero"), ("Navio", "Submarino"),
    ("Barco", "Lancha"), ("Montanha", "Morro"),
    ("Vulcão", "Terremoto"), ("Fada", "Bruxa"),
    ("Zumbi", "Fantasma"), ("Cuscuz", "Polenta"),
    ("Paçoca", "Pé de moleque"), ("Energético", "Isotônico"),
    ("Liquidificador", "Batedeira"), ("Novela", "Reality show"),
)


class Infiltrado:
    def __init__(self):
        self.mode = "similar"
        self.rounds = 3
        self.deck = []
        self.agent_counts = Counter()
        self.last_agent = None
        self.reset()

    def reset_match(self):
        self.agent_counts = Counter()
        self.last_agent = None

    def reset(self):
        self.order = []
        self.turn = 0
        self.ballots = {}
        self.result = None
        self.token = ""
        self.agent = self.common = self.alternate = None

    def deal(self, room):
        order = [p.id for p in room.players.values() if p.online]
        if not 3 <= len(order) <= 12:
            raise ValueError("O Infiltrado precisa de 3 a 12 jogadores conectados.")
        if room.round == 0:
            self.reset_match()
        self.reset()
        rng = secrets.SystemRandom()
        rng.shuffle(order)
        self.order = order
        self.agent = min(
            order,
            key=lambda uid: (self.agent_counts[uid], uid == self.last_agent, rng.random()),
        )
        self.agent_counts[self.agent] += 1
        self.last_agent = self.agent
        if not self.deck:
            self.deck = list(PAIRS)
            rng.shuffle(self.deck)
        pair = self.deck.pop()
        self.common, self.alternate = pair if secrets.randbelow(2) else pair[::-1]
        if self.mode == "blank":
            self.alternate = None
        self.token = secrets.token_urlsafe(16)
        room.round += 1
        room.phase = "clues"

    def handle(self, room, uid, command):
        action = command.get("type")
        host = uid == room.host
        if action == "spySettings" and host and room.phase == "lobby":
            mode, rounds = command.get("mode"), command.get("rounds")
            if mode not in ("similar", "blank") or type(rounds) is not int or not 1 <= rounds <= 10:
                raise ValueError("Escolha um modo e de 1 a 10 rodadas.")
            self.mode, self.rounds = mode, rounds
        elif action == "start" and host and room.phase == "lobby":
            self.deal(room)
        elif action == "stop" and host and room.phase != "lobby":
            self.reset_match()
            room._lobby()
        elif action == "rematch" and host and room.phase == "final":
            self.reset_match()
            room._lobby()
        elif room.phase == "lobby" or command.get("roundId") != self.token:
            raise ValueError("Essa ação não vale para a rodada atual.")
        elif action == "clue" and room.phase == "clues":
            speaker = self.order[self.turn]
            if command.get("speaker") != speaker or (uid != speaker and not host):
                raise ValueError("Aguarde sua vez de dar uma dica.")
            self.turn += 1
            if self.turn == len(self.order):
                room.phase = "vote"
        elif action == "vote" and room.phase == "vote":
            target = command.get("target")
            if uid not in self.order or target not in self.order or target == uid:
                raise ValueError("Vote em outro participante da rodada.")
            if uid in self.ballots:
                raise ValueError("Seu voto já foi confirmado.")
            self.ballots[uid] = target
            self.check_votes(room)
        elif action == "next" and host and room.phase == "reveal":
            if room.round == self.rounds:
                room.phase = "final"
            else:
                self.deal(room)
        else:
            raise ValueError("Ação indisponível agora.")

    def check_votes(self, room):
        # Keep votes already cast, even if a voter disconnects.
        if room.phase != "vote" or len(self.ballots) < 2 or any(
            room.players[uid].online and uid not in self.ballots for uid in self.order
        ):
            return
        totals = Counter(self.ballots.values())
        top = max(totals.values())
        leaders = [uid for uid, n in totals.items() if n == top]
        caught = leaders == [self.agent]
        for uid in self.order:
            if (uid != self.agent) == caught:
                room.players[uid].score += 1
        self.result = dict(agent=self.agent, common=self.common, alternate=self.alternate,
                           totals=dict(totals), caught=caught, tie=len(leaders) > 1)
        room.phase = "reveal"

    def snapshot(self, uid, phase):
        public = dict(mode=self.mode, rounds=self.rounds, order=list(self.order), turn=self.turn)
        if phase in ("clues", "vote") and uid in self.order:
            public["word"] = self.alternate if uid == self.agent else self.common
        if phase == "vote":
            public["voted"] = sorted(self.ballots)
            public["myVote"] = self.ballots.get(uid)
        if phase == "reveal":
            public["result"] = self.result
        return public
