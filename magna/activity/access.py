"""Bind a game seat to a Discord user, never to client-supplied profile data."""
import base64
import collections
import re
import secrets
import struct
import time
from dataclasses import dataclass

import discord
from nacl.exceptions import BadSignatureError
from nacl.signing import SigningKey, VerifyKey


API = "https://discord.com/api/v10"
TICKET_TTL = 120
# Discord limits button URLs to 512 characters. Pack the expiry, three
# snowflakes, nonce and guild-avatar flag, then append avatar key + NUL + name.
TICKET = struct.Struct("!dQQQ16s?")
INVALID_TICKET = "Link inválido, expirado ou já usado. Peça outro com /timeguessr_web."
INVALID_AUTH = "Não consegui validar seu acesso pelo Discord. Abra a atividade novamente."
# Anyone on the internet can make the service call Discord with junk codes and
# tokens. Discord bans an IP that sends too many invalid requests, and the bot
# shares that IP, so cap the calls for the whole service. One player joining
# takes three calls.
DISCORD_CALLS = 60
DISCORD_WINDOW = 60
BUSY = "Muitas tentativas de entrada agora. Tente de novo em um minuto."


@dataclass(frozen=True)
class Identity:
    uid: str
    name: str
    avatar: str | None
    scope: str
    room: str


def _key(cls, value):
    try:
        return cls(bytes.fromhex(value))
    except (TypeError, ValueError):
        raise ValueError("A chave Ed25519 deve ter 32 bytes em hexadecimal.") from None


def _encode(signed):
    return base64.urlsafe_b64encode(signed).rstrip(b"=").decode("ascii")


def _avatar(uid, key, guild=None):
    if not key:
        return None
    path = f"guilds/{guild}/users/{uid}/avatars" if guild else f"avatars/{uid}"
    return f"https://cdn.discordapp.com/{path}/{key}.png?size=128"


class Invitations:
    """Bot side. The signing key stays out of the public-facing game server."""

    def __init__(self, signing_key_hex, guilds):
        self._key = _key(SigningKey, signing_key_hex)
        self.guilds = frozenset(guilds)

    def issue(self, member: discord.Member) -> str:
        scope = str(member.guild.id)
        if scope not in self.guilds:
            raise ValueError("O jogo não está disponível neste servidor.")
        channel = member.voice and member.voice.channel
        if not isinstance(channel, discord.VoiceChannel):
            raise ValueError("Entre em um canal de voz e tente de novo.")
        avatar = member.guild_avatar or member.avatar
        header = TICKET.pack(time.time() + TICKET_TTL, member.id, member.guild.id, channel.id,
                             secrets.token_bytes(16), member.guild_avatar is not None)
        key = avatar.key.encode() if avatar else b""
        return _encode(self._key.sign(header + key + b"\0" + member.display_name.encode()))


async def _response(request):
    async with request as response:
        if response.status != 200:
            raise ValueError(INVALID_AUTH)
        try:
            data = await response.json()
        except ValueError:
            raise ValueError(INVALID_AUTH) from None
        if not isinstance(data, dict):
            raise ValueError(INVALID_AUTH)
        return data


def _credential(value):
    if not isinstance(value, str) or not re.fullmatch(r"[!-~]{1,2048}", value):
        raise ValueError(INVALID_AUTH)
    return value


