"""One server-authoritative Activity room, independent of the WebSocket transport."""
import asyncio
import logging
import math
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime

from cogs.timeguessr import (
    MAX_ROUNDS, ROUNDS_PER_GAME, Guess, TimeGuessr, haversine, location_score,
    playable, year_score,
)
from magna import countries
from magna.activity.codenames import Codenames
from magna.activity.infiltrado import Infiltrado
from magna.activity.quem_disse import QuemDisse
from magna.activity.tribunal import Tribunal

logger = logging.getLogger(__name__)
# The clock starts once every player has the photo, or after this many seconds.
READY_SECONDS = 30
GAMES = ("timeguessr", "infiltrado", "tribunal", "codenames", "quemdisse")


def _integer(value, low, high):
    # bool is a subclass of int in Python but a different type on the wire.
    return type(value) is int and low <= value <= high


def _settings(raw):
    if not isinstance(raw, dict):
        raise ValueError("Configuração inválida.")
    mode, location = raw.get("mode"), raw.get("location")
    seconds, rounds = raw.get("seconds"), raw.get("rounds")
    limit = ROUNDS_PER_GAME if mode == "diario" else MAX_ROUNDS
    if mode not in ("aleatorio", "diario") or location not in ("map", "country"):
        raise ValueError("Modo inválido.")
    if not _integer(seconds, TimeGuessr.min_round_time, TimeGuessr.max_round_time):
        raise ValueError("Use de 10 a 120 segundos por rodada.")
    if not _integer(rounds, 1, limit):
        raise ValueError(f"Escolha de 1 a {limit} rodadas.")
    return dict(mode=mode, location=location, seconds=seconds, rounds=rounds)


def _valid_point(point):
    if not isinstance(point, dict):
        return False
    lat, lng = point.get("lat"), point.get("lng")
    return (type(lat) in (int, float) and -90 <= lat <= 90
            and type(lng) in (int, float) and -180 <= lng <= 180)


def _point(raw):
    return {"lat": raw["lat"], "lng": raw["lng"]}


def _guess(raw, location):
    if not isinstance(raw, dict) or not _integer(raw.get("year"), 1800, datetime.now(UTC).year):
        raise ValueError("Escolha um ano entre 1800 e o ano atual.")
    if location == "map":
        if not _valid_point(raw.get("point")):
            raise ValueError("Marque um local no mapa.")
        return {"year": raw["year"], "point": _point(raw["point"])}
    text = raw.get("country")
    country = countries.find(text) if isinstance(text, str) and len(text) <= 100 else None
    if not country:
        raise ValueError("Escolha um país da lista.")
    return {"year": raw["year"], "country": country.name}


@dataclass
class Player:
    id: str
    name: str
    avatar: str | None
    online: bool = True
    score: int = 0
    guess: dict | None = None
    result: dict | None = None
    latency: int | None = None  # round trip in ms, as the player's client measured it

    def public(self):
        data = dict(id=self.id, name=self.name, avatar=self.avatar, online=self.online,
                    score=self.score, guessed=self.guess is not None, latency=self.latency)
        if self.result is not None:
            data["result"] = self.result
        return data


