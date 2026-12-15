"""Quem disse isso?: guess which friend wrote a saved message, then see what came next.

Each guild keeps its own deck in DATA_DIR. A card enters play only after everyone
quoted in it approves, and whoever already knows the answer plays as an accomplice:
they can mark a name to mislead the call, but only the others score. Where Discord
search is enabled, it can quote anyone in the server's open channels, and the
debate shows more and more of the conversation before the quote, for fewer points.
"""
import asyncio
import logging
import math
import os
import re
import secrets
import time
import weakref
from collections import Counter
from dataclasses import asdict, dataclass, field, fields
from datetime import UTC, datetime

from magna.storage import data_file, load_json, save_json

logger = logging.getLogger(__name__)

MIN_PLAYERS, MAX_PLAYERS = 2, 12
MAX_ROUNDS = 12
# Fewer people than this who don't know the answer make a round a lottery or a formality.
MIN_INVESTIGATORS = 2
# Seconds for the silent individual guess and the open discussion.
# Zero means untimed: each phase advances when everyone finishes (or host advances).
PACES = {
    "normal": dict(silent=15, debate=20, stage=15),
    "relaxed": dict(silent=25, debate=45, stage=25),
    "free": dict(silent=0, debate=0, stage=0),
}
# Lines before the quote at each context level. The silent guess sees none, and each
# step of the debate shows more. A right answer is worth what was visible when marked.
CONTEXT = (0, 2, 4, 7)
POINTS = (4, 3, 2, 1)
ACTIVE = ("silent", "debate", "reveal")
# The reveal shows one thing at a time. The votes and the author advance on their own;
# the host moves on from the rest of the story and from the points.
STEPS = ("votes", "author", "story", "points")
REVEAL_SECONDS = dict(votes=3.5, author=4.5)
LEVELS = ("warmup", "normal", "archive")
REACTIONS = ("pearl", "meh", "context")
FIRST_YEAR = 1990
QUOTE, LINE, HINT, TOPIC, GAP, NOTE = 280, 200, 160, 60, 40, 240
MAX_STORY, MAX_DECOYS = 3, 3
MAX_CARDS, MAX_PEOPLE = 400, 300
# Zero-width spaces, direction marks and bidi overrides could disguise a message.
# Joiners stay, since emoji sequences need them.
_HIDDEN = re.compile(r"[\x00-\x09\x0b-\x1f\x7f​‎‏‪-‮⁦-⁩]")


def _clean(raw, limit, label, *, required=False, lines=1):
    if raw is None:
        raw = ""
    if not isinstance(raw, str):
        raise ValueError(f"Texto inválido em {label}.")
    text = _HIDDEN.sub("", raw.replace("\r\n", "\n").replace("\r", "\n"))
    if lines == 1:
        text = " ".join(text.split())
    else:
        # The writing stays as it was, except for blank lines and trailing spaces.
        text = re.sub(r"\n{3,}", "\n\n", "\n".join(line.rstrip() for line in text.split("\n"))).strip()
    if required and not text:
        raise ValueError(f"Preencha {label}.")
    if len(text) > limit:
        raise ValueError(f"Use até {limit} caracteres em {label}.")
    if text.count("\n") >= lines:
        raise ValueError(f"Use até {lines} linhas em {label}.")
    return text


def _year(value):
    if value is None:
        return None
    if type(value) is not int or not FIRST_YEAR <= value <= datetime.now(UTC).year:
        raise ValueError(f"Escolha um ano entre {FIRST_YEAR} e o ano atual.")
    return value


def _person(value, people):
    return isinstance(value, str) and value in people


def _parse(raw, people):
    """The fields of a card as its sender typed them, checked against the known people."""
    if not isinstance(raw, dict):
        raise ValueError("Carta inválida.")
    quote = _clean(raw.get("quote"), QUOTE, "a frase", required=True, lines=6)
    author = raw.get("author")
    if not _person(author, people):
        raise ValueError("Escolha quem disse a frase.")
    level = raw.get("level", "normal")
    if level not in LEVELS:
        raise ValueError("Escolha a dificuldade.")
    year = _year(raw.get("year"))
    topic = _clean(raw.get("topic"), TOPIC, "o assunto")
    if level == "warmup" and not (year and topic):
        raise ValueError("No aquecimento, informe o ano e o assunto da conversa.")
    story = raw.get("story") or []
    if not isinstance(story, list) or len(story) > MAX_STORY:
        raise ValueError(f"Use até {MAX_STORY} falas na continuação.")
    lines = []
    for line in story:
        if not isinstance(line, dict) or not _person(line.get("who"), people):
            raise ValueError("Escolha quem escreveu cada fala da continuação.")
        lines.append(dict(who=line["who"], text=_clean(line.get("text"), LINE, "cada fala", required=True, lines=4)))
    decoys = raw.get("decoys") or []
    if (not isinstance(decoys, list) or len(decoys) > MAX_DECOYS
            or any(not _person(uid, people) or uid == author for uid in decoys)
            or len(set(decoys)) < len(decoys)):
        raise ValueError(f"Escolha até {MAX_DECOYS} outros nomes, sem repetir o autor.")
    twist = raw.get("twist", False)
    if type(twist) is not bool:
        raise ValueError("Reviravolta inválida.")
    return dict(
        quote=quote, author=author, level=level, year=year, topic=topic,
        hint=_clean(raw.get("hint"), HINT, "a pista", lines=3), story=lines,
        gap=_clean(raw.get("gap"), GAP, "o intervalo"), decoys=list(decoys), twist=twist,
        note=_clean(raw.get("note"), NOTE, "a anotação", lines=4),
    )


