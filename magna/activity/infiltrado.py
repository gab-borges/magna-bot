"""Spoken clues in the call, private words and ballots over the room socket.

A caught infiltrator gets a last chance: guess the group's word and steal the round.
"""
import re
import secrets
import unicodedata
from collections import Counter

# Points for a round. The infiltrator plays alone, so a win is worth more.
GROUP_POINTS = 1
AGENT_POINTS = 2


def fold(word):
    """The word the way people type it: no accents, case, spaces or hyphens."""
    text = unicodedata.normalize("NFKD", str(word or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]", "", text)


def same_word(guess, word):
    """Same word, singular or plural: "Hambúrguer" also accepts "hamburgueres"."""
    a, b = fold(guess), fold(word)
    return bool(a) and (a == b or a in (b + "s", b + "es") or b in (a + "s", a + "es"))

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
        self.guess = None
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
        elif action == "lastGuess" and room.phase == "lastchance":
            if uid != self.agent and not (host and command.get("skip")):
                raise ValueError("Só o infiltrado pode arriscar a palavra.")
            word = "" if command.get("skip") else str(command.get("word") or "").strip()[:40]
            if not command.get("skip") and not fold(word):
                raise ValueError("Digite uma palavra.")
            self.settle(room, word)
        elif action == "next" and host and room.phase == "reveal":
            if room.round == self.rounds:
                room.phase = "final"
            else:
                self.deal(room)
        else:
            raise ValueError("Ação indisponível agora.")

    def check_votes(self, room):
        # An infiltrator who leaves during the last chance misses it.
        if room.phase == "lastchance":
            if not room.players[self.agent].online:
                self.settle(room, None)
            return
        # Keep votes already cast, even if a voter disconnects.
        if room.phase != "vote" or len(self.ballots) < 2 or any(
            room.players[uid].online and uid not in self.ballots for uid in self.order
        ):
            return
        totals = Counter(self.ballots.values())
        top = max(totals.values())
        leaders = [uid for uid, n in totals.items() if n == top]
        caught = leaders == [self.agent]
        self.result = dict(agent=self.agent, common=self.common, alternate=self.alternate,
                           totals=dict(totals), caught=caught, tie=len(leaders) > 1,
                           guess=None, stolen=False)
        if caught and room.players[self.agent].online:
            # The infiltrator hears it's over and still has one shot at the group's word.
            room.phase = "lastchance"
        else:
            self.settle(room, None)

    def settle(self, room, guess):
        stolen = guess is not None and same_word(guess, self.common)
        self.result.update(guess=guess or None, stolen=stolen)
        group_won = self.result["caught"] and not stolen
        for uid in self.order:
            if uid == self.agent and not group_won:
                room.players[uid].score += AGENT_POINTS
            elif uid != self.agent and group_won:
                room.players[uid].score += GROUP_POINTS
        room.phase = "reveal"

    def snapshot(self, uid, phase):
        public = dict(mode=self.mode, rounds=self.rounds, order=list(self.order), turn=self.turn)
        if phase in ("clues", "vote") and uid in self.order:
            public["word"] = self.alternate if uid == self.agent else self.common
        if phase == "vote":
            public["voted"] = sorted(self.ballots)
            public["myVote"] = self.ballots.get(uid)
        if phase == "lastchance":
            # Votes and the agent are public; the words stay hidden until the guess is in.
            public["result"] = dict(agent=self.agent, totals=self.result["totals"], caught=True, tie=False)
        if phase == "reveal":
            public["result"] = self.result
        return public
