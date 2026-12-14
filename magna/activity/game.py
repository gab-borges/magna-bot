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

logger = logging.getLogger(__name__)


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

    def public(self):
        data = dict(id=self.id, name=self.name, avatar=self.avatar,
                    online=self.online, score=self.score, guessed=self.guess is not None)
        if self.result is not None:
            data["result"] = self.result
        return data


class Room:
    """Synchronous transitions on the bot's event loop. Only fetching photos awaits I/O.

    The owner calls join/leave once per user (first/last socket), and builds a
    fresh snapshot for each recipient whenever changed() is called.
    """

    def __init__(self, cog, scope, changed):
        self.cog = cog
        self.scope = scope
        self.changed = changed
        self.players = {}
        self.host = ""
        self.settings = dict(mode="aleatorio", location="map", seconds=30, rounds=ROUNDS_PER_GAME)
        self.phase = "lobby"
        self.round = 0
        self.rounds = []
        self.photo_token = ""
        self.error = None
        self._loading = None
        self._timer = None
        self._deadline = 0

    @property
    def photo_url(self):
        return self.rounds[self.round - 1]["URL"] if self.photo_token else None

    def join(self, uid, name, avatar):
        player = self.players.setdefault(uid, Player(uid, name, avatar))
        player.name, player.avatar, player.online = name, avatar, True
        if not self.host:
            self.host = uid
        self.changed()

    def leave(self, uid):
        if self.phase == "lobby":
            del self.players[uid]
        else:
            self.players[uid].online = False
        if self.host == uid:
            self.host = next((p.id for p in self.players.values() if p.online), "")
        self._check_complete()
        self.changed()

    def handle(self, uid, command):
        if uid not in self.players or not self.players[uid].online:
            raise ValueError("Entre na sala para jogar.")
        action = command.get("type") if isinstance(command, dict) else None
        if action == "guess":
            if self.phase != "playing" or command.get("roundId") != self.photo_token:
                raise ValueError("Essa rodada já terminou.")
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
        elif action == "next" and self.phase == "reveal":
            if self.round == len(self.rounds):
                self.phase = "final"
                self.photo_token = ""
            else:
                self._begin_round()
        elif (action == "stop" and self.phase in ("loading", "playing", "reveal")
              or action == "rematch" and self.phase == "final"):
            self._lobby()
        else:
            raise ValueError("Ação indisponível agora.")
        self.changed()

    def _lobby(self):
        if self._loading:
            self._loading.cancel()
            self._loading = None
        if self._timer:
            self._timer.cancel()
            self._timer = None
        self.phase = "lobby"
        self.photo_token = ""
        self.rounds = []
        self.round = 0
        self.players = {p.id: Player(p.id, p.name, p.avatar)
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
            self._begin_round()
        else:
            self._lobby()
            self.error = "Não encontrei fotos disponíveis. Tente novamente ou mude o modo."
        self.changed()

    def _begin_round(self):
        self.round += 1
        self.phase = "playing"
        self.photo_token = secrets.token_urlsafe(24)
        self.cog.mark_seen(self.scope, self.rounds[self.round - 1])
        for player in self.players.values():
            player.guess = player.result = None
        loop = asyncio.get_running_loop()
        self._deadline = loop.time() + self.settings["seconds"]
        self._timer = loop.call_at(self._deadline, self._timeout)

    def _remaining(self):
        if self.phase != "playing":
            return 0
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
        self.phase = "reveal"

    def snapshot(self, uid):
        state = dict(type="state", me=uid, host=self.host, phase=self.phase,
                     settings=dict(self.settings, rounds=len(self.rounds) or self.settings["rounds"]),
                     players=[p.public() for p in self.players.values()],
                     round=self.round, roundId=self.photo_token, remaining=self._remaining(),
                     photo=f"/api/photo/{self.photo_token}" if self.photo_token else None)
        if self.error:
            state["error"] = self.error
        if self.players[uid].guess is not None:
            state["mine"] = self.players[uid].guess
        if self.phase == "reveal":
            photo = self.rounds[self.round - 1]
            country = photo.get("Country", "")
            names = countries.find_all(country)
            state["answer"] = dict(
                year=int(photo["Year"]), point=_point(photo["Location"]),
                country=" ou ".join(c.name for c in names) or country,
                description=photo.get("Description") or "",
            )
        return state