class Room:
    """Synchronous transitions on the bot's event loop. Only fetching photos awaits I/O.

    The owner calls join/leave once per user (first/last socket), and builds a
    fresh snapshot for each recipient whenever changed() is called.
    """

    def __init__(self, cog, scope, changed, *, quotes=None, context=None):
        self.quotes = quotes
        self.context = context  # the conversation around a Discord card, fetched per round
        self.cog = cog
        self.scope = scope
        self.changed = changed
        self.players = {}
        self.spy = None
        self.tribunal = None
        self.codenames = None
        self.quem = None
        self.host = ""
        self.votes = {}  # player id -> the game they want next, only in the menu
        self.settings = dict(mode="aleatorio", location="map", seconds=30, rounds=ROUNDS_PER_GAME)
        self.phase = "menu"
        self.round = 0
        self.rounds = []
        self._tokens = []
        self.photo_token = ""
        self.next_token = ""
        self.error = None
        self._loading = None
        self._timer = None
        self._deadline = None
        self._ready = set()
        self._next_ready = set()

    @property
    def photo_url(self):
        return self.rounds[self.round - 1]["URL"] if self.photo_token else None

    def media_for(self, token):
        """The Discord URL behind a picture in a Quem disse isso? conversation, else None."""
        return self.quem.media_for(token) if self.quem and token else None

    def photo_for(self, token):
        """The upstream URL behind the current or any upcoming round's token, else None."""
        if not token or not self.photo_token or self.round < 1:
            return None
        for idx in range(self.round - 1, min(len(self._tokens), len(self.rounds))):
            if self._tokens[idx] == token:
                return self.rounds[idx]["URL"]
        return None

    def join(self, uid, name, avatar):
        player = self.players.setdefault(uid, Player(uid, name, avatar))
        player.name, player.avatar, player.online = name, avatar, True
        if not self.host:
            self.host = uid
        if self.codenames:
            self.codenames.update(self)
        if self.quem:
            self.quem.update(self)
        self.changed()

    def leave(self, uid):
        self.votes.pop(uid, None)
        if self.phase in ("menu", "lobby"):
            del self.players[uid]
            if not self.players:
                self.phase = "menu"
                self.spy = None
                self.tribunal = None
                self.codenames = None
                self._close_quem()
                self.error = None
        else:
            self.players[uid].online = False
        if self.host == uid:
            self.host = next((p.id for p in self.players.values() if p.online), "")
        if self.spy:
            self.spy.check_votes(self)
        elif self.tribunal:
            self.tribunal.check_votes(self)
        elif self.codenames:
            self.codenames.update(self)
        elif self.quem:
            self.quem.update(self)
        else:
            self._check_ready()
            self._check_complete()
            self._check_next()
        self.changed()

    def set_latency(self, uid, value):
        """Show each player's connection to the others, broadcasting only clear changes."""
        player = self.players.get(uid)
        if not player or not _integer(value, 0, 60_000):
            return
        old = player.latency
        if old is None or abs(value - old) > max(50, old // 4):
            player.latency = value
            self.changed()

    def handle(self, uid, command):
        if uid not in self.players or not self.players[uid].online:
            raise ValueError("Entre na sala para jogar.")
        action = command.get("type") if isinstance(command, dict) else None
        if action == "passHost":
            target = self.players.get(command.get("player"))
            if uid != self.host or not target or not target.online or target.id == uid:
                raise ValueError("Só o líder pode passar a liderança, e para alguém na sala.")
            self.host = target.id
            self.votes.pop(target.id, None)
            self.changed()
            return
        if action == "gameVote":
            game = command.get("game")
            if self.phase != "menu" or uid == self.host or game not in GAMES:
                raise ValueError("Os votos são só no menu de jogos.")
            if self.votes.get(uid) == game:
                del self.votes[uid]
            else:
                self.votes[uid] = game
            self.changed()
            return
        if action == "openMenu":
            if uid != self.host or self.phase not in ("lobby", "final"):
                raise ValueError("Só o anfitrião pode voltar ao menu na sala de espera ou no fim da partida.")
            if self.phase == "final":
                self._lobby()
            self.phase = "menu"
            self.votes = {}
            self.spy = None
            self.tribunal = None
            self.codenames = None
            self._close_quem()
            self.error = None
            self.changed()
            return
        if action == "selectGame":
            game = command.get("game")
            if uid != self.host or self.phase != "menu" or game not in GAMES:
                raise ValueError("Só o anfitrião pode escolher o jogo no menu.")
            self.phase = "lobby"
            self.votes = {}
            self.spy = Infiltrado() if game == "infiltrado" else None
            self.tribunal = Tribunal() if game == "tribunal" else None
            self.codenames = Codenames() if game == "codenames" else None
            self._close_quem()
            if game == "quemdisse":
                self.quem = QuemDisse(self)
                self.quem.update(self)
            self.error = None
            self.changed()
            return
        if self.spy:
            if not action:
                raise ValueError("Ação inválida.")
            self.spy.handle(self, uid, command)
            self.changed()
            return
        if self.tribunal:
            if not action:
                raise ValueError("Ação inválida.")
            self.tribunal.handle(self, uid, command)
            self.changed()
            return
        if self.codenames:
            if not action:
                raise ValueError("Ação inválida.")
            self.codenames.handle(self, uid, command)
            self.changed()
            return
        if self.quem:
            if not action:
                raise ValueError("Ação inválida.")
            self.quem.handle(self, uid, command)
            self.changed()
            return
        if action == "ready":
            if (self.phase == "playing" and self._deadline is None and uid not in self._ready
                    and command.get("roundId") == self.photo_token):
                self._ready.add(uid)
                self._check_ready()
                self.changed()
            return  # Late or repeated notices change nothing.
        if action == "next" and self.phase == "reveal":
            round_id = command.get("roundId")
            if round_id is not None and round_id != self.photo_token:
                return  # Late or repeated click from a previous round.
            if uid not in self._next_ready:
                self._next_ready.add(uid)
                self._check_next()
                self.changed()
            return
        if action == "guess":
            if self.phase != "playing" or command.get("roundId") != self.photo_token:
                raise ValueError("Essa rodada já terminou.")
            if self._deadline is None:
                raise ValueError("Aguarde a foto carregar para todos.")
            if self._remaining() == 0:
                self._timeout()
                raise ValueError("Tempo esgotado.")
            self.players[uid].guess = _guess(command.get("guess"), self.settings["location"])
            self._check_complete()
        elif uid != self.host:
            raise ValueError("Só quem está no comando da sala pode fazer isso.")
        elif action == "configure" and self.phase == "lobby":
            self.settings = _settings(command.get("settings"))
            self.error = None
        elif action == "start" and self.phase == "lobby":
            self.phase = "loading"
            self.error = None
            self._loading = asyncio.create_task(self._load())
        elif (action == "stop" and self.phase in ("loading", "playing", "reveal")
              or action == "rematch" and self.phase == "final"):
            self._lobby()
        else:
            raise ValueError("Ação indisponível agora.")
        self.changed()

    def _close_quem(self):
        if self.quem:
            self.quem.close(self)
            self.quem = None

    def _lobby(self):
        if self.spy:
            self.spy.reset()
        if self.tribunal:
            self.tribunal.reset()
        if self.codenames:
            self.codenames.reset()
        if self.quem:
            self.quem.reset()
        if self._loading:
            self._loading.cancel()
            self._loading = None
        if self._timer:
            self._timer.cancel()
            self._timer = None
        self.phase = "lobby"
        self.photo_token = ""
        self.next_token = ""
        self._tokens = []
        self._next_ready = set()
        self.rounds = []
        self.round = 0
        self.players = {p.id: Player(p.id, p.name, p.avatar, latency=p.latency)
                        for p in self.players.values() if p.online}

    async def close(self):
        loading = self._loading
        self._lobby()
        if loading:
            await asyncio.gather(loading, return_exceptions=True)

    async def _load(self):
        try:
            source = await self.cog.fetch_rounds(
                self.settings["mode"], self.scope, self.settings["rounds"]
            )
            rounds = [item for item in source or []
                      if playable(item) and _valid_point(item["Location"])
                      and isinstance(item["URL"], str)
                      and isinstance(item.get("Country"), str)
                      and isinstance(item.get("Description") or "", str)]
        except Exception:
            logger.exception("Could not load Activity photos")
            rounds = []
        if asyncio.current_task() is not self._loading:
            return  # A stopped game must never replace a more recent one.
        self._loading = None
        if rounds:
            self.rounds = rounds[:self.settings["rounds"]]
            self._tokens = [secrets.token_urlsafe(24) for _ in self.rounds]
            self._begin_round()
        else:
            self._lobby()
            self.error = "Não encontrei fotos disponíveis. Tente novamente ou mude o modo."
        self.changed()

    def _begin_round(self):
        self.round += 1
        self.phase = "playing"
        # All match tokens are minted at start so clients can cache every upcoming photo during round 1.
        self.photo_token = self._tokens[self.round - 1]
        self.next_token = self._tokens[self.round] if self.round < len(self._tokens) else ""
        self.cog.mark_seen(self.scope, self.rounds[self.round - 1])
        for player in self.players.values():
            player.guess = player.result = None
        self._ready = set()
        self._next_ready = set()
        self._deadline = None
        self._timer = asyncio.get_running_loop().call_later(READY_SECONDS, self._start_clock)

    def _check_next(self):
        if self.phase == "reveal" and self.host and all(
            p.id in self._next_ready for p in self.players.values() if p.online
        ):
            if self.round == len(self.rounds):
                self.phase = "final"
                self.photo_token = ""
                self.next_token = ""
                self._tokens = []
                self._next_ready = set()
            else:
                self._begin_round()

    def _check_ready(self):
        if self.phase == "playing" and self._deadline is None and all(
            p.id in self._ready for p in self.players.values() if p.online
        ):
            self._start_clock()

    def _start_clock(self):
        """Count down only once everyone sees the photo, so a slow download costs no time."""
        if self.phase != "playing" or self._deadline is not None:
            return
        self._timer.cancel()
        loop = asyncio.get_running_loop()
        self._deadline = loop.time() + self.settings["seconds"]
        self._timer = loop.call_at(self._deadline, self._timeout)
        self.changed()

    def _remaining(self):
        if self.phase != "playing":
            return 0
        if self._deadline is None:
            return 1000 * self.settings["seconds"]
        return max(0, math.ceil(1000 * (self._deadline - asyncio.get_running_loop().time())))

    def _check_complete(self):
        if self.phase == "playing" and self.host and all(
            p.guess is not None for p in self.players.values() if p.online
        ):
            self._reveal()

    def _timeout(self):
        self._reveal()
        self.changed()

    def _reveal(self):
        self._timer.cancel()
        self._timer = None
        photo = self.rounds[self.round - 1]
        guesses = {p.id: p.guess for p in self.players.values() if p.guess is not None}
        if self.settings["location"] == "country":
            # Use the chat game's scoring, including answers with multiple countries.
            choices = {uid: Guess(None, g["country"], g["year"], countries.find(g["country"]))
                       for uid, g in guesses.items()}
            results = self.cog.score_round(photo, choices)
        for uid, guess in guesses.items():
            if self.settings["location"] == "country":
                country = choices[uid].country
                guess = dict(guess, point=dict(lat=country.lat, lng=country.lng))
                result = results[uid]
                points, km, correct = result.score, result.km, result.right_country
            else:
                pin, target = guess["point"], photo["Location"]
                km = haversine(pin["lat"], pin["lng"], target["lat"], target["lng"])
                points = year_score(guess["year"], int(photo["Year"])) + location_score(km)
                correct = False
            player = self.players[uid]
            player.score += points
            player.result = dict(guess=guess, points=points, km=km, correctCountry=correct)
        self._next_ready = set()
        self.phase = "reveal"

    def snapshot(self, uid):
        state = dict(type="state", me=uid, host=self.host, phase=self.phase,
                     settings=dict(self.settings, rounds=len(self.rounds) or self.settings["rounds"]),
                     players=[p.public() for p in self.players.values()],
                     round=self.round, roundId=self.photo_token, remaining=self._remaining(),
                     photo=f"/api/photo/{self.photo_token}" if self.photo_token else None,
                     next=f"/api/photo/{self.next_token}" if self.next_token else None)
        if self.phase == "menu":
            state["votes"] = dict(self.votes)
        if self.spy:
            state["spy"] = self.spy.snapshot(uid, self.phase)
            state["roundId"] = self.spy.token
            return state
        if self.tribunal:
            state["tribunal"] = self.tribunal.snapshot(uid, self.phase)
            state["roundId"] = self.tribunal.token
            state["remaining"] = self.tribunal.remaining_ms(self.phase)
            return state
        if self.codenames:
            state["codenames"] = self.codenames.snapshot(self, uid)
            state["roundId"] = self.codenames.token
            state["remaining"] = self.codenames.remaining()
            return state
        if self.quem:
            state["quem"] = self.quem.snapshot(self, uid)
            state["roundId"] = self.quem.token
            state["remaining"] = self.quem.remaining()
            return state
        if self.phase in ("playing", "reveal") and self._tokens:
            upcoming = [f"/api/photo/{t}" for t in self._tokens[self.round:]]
            if upcoming:
                state["upcoming"] = upcoming
        if self.phase == "playing" and self._deadline is None:
            online = [p.id for p in self.players.values() if p.online]
            state["waiting"] = dict(ready=sum(uid in self._ready for uid in online), total=len(online))
        if self.error:
            state["error"] = self.error
        if self.players[uid].guess is not None:
            state["mine"] = self.players[uid].guess
        if self.phase == "reveal":
            photo = self.rounds[self.round - 1]
            country = photo.get("Country", "")
            names = countries.find_all(country)
            state["nextReady"] = [p.id for p in self.players.values() if p.online and p.id in self._next_ready]
            state["answer"] = dict(
                year=int(photo["Year"]), point=_point(photo["Location"]),
                country=" ou ".join(c.name for c in names) or country,
                description=photo.get("Description") or "",
            )
        return state