@dataclass
class Card:
    id: str
    by: str  # who suggested it
    quote: str
    author: str
    level: str = "normal"
    year: int | None = None
    topic: str = ""
    hint: str = ""
    story: list = field(default_factory=list)  # [{"who": uid, "text": str}], shown after the author
    gap: str = ""  # how long until the story, in the sender's words
    decoys: list = field(default_factory=list)  # plausible authors chosen by the sender
    twist: bool = False  # saved for the end of a match
    note: str = ""  # why it is worth playing, for the sender only
    approved: list = field(default_factory=list)
    status: str = "active"  # active, review or withdrawn
    reason: str = ""  # why it left play: refused, match, meh or context
    seen: list = field(default_factory=list)  # everyone who saw the answer in a match
    stats: dict = field(default_factory=dict)
    created: float = 0.0

    # Transient Discord cards override these. Never serialize them into the manual deck.
    fingerprints = ()
    quality = 0

    def speakers(self):
        return {line["who"] for line in self.story}

    def needs(self):
        """Everyone quoted, apart from the sender, must approve the card."""
        return ({self.author} | self.speakers()) - {self.by}

    def missing(self):
        return self.needs() - set(self.approved)

    def ready(self):
        return self.status == "active" and not self.missing()

    def knows(self):
        return {self.by, self.author} | self.speakers() | set(self.seen)

    def state(self):
        if self.status != "active":
            return self.status
        return "waiting" if self.missing() else "ready"


FIELDS = {f.name for f in fields(Card)}


def _safe(scope):
    return re.sub(r"[^0-9A-Za-z_-]", "", str(scope))[:40] or "default"