class Access:
    """Web side. An installation accepts either signed links or SDK sessions."""

    def __init__(self, mode, guilds, client_id="", client_secret="", bot_token="", verify_key_hex=""):
        self.mode = mode
        self.client_id = ""
        self.guilds = frozenset(guilds)
        if mode == "browser":
            self._verify = _key(VerifyKey, verify_key_hex)
            self._started = time.time()
            self._used = {}
        elif mode == "discord":
            if not isinstance(client_id, str) or not client_id.isdecimal() or not client_secret or not bot_token:
                raise ValueError("Faltam as credenciais da aplicação do Discord.")
            self.client_id = client_id
            self._client_secret = client_secret
            self._bot_token = bot_token
            self._calls = collections.deque()
        else:
            raise ValueError("Modo de acesso inválido.")

    def _redeem(self, ticket):
        if not isinstance(ticket, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,2048}", ticket):
            raise ValueError(INVALID_TICKET)
        try:
            signed = base64.urlsafe_b64decode(ticket + "=" * (-len(ticket) % 4))
            if _encode(signed) != ticket:
                raise ValueError
            message = self._verify.verify(signed)
            expiry, uid, scope, room, nonce, guild_avatar = TICKET.unpack_from(message)
            key, name = message[TICKET.size:].decode().split("\0", 1)
        except (BadSignatureError, ValueError, struct.error):
            raise ValueError(INVALID_TICKET) from None

        now = time.time()
        # Both containers share the host clock. Links from before startup are
        # no longer safe to redeem because the in-memory replay cache was lost.
        if (str(scope) not in self.guilds or not now < expiry
                or not self._started <= expiry - TICKET_TTL <= now):
            raise ValueError(INVALID_TICKET)
        # The single event loop consumes the nonce before yielding to another socket.
        self._used = {key: end for key, end in self._used.items() if end > now}
        if nonce in self._used:
            raise ValueError(INVALID_TICKET)
        self._used[nonce] = expiry
        avatar = _avatar(uid, key, scope if guild_avatar else None)
        return Identity(str(uid), name, avatar, str(scope), str(room))

    def _spend(self):
        """Count one call to Discord, or refuse it past the service-wide cap."""
        now = time.monotonic()
        while self._calls and self._calls[0] <= now - DISCORD_WINDOW:
            self._calls.popleft()
        if len(self._calls) >= DISCORD_CALLS:
            raise ValueError(BUSY)
        self._calls.append(now)

    async def exchange(self, session, code: str) -> str:
        if self.mode != "discord":
            raise ValueError(INVALID_AUTH)
        code = _credential(code)
        self._spend()
        data = await _response(session.post(
            "https://discord.com/api/oauth2/token", allow_redirects=False,
            data={"grant_type": "authorization_code", "client_id": self.client_id,
                  "client_secret": self._client_secret, "code": code},
        ))
        return _credential(data.get("access_token"))

    async def authenticate(self, session, payload) -> Identity:
        if not isinstance(payload, dict):
            raise ValueError(INVALID_AUTH)
        if self.mode == "browser":
            return self._redeem(payload.get("ticket"))

        token = _credential(payload.get("accessToken"))
        instance = payload.get("instanceId")
        if not isinstance(instance, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,256}", instance):
            raise ValueError(INVALID_AUTH)

        # identify includes the user on this endpoint. /users/@me alone would
        # also accept an OAuth token issued to a different Discord application.
        self._spend()
        auth = await _response(session.get(
            f"{API}/oauth2/@me", headers={"Authorization": f"Bearer {token}"}, allow_redirects=False,
        ))
        app, scopes, user = auth.get("application"), auth.get("scopes"), auth.get("user")
        if (not isinstance(app, dict) or app.get("id") != self.client_id
                or not isinstance(scopes, list) or "identify" not in scopes
                or not isinstance(user, dict)):
            raise ValueError(INVALID_AUTH)
        uid = user.get("id")
        name = user.get("global_name") or user.get("username")
        if not isinstance(uid, str) or not uid.isdecimal() or not isinstance(name, str) or not name:
            raise ValueError(INVALID_AUTH)

        self._spend()
        active = await _response(session.get(
            f"{API}/applications/{self.client_id}/activity-instances/{instance}",
            headers={"Authorization": f"Bot {self._bot_token}"}, allow_redirects=False,
        ))
        location, users = active.get("location"), active.get("users")
        scope = location.get("guild_id") if isinstance(location, dict) else None
        if (active.get("application_id") != self.client_id or active.get("instance_id") != instance
                or not isinstance(scope, str) or scope not in self.guilds
                or not isinstance(users, list) or uid not in users):
            raise ValueError("Você precisa participar da atividade em um servidor autorizado.")

        return Identity(uid, name, _avatar(uid, user.get("avatar")), scope, instance)