class Deck:
    """One guild's cards and the people who can appear in them.

    Every room of the guild in this process shares the same object, so an
    approval in one call reaches the lobby of another at once.
    """
    _open = {}

    @classmethod
    def of(cls, scope):
        path = data_file(f"quem-disse-isso-{_safe(scope)}.json")
        deck = cls._open.get(path)
        if deck is None:
            deck = cls._open[path] = cls(path)
        return deck

    def __init__(self, path):
        self.path = path
        self.rooms = weakref.WeakSet()
        self.version = 0
        try:
            data = load_json(path, {})
            self.recent = data.get("recent", [])[-400:]
            self.people = {str(uid): dict(name=str(p.get("name", "")), avatar=p.get("avatar"))
                           for uid, p in data.get("people", {}).items()}
            self.cards = [Card(**{k: v for k, v in raw.items() if k in FIELDS}) for raw in data.get("cards", [])]
        except (ValueError, TypeError, AttributeError, KeyError):
            # Keep the damaged file for a person to inspect instead of overwriting it.
            moved = f"{path}.corrupt-{int(time.time())}"
            os.replace(path, moved)
            logger.exception("Unreadable deck moved to %s", moved)
            self.people, self.cards, self.recent = {}, [], []

    def save(self):
        save_json(self.path, dict(version=1, people=self.people, recent=self.recent, cards=[asdict(c) for c in self.cards]))
        self.version += 1
        for room in list(self.rooms):
            room.changed()

    def find(self, card_id):
        return next((c for c in self.cards if c.id == card_id), None)

    def register(self, players):
        """Remember everyone who opened the game here, so cards can name them."""
        changed = False
        for player in players:
            known = self.people.get(player.id)
            entry = dict(name=player.name, avatar=player.avatar)
            if known != entry and (known or len(self.people) < MAX_PEOPLE):
                self.people[player.id] = entry
                changed = True
        if changed:
            self.save()

    def remember(self, card):
        if card.fingerprints:
            self.recent = (self.recent + [key for key in card.fingerprints if key not in self.recent])[-400:]

    def playable(self, online, extra=()):
        """Ready cards with enough people in the call who don't know the answer."""
        online = set(online)
        result = []
        for card in (*self.cards, *extra):
            if card.ready():
                investigators = online - card.knows()
                if len(investigators) >= MIN_INVESTIGATORS:
                    result.append((card, investigators))
        return result

    def plan(self, online, rounds, rng=None, extra=()):
        """Up to `rounds` cards in playing order, and whether scoring is fair.

        Picks spread the rounds each person can score in. Scoring is fair when everyone
        in the call can score in at least half of them.
        """
        pool = self.playable(online, extra)
        count, authors, chosen = Counter(), Counter(), []
        total = min(rounds, len(pool))
        for index in range(total):
            # Don't spend a player's remaining turns as an accomplice too early.
            needed = {uid for uid in online if index - count[uid] >= total // 2} if extra else set()

            def value(item):
                card, investigators = item
                spread = sum(1 / (1 + count[uid]) for uid in investigators)
                # A reply costs an investigator. Give the best reveal a chance to close the match.
                bonus = min(1.5, card.quality * 0.16)
                if card.fingerprints and card.story and not any(c.story for c in chosen):
                    bonus += 1
                score = spread - 0.6 * authors[card.author] + bonus
                if rng:
                    score += rng.random() * 0.2
                return len(investigators & needed), score, -card.created
            best = max(pool, key=value)
            pool.remove(best)
            card, investigators = best
            chosen.append(card)
            authors[card.author] += 1
            for uid in investigators:
                count[uid] += 1
        if extra and pool and any(2 * count[uid] < total for uid in online):
            _balance(online, chosen, pool, count)
        fair = bool(chosen) and all(2 * count[uid] >= len(chosen) for uid in online)
        return arrange(chosen), fair


def _balance(online, chosen, pool, count):
    # Several punchlines can share the same speaker. Try a quieter card in
    # place of one of those pairs before turning off scoring for the call.
    minimum = (len(chosen) + 1) // 2
    for uid in online:
        while count[uid] < minimum:
            swaps = []
            for i, old in enumerate(chosen):
                known = old.knows()
                if uid not in known:
                    continue
                for j, (new, investigators) in enumerate(pool):
                    if uid not in investigators:
                        continue
                    lost = set(online) - known - investigators
                    if any(count[u] <= minimum for u in lost):
                        continue
                    gained = investigators & known
                    rank = (bool(new.story) - bool(old.story), new.quality - old.quality)
                    swaps.append((rank, i, j, lost, gained))
            if not swaps:
                break
            _, i, j, lost, gained = max(swaps, key=lambda item: item[0])
            old = chosen[i]
            chosen[i] = pool[j][0]
            pool[j] = (old, set(online) - old.knows())
            count.update(gained)
            count.subtract(lost)


def _public_media(item):
    view = {k: v for k, v in item.items() if k not in ("url", "thumb", "urlToken", "thumbToken")}
    if item.get("urlToken"):
        view["src"] = "/api/media/" + item["urlToken"]
    if item.get("thumbToken"):
        view["thumb"] = "/api/media/" + item["thumbToken"]
    return view


def _ease(card):
    plays = card.stats.get("right", 0) + card.stats.get("wrong", 0)
    rate = card.stats.get("right", 0) / plays if plays else 0.5
    return LEVELS.index(card.level), -rate, card.twist


def arrange(cards):
    """Open with an easy card, keep a hard one in the middle and a twist for the end."""
    cards = list(cards)
    if len(cards) < 3:
        return sorted(cards, key=_ease)
    opener = min(cards, key=_ease)
    cards.remove(opener)
    closer = max(cards, key=lambda c: (c.twist, c.stats.get("pearl", 0), c.level != "archive"))
    cards.remove(closer)
    hard = [c for c in cards if c.level == "archive"]
    easy = [c for c in cards if c.level != "archive"]
    middle = easy[:len(easy) // 2] + hard + easy[len(easy) // 2:]
    order = [opener] + middle + [closer]
    # Avoid the same author twice in a row by swapping with a later middle card.
    for i in range(1, len(order) - 1):
        if order[i].author == order[i - 1].author:
            for j in range(i + 1, len(order) - 1):
                if order[j].author != order[i - 1].author and order[i].author != order[j + 1].author:
                    order[i], order[j] = order[j], order[i]
                    break
    return order


class QuemDisse:
    def __init__(self, room):
        self.automatic = {}
        self.names = {}  # uid -> {name, avatar} of people the Discord search found
        self.search = None
        self.search_note = ""
        self.expiry = None
        self.deck = Deck.of(room.scope)
        self.deck.rooms.add(room)
        self.rounds = 7
        self.pace = "normal"
        self._timer = None
        self._deadline = None
        self._plan = None
        self._context = {}  # card id -> task fetching its conversation
        self.reset()

    def close(self, room):
        self.reset()
        self.deck.rooms.discard(room)
        self._clear_search()
        for task in self._context.values():
            task.cancel()
        self._context.clear()

    def reset(self):
        self._cancel()
        self.queue = []  # card ids still to play
        self.total = 0
        self.card = None
        self.options = []
        self.participants = set()
        self.investigators = set()
        self.marks = {}
        self.marked_at = {}  # context level when each player last changed their mark
        self.level = 0
        self.first = {}  # marks at the end of the silent guess
        self.confirmed = set()
        self.hinted = set()
        self.reactions = {}
        self.result = None
        self.step = None
        self.scores = {}
        self.scored = True
        self.history = []
        self.accused = Counter()
        self.switched = 0
        self.decoyed = Counter()
        self.used = set()
        self.notice = None
        self.token = ""

    @staticmethod
    def _online(room):
        return [p.id for p in room.players.values() if p.online]

    def _clear_search(self):
        if self.search:
            self.search.cancel()
            self.search = None
        if self.expiry:
            self.expiry.cancel()
            self.expiry = None
        self.automatic.clear()
        self.names = {}
        self.search_note = ""
        self._plan = None

    def _search(self, room, until):
        if self.search:
            raise ValueError("A busca já está em andamento.")
        if not isinstance(until, str) or len(until) > 10:
            raise ValueError("Data inválida.")
        self.search_note = ""
        players = set(self._online(room))

        def expire():
            self.expiry = None
            if room.phase == "lobby":
                self.automatic.clear()
                self.names = {}
                self._plan = None
                self.search_note = "A seleção expirou. Busque novamente."
                room.changed()

        async def load():
            try:
                cards = await room.quotes(players, until)
                if self.search is not asyncio.current_task():
                    return
                manual = {" ".join(c.quote.casefold().split()) for c in self.deck.cards}
                self.automatic = {
                    c.id: c for c in cards
                    if " ".join(c.quote.casefold().split()) not in manual
                    and set(c.fingerprints).isdisjoint(self.deck.recent)
                }
                self.names = {uid: dict(person) for c in self.automatic.values()
                              for uid, person in (c.names or {}).items()}
                if self.expiry:
                    self.expiry.cancel()
                    self.expiry = None
                self.search_note = ""
                if self.automatic:
                    self.expiry = asyncio.get_running_loop().call_later(300, expire)
                else:
                    self.search_note = "Nenhuma pérola nova com contexto suficiente. Tente outra data."
            except ValueError as exc:
                if self.search is asyncio.current_task():
                    self.search_note = str(exc)
            finally:
                if self.search is asyncio.current_task():
                    self.search = None
                    self._plan = None
                    room.changed()

        self.search = asyncio.create_task(load())

    def update(self, room):
        """After a join or a leave: remember the players and end a step nobody is waiting on."""
        self.deck.register(p for p in room.players.values() if p.online)
        if room.phase == "silent" and self._everyone(room, self.marks):
            self._advance(room)
        elif room.phase == "debate" and self._everyone(room, self.confirmed):
            self._advance(room)
        elif room.phase == "reveal" and self.step != "votes":
            self._learn(room)

    def _everyone(self, room, done):
        present = [uid for uid in self.participants if room.players.get(uid) and room.players[uid].online]
        return bool(present) and all(uid in done for uid in present)

    def handle(self, room, uid, command):
        action = command.get("type")
        host = uid == room.host
        phase = room.phase
        if action == "quemSearch" and room.quotes and host and phase == "lobby":
            self._search(room, command.get("until", ""))
        elif action == "quemSettings" and host and phase == "lobby":
            rounds, pace = command.get("rounds"), command.get("pace")
            if type(rounds) is not int or not 1 <= rounds <= MAX_ROUNDS or pace not in PACES:
                raise ValueError(f"Escolha de 1 a {MAX_ROUNDS} rodadas e um ritmo.")
            self.rounds, self.pace = rounds, pace
        elif action in ("quemCard", "quemDelete", "quemApprove", "quemRefuse"):
            if phase != "lobby":
                raise ValueError("O baralho só muda na sala de espera.")
            self._edit(uid, action, command)
        elif action == "start" and host and phase == "lobby":
            self._start(room)
        elif host and ((action == "stop" and phase in ACTIVE) or (action == "rematch" and phase == "final")):
            self._clear_search()
            room._lobby()
        elif phase not in ACTIVE or command.get("roundId") != self.token:
            raise ValueError("Essa ação não vale para a rodada atual.")
        elif action == "quemVeto":
            self._veto(room)
        elif action == "next" and host and phase == "reveal":
            self._next(room)
        elif action == "quemAdvance":
            if not host:
                raise ValueError("Só o anfitrião pode avançar a etapa.")
            if self.pace != "free" or phase not in ("silent", "debate"):
                raise ValueError("Essa ação só vale no ritmo sem tempo.")
            self._advance(room)
        elif action == "quemMore":
            if not host:
                raise ValueError("Só o anfitrião pode mostrar mais contexto.")
            if self.pace != "free" or phase != "debate" or not self._more_left():
                raise ValueError("Não há mais contexto para mostrar agora.")
            self._more(room)
        elif action == "quemReact" and phase == "reveal" and self.step in ("story", "points"):
            kind = command.get("kind")
            if kind is None:
                self.reactions.pop(uid, None)
            elif kind in REACTIONS:
                self.reactions[uid] = kind
            else:
                raise ValueError("Reação inválida.")
        elif uid not in self.participants:
            raise ValueError("Você entra na próxima rodada.")
        else:
            self._play(room, uid, action, command)

    # The deck

    def _edit(self, uid, action, command):
        deck = self.deck
        if action == "quemCard":
            fields_ = _parse(command.get("card"), deck.people)
            card_id = command.get("id")
            if card_id is None:
                if len(deck.cards) >= MAX_CARDS:
                    raise ValueError("O baralho está cheio. Apague cartas antigas antes de indicar outras.")
                deck.cards.append(Card(id=secrets.token_urlsafe(9), by=uid, created=time.time(),
                                       stats={k: 0 for k in ("plays", "right", "wrong") + REACTIONS}, **fields_))
            else:
                card = deck.find(card_id)
                if not card or card.by != uid:
                    raise ValueError("Você só pode editar as cartas que indicou.")
                if card.status == "withdrawn":
                    raise ValueError("Essa carta saiu do baralho. Você pode apagá-la.")
                for key, value in fields_.items():
                    setattr(card, key, value)
                # The quoted people approve what will be shown, so a change asks them again.
                card.approved, card.status, card.reason = [], "active", ""
            deck.save()
            return
        card = deck.find(command.get("id"))
        if action == "quemDelete":
            if not card or card.by != uid:
                raise ValueError("Você só pode apagar as cartas que indicou.")
            deck.cards.remove(card)
        elif not card or uid not in card.needs() or card.status == "withdrawn":
            raise ValueError("Essa carta não pede sua aprovação.")
        elif action == "quemApprove":
            if card.status != "active":
                raise ValueError("Essa carta está em revisão.")
            if uid not in card.approved:
                card.approved.append(uid)
        else:
            # Refusing, or withdrawing an earlier approval, takes the card out for good.
            card.status, card.reason = "withdrawn", "refused"
        deck.save()

    # A match

    def _start(self, room):
        online = self._online(room)
        if not MIN_PLAYERS <= len(online) <= MAX_PLAYERS:
            raise ValueError(f"Quem disse isso? precisa de {MIN_PLAYERS} a {MAX_PLAYERS} jogadores conectados.")
        if self.search:
            raise ValueError("Aguarde a busca no Discord.")
        # Discord search is already randomized. Keep its scoring mode identical to the lobby preview.
        rng = None if self.automatic else secrets.SystemRandom()
        cards, fair = self.deck.plan(online, self.rounds, rng, self.automatic.values())
        if not cards:
            if room.quotes:
                raise ValueError("Ainda não há cartas para esta call. Busque pérolas do Discord.")
            raise ValueError("Nenhuma carta pronta pra esta call. Indiquem pérolas no baralho.")
        self.reset()
        self.queue = [card.id for card in cards]
        self.scored = fair
        room.round = 0
        self._deal(room)

    def _deal(self, room):
        rng = secrets.SystemRandom()
        online = set(self._online(room))
        while self.queue:
            key = self.queue.pop(0)
            card = self.automatic.get(key) or self.deck.find(key)
            if card and card.ready() and online - card.knows():
                if card.fingerprints and len(online - card.knows()) < MIN_INVESTIGATORS:
                    continue
                break
        else:
            self._finish(room)
            return
        self.card = card
        self.used.add(card.id)
        self._fetch_context(room, card)
        if self.queue:
            following = self.automatic.get(self.queue[0])
            if following:
                self._fetch_context(room, following)
        self.participants = set(online)
        self.investigators = online - card.knows()
        self.options = self._options(card, online, rng)
        self.marks, self.first, self.confirmed, self.hinted, self.reactions = {}, {}, set(), set(), {}
        self.marked_at, self.level = {}, 0
        self.result = None
        self.step = None
        self.token = secrets.token_urlsafe(16)
        room.round += 1
        self.total = room.round + len(self.queue)
        self._enter(room, "silent")

    def _fetch_context(self, room, card):
        """Load the conversation around a Discord card in the background, once."""
        if (not room.context or not getattr(card, "message", "") or card.context_loaded
                or card.id in self._context):
            return

        async def load():
            try:
                card.context = await room.context(card)
                self._tokenize(card)
            except Exception:
                logger.exception("Could not load the context of a card")
                card.context = []
            finally:
                card.context_loaded = True
                self._context.pop(card.id, None)
                if card is self.card and room.phase == "debate" and self.level == 0 and self._before():
                    # Arrived after the debate began: start showing it from now on.
                    self.level = 1
                    stage = PACES[self.pace]["stage"]
                    if stage > 0:
                        self._schedule(room, stage)
                room.changed()

        self._context[card.id] = asyncio.create_task(load())

    @staticmethod
    def _tokenize(card):
        """Name each picture by a random token. Players never see where it comes from."""
        for line in card.context:
            for item in [*line.get("media", []), *filter(None, line.get("emoji", []))]:
                for key in ("url", "thumb"):
                    if item.get(key):
                        token = secrets.token_urlsafe(18)
                        card.media[token] = item[key]
                        item[key + "Token"] = token

    def media_for(self, token):
        """The Discord URL behind a picture of this round or the next one, else None."""
        cards = [self.card] + [self.automatic.get(key) for key in self.queue[:1]]
        for card in cards:
            media = getattr(card, "media", None)
            if media and token in media:
                return media[token]
        return None

    def _before(self):
        """Lines before the current quote, oldest first."""
        return [line for line in getattr(self.card, "context", None) or [] if line["offset"] < 0]

    def _tail(self):
        """Whether the reveal has a rest of the story: replies or what came after the quote."""
        card = self.card
        return bool(card.story) or any(line["offset"] > 0 for line in getattr(card, "context", None) or [])

    def _more_left(self):
        return 0 < self.level < len(CONTEXT) - 1 and len(self._before()) > CONTEXT[self.level]

    def _more(self, room):
        self.level += 1
        stage = PACES[self.pace]["stage"]
        if stage > 0:
            self._schedule(room, stage)

    def _options(self, card, online, rng):
        """The author among two or three plausible names, spreading the false ones around."""
        want = 2 if card.level == "warmup" else 3
        people = self.deck.people
        chosen = [uid for uid in card.decoys if uid in people and uid != card.author][:want]
        if card.fingerprints:
            # Anyone the search found, or who plays here.
            candidates = set(self.names) | set(people)
        else:
            candidates = people
        rest = [uid for uid in candidates if uid != card.author and uid not in chosen]
        if card.fingerprints:
            # Match the author's presence, or the only name in (or out of) the call stands out.
            present = card.author in online
            rest.sort(key=lambda uid: (self.decoyed[uid], (uid in online) != present, rng.random()))
        else:
            rest.sort(key=lambda uid: (self.decoyed[uid], uid not in online, rng.random()))
        chosen += rest[:want - len(chosen)]
        self.decoyed.update(chosen)
        options = [card.author] + chosen
        rng.shuffle(options)
        return options

    def _play(self, room, uid, action, command):
        phase = room.phase
        if action == "quemMark" and phase in ("silent", "debate"):
            option = command.get("option")
            if option not in self.options:
                raise ValueError("Escolha um dos nomes.")
            if uid in self.confirmed:
                raise ValueError("Seu palpite já foi confirmado.")
            if self.marks.get(uid) != option:
                self.marked_at[uid] = self.level
            self.marks[uid] = option
            if phase == "silent" and self._everyone(room, self.marks):
                self._advance(room)
        elif action == "quemConfirm" and phase == "debate":
            if uid not in self.marks:
                raise ValueError("Marque um nome antes de confirmar.")
            self.confirmed.add(uid)
            if self._everyone(room, self.confirmed):
                self._advance(room)
        elif action == "quemHint" and phase == "debate":
            if not self.card.hint:
                raise ValueError("Essa carta não tem pista.")
            if uid not in self.investigators:
                raise ValueError("Você já conhece essa história.")
            if uid in self.confirmed:
                raise ValueError("Seu palpite já foi confirmado.")
            self.hinted.add(uid)
        else:
            raise ValueError("Ação indisponível agora.")

    def _advance(self, room):
        if room.phase == "silent":
            self.first = dict(self.marks)
            self._enter(room, "debate")
        elif room.phase == "debate":
            self._reveal(room)
        elif self.step == "votes":
            self._step(room, "author")
        elif self.step == "author":
            self._step(room, "story" if self._tail() else "points")

    def _reveal(self, room):
        author = self.card.author
        result = {}
        for uid in self.participants:
            mark = self.marks.get(uid)
            if uid in self.investigators:
                right = mark == author
                worth = POINTS[self.marked_at.get(uid, 0)] - (uid in self.hinted)
                result[uid] = dict(
                    role="investigator", mark=mark, right=right, hinted=uid in self.hinted,
                    level=self.marked_at.get(uid, 0), points=max(1, worth) if right else 0,
                    switched=self.first.get(uid) == author and not right)
            else:
                result[uid] = dict(role="accomplice", mark=mark)
        self.result = result
        room.phase = "reveal"
        self._step(room, "votes")

    def _step(self, room, step):
        self._cancel()
        self.step = step
        if step != "votes":
            self._learn(room)
        if step in REVEAL_SECONDS:
            self._schedule(room, REVEAL_SECONDS[step])

    def _learn(self, room):
        """Whoever saw the author now knows the answer, in this and later matches."""
        card = self.card
        seen = set(card.seen) | set(self._online(room))
        if len(seen) > len(card.seen):
            if not card.seen:
                self.deck.remember(card)
            card.seen = sorted(seen)
            self.deck.save()

    def _next(self, room):
        if self.step in ("votes", "author"):
            self._step(room, "story" if self._tail() else "points")
        elif self.step == "story":
            self._step(room, "points")
        else:
            self._commit(room)
            self._deal(room)

    def _commit(self, room):
        card = self.card
        right = 0
        for uid, outcome in self.result.items():
            if outcome["role"] != "investigator":
                continue
            score = self.scores.setdefault(uid, dict(points=0, possible=0, right=0))
            score["points"] += outcome["points"]
            score["possible"] += POINTS[0]
            score["right"] += outcome["right"]
            right += outcome["right"]
            if outcome["mark"] and not outcome["right"]:
                self.accused[outcome["mark"]] += 1
            self.switched += outcome["switched"]
        reactions = Counter(self.reactions.values())
        stats = card.stats
        stats["plays"] = stats.get("plays", 0) + 1
        stats["right"] = stats.get("right", 0) + right
        stats["wrong"] = stats.get("wrong", 0) + len(self.investigators) - right
        for kind in REACTIONS:
            stats[kind] = stats.get(kind, 0) + reactions[kind]
        # A card the call found dull or confusing goes back to its sender instead of the next match.
        if card.status == "active":
            for kind in ("meh", "context"):
                if reactions[kind] >= 2 and reactions[kind] > reactions["pearl"]:
                    card.status, card.reason = "review", kind
                    break
        self.history.append(dict(round=room.round, quote=card.quote, author=card.author,
                                 right=right, investigators=len(self.investigators),
                                 pearls=reactions["pearl"]))
        self.notice = None
        self.deck.save()

    def _veto(self, room):
        """Anyone can pull the card without explaining. The round is void and replaced if possible."""
        card = self.card
        if card.status != "withdrawn":
            card.status, card.reason = "withdrawn", "match"
            self.deck.remember(card)
            self.deck.save()
        online = set(self._online(room))
        spare = [c for c, _ in self.deck.playable(online, self.automatic.values())
                 if c.id not in self.used and c.id not in self.queue]
        if spare:
            self.queue.insert(0, secrets.choice(spare).id)
        self.notice = "replaced" if spare else "dropped"
        room.round -= 1
        self._deal(room)

    def _finish(self, room):
        self._cancel()
        self.card = None
        self.step = None
        self.total = room.round
        room.phase = "final"

    # Clock

    def _enter(self, room, phase):
        room.phase = phase
        self._cancel()
        limit = PACES[self.pace][phase]
        if phase == "debate" and self._before():
            # The debate then runs in stages, each showing more of the conversation.
            self.level = 1
            limit = PACES[self.pace]["stage"]
        if limit > 0:
            self._schedule(room, limit)

    def _schedule(self, room, seconds):
        self._cancel()
        if seconds <= 0:
            return
        loop = asyncio.get_running_loop()
        self._deadline = loop.time() + seconds
        self._timer = loop.call_at(self._deadline, self._expire, room, self.token, room.phase, self.step)

    def _expire(self, room, token, phase, step):
        if token != self.token or phase != room.phase or step != self.step:
            return
        self._timer = None
        self._deadline = None
        if phase == "debate" and self._more_left():
            self._more(room)
        else:
            self._advance(room)
        room.changed()

    def _cancel(self):
        if self._timer:
            self._timer.cancel()
        self._timer = None
        self._deadline = None

    def remaining(self):
        if self._deadline is None:
            return 0
        return math.ceil(1000 * max(0.0, self._deadline - asyncio.get_running_loop().time()))

    # What each player sees

    def _lobby_view(self, room, uid):
        online = self._online(room)
        key = (self.deck.version, frozenset(online), self.rounds)
        if not self._plan or self._plan[0] != key:
            cards, fair = self.deck.plan(online, self.rounds, extra=self.automatic.values())
            self._plan = key, dict(
                ready=sum(c.ready() for c in self.deck.cards) + len(self.automatic),
                waiting=sum(c.state() == "waiting" for c in self.deck.cards),
                playable=len(self.deck.playable(online, self.automatic.values())), planned=len(cards), fair=fair)
        view = dict(self._plan[1])
        if room.quotes:
            view["discord"] = dict(busy=bool(self.search), found=len(self.automatic), note=self.search_note)
        view["mine"] = [self._card_view(c, uid) for c in reversed(self.deck.cards) if c.by == uid]
        asks = [c for c in self.deck.cards if uid in c.needs() and c.status != "withdrawn"]
        view["asks"] = [self._card_view(c, uid) for c in asks if uid not in c.approved and c.status == "active"]
        view["approved"] = [self._card_view(c, uid) for c in asks if uid in c.approved]
        return view

    @staticmethod
    def _card_view(card, uid):
        view = dict(id=card.id, by=card.by, quote=card.quote, author=card.author, level=card.level,
                    year=card.year, topic=card.topic, hint=card.hint,
                    story=[dict(line) for line in card.story], gap=card.gap, decoys=list(card.decoys),
                    twist=card.twist, state=card.state(), reason=card.reason,
                    missing=sorted(card.missing()), plays=card.stats.get("plays", 0))
        if uid == card.by:
            view["note"] = card.note
            view["stats"] = dict(card.stats)
        return view

    def _round_view(self, room, uid):
        card = self.card
        role = ("investigator" if uid in self.investigators else
                "accomplice" if uid in self.participants else "spectator")
        view = dict(quote=card.quote, level=card.level, options=list(self.options),
                    hasHint=bool(card.hint), role=role, mark=self.marks.get(uid),
                    confirmed=uid in self.confirmed, hinted=uid in self.hinted,
                    participants=sorted(self.participants),
                    marked=sorted(u for u in self.participants if u in self.marks),
                    done=sorted(self.confirmed))
        if card.level == "warmup":
            view.update(year=card.year, topic=card.topic)
        if uid in self.hinted:
            view["hint"] = card.hint
        reached = STEPS.index(self.step) if room.phase == "reveal" else -1
        context = self._context_view(room, reached)
        if context:
            view["context"] = context
            if uid in self.marks:
                view["worth"] = POINTS[self.marked_at.get(uid, 0)]
        if room.phase != "reveal":
            return view
        view["step"] = self.step
        view["votes"] = {u: self.marks[u] for u in sorted(self.participants) if u in self.marks}
        view["reaction"] = self.reactions.get(uid)
        if reached >= 1:
            view.update(author=card.author, year=card.year, topic=card.topic, hint=card.hint,
                        accomplices=sorted(self.participants - self.investigators))
        if reached >= 2:
            # A reply already in the conversation shows there, in its place.
            shown = {line["text"] for line in context["lines"]} if context else set()
            view.update(story=[dict(line) for line in card.story if line["text"] not in shown], gap=card.gap)
        if reached >= 3:
            view["result"] = {u: dict(outcome) for u, outcome in self.result.items()}
            view["reactions"] = dict(Counter(self.reactions.values()))
        return view

    def _context_view(self, room, reached):
        """The conversation visible now. Lines by the author stay anonymous until the reveal."""
        card = self.card
        lines = getattr(card, "context", None) or []
        before = [line for line in lines if line["offset"] < 0]
        if not before and not (reached >= 2 and lines):
            return None
        if reached >= 2:
            visible = lines
        else:
            visible = before[max(0, len(before) - CONTEXT[self.level]):] if self.level else []
        hidden = reached < 1
        return dict(
            level=self.level, worth=POINTS[self.level],
            levels=sum(len(before) > CONTEXT[level - 1] for level in range(1, len(CONTEXT))),
            stage=PACES[self.pace]["stage"], more=self._more_left(),
            lines=[dict(line, who=None if hidden and line["who"] == card.author else line["who"],
                        media=[_public_media(item) for item in line.get("media", [])],
                        emoji=[item and _public_media(item) for item in line.get("emoji", [])])
                   for line in visible],
        )

    def _score_view(self, room):
        scores = {uid: dict(score) for uid, score in self.scores.items()}
        if room.phase == "reveal" and self.step == "points":
            for uid, outcome in self.result.items():
                if outcome["role"] == "investigator":
                    score = scores.setdefault(uid, dict(points=0, possible=0, right=0))
                    score["points"] += outcome["points"]
                    score["possible"] += POINTS[0]
                    score["right"] += outcome["right"]
        return scores

    def _awards(self):
        pearl = max(self.history, key=lambda h: (h["pearls"], h["round"]), default=None)
        accused = self.accused.most_common(1)
        return dict(pearl=dict(pearl) if pearl and pearl["pearls"] else None,
                    accused=dict(id=accused[0][0], votes=accused[0][1]) if accused else None,
                    switched=self.switched)

    def snapshot(self, room, uid):
        phase = room.phase
        data = dict(rounds=self.rounds, pace=self.pace, seconds=dict(PACES[self.pace]),
                    total=self.total, scored=self.scored, notice=self.notice)
        named = set()
        if phase == "lobby":
            data["deck"] = self._lobby_view(room, uid)
            named |= set(self.deck.people)
        if phase in ACTIVE and self.card:
            data["round"] = view = self._round_view(room, uid)
            named |= set(view["options"]) | {line["who"] for line in view.get("story", [])}
            named |= {line["who"] for line in view.get("context", {}).get("lines", []) if line["who"]}
        if phase in ACTIVE or phase == "final":
            data["scores"] = self._score_view(room)
        if phase == "final":
            data["history"] = [dict(entry) for entry in self.history]
            data["awards"] = awards = self._awards()
            named |= {entry["author"] for entry in self.history}
            if awards["accused"]:
                named.add(awards["accused"]["id"])
        current = getattr(self.card, "names", None) or {}
        directory = {**self.names, **current, **self.deck.people}
        data["people"] = {u: dict(directory[u]) for u in named if u in directory}
        return data
