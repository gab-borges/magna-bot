"""One on-demand sample for Quem disse isso?, using the Activity's own bot."""
import asyncio
import hashlib
import math
import re
import secrets
import time
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta

import aiohttp
import discord

from magna.activity.access import API
from magna.activity.quem_disse import Card, LINE, QUOTE, _clean

READ = discord.Permissions(view_channel=True, read_message_history=True).value
FAILED = "Não consegui buscar as pérolas. Confira o acesso do Magna Games aos canais e tente novamente."
UNSAFE = re.compile(
    r"(?i)https?://|www\.|discord\.gg|@|<[#:/]|<a:|\|\||```|(?:\d[ .()+/-]*){7}|"
    r"\b(?:senha|token|cpf|pix|endereço|telefone|whatsapp|diagnóstico|segredo)\b"
)
LAUGH = re.compile(r"😂|🤣|💀|😹|😆|k{3,}|(?:ha){2,}|(?:rs){3,}|risad|laugh|lul|hehe", re.I)
TURN = re.compile(r"\b(?:mas|até que|só que|agora|afinal|nunca|sempre|juro|prometo|literalmente)\b", re.I)


# Rotate the prompts between matches. A search hit alone never qualifies a line.
COMMON = ("nunca", "achei", "queria", "pior")
SPECIFIC = ("juro", "odeio", "prefiro", "sonhei", "medo")
PERSONAL = re.compile(
    r"\b(?:eu|meu|minha|comigo|sou|fui|tive|tenho|vou|tava|estava|fiz|faria|quero|gosto|"
    r"juro|odeio|prefiro|sonhei|achei|queria|prometo|acredito|descobri)\b", re.I
)


class QuoteError(ValueError):
    """Safe to display in the lobby."""


@dataclass
class DiscordCard(Card):
    # These cards live only in the room. Remember both halves to avoid reusing a reveal.
    fingerprints: tuple = ()
    quality: int = 0


def _public(channel, guild, base):
    # Even one member/role exception denying either permission disqualifies a channel.
    if (channel.get("guild_id") != guild or channel.get("type") != 0 or channel.get("nsfw")
            or not isinstance(channel.get("permission_overwrites"), list)):
        return False
    for rule in channel["permission_overwrites"]:
        if rule["id"] == guild and rule["type"] == 0:
            base = (base & ~int(rule["deny"])) | int(rule["allow"])
        elif int(rule["deny"]) & READ:
            return False
    return base & READ == READ


def _line(message, channel, authors):
    author = message.get("author", {})
    if (message.get("channel_id") != channel or author.get("id") not in authors or author.get("bot")
            or message.get("webhook_id") or message.get("type") not in (0, 19)
            or any(message.get(key) for key in ("attachments", "embeds", "sticker_items", "message_snapshots", "poll"))):
        return None
    try:
        text = _clean(message.get("content"), QUOTE, "frase", required=True, lines=6)
    except ValueError:
        return None
    if text.startswith(("%", "/", "!", ">")) or UNSAFE.search(text):
        return None
    return text


def _words(text):
    return set(re.findall(r"[^\W\d_]{2,}", LAUGH.sub(" ", text.casefold())))


def _distinctive(text):
    # A self-contained personal take with a hook. "eu nunca vi isso" isn't one.
    words = _words(text)
    return (len(words) >= 7 and len(text) >= 38 and bool(PERSONAL.search(text))
            and bool(words.intersection(COMMON + SPECIFIC) or TURN.search(text) or LAUGH.search(text)))


def _laughs(message):
    # Don't add counts across emoji: the same person may have reacted several times.
    return max((r["count"] for r in message.get("reactions", [])
                if LAUGH.search(r["emoji"].get("name") or "")), default=0)


def highlights(messages, channel, name, authors, players):
    """Only pair explicit Discord replies. Never infer a conversation by adjacency."""
    lines = {}
    replies = {}
    laughing = {}
    for msg in messages:
        text = _line(msg, channel, authors)
        if not text:
            continue
        useful = len(_words(text)) >= 3 and len(text) >= 15
        if useful:
            lines[msg["id"]] = (msg, text)
        ref = msg.get("message_reference") or {}
        if msg["type"] != 19 or ref.get("channel_id") != channel:
            continue
        if LAUGH.search(text):
            laughing.setdefault(ref.get("message_id"), set()).add(msg["author"]["id"])
        if useful and len(text) <= LINE and text.count("\n") < 4:
            replies.setdefault(ref.get("message_id"), []).append((msg, text))

    for mid, (msg, text) in lines.items():
        author = msg["author"]["id"]
        laughs = max(_laughs(msg), len(laughing.get(mid, set()) - {author}))
        pinned = msg.get("pinned", False)
        personal = _distinctive(text)
        score = 4 * pinned + min(laughs, 4) + bool(TURN.search(text))
        story = []
        best = 0
        ids = [mid]
        for reply, body in replies.get(mid, []):
            who = reply["author"]["id"]
            if len(players - {author, who}) < 2 or body.casefold() == text.casefold():
                continue
            strength = 2 * bool(_laughs(reply) or LAUGH.search(body) or _distinctive(body))
            # A long counterpoint closing a personal story or question can work without emoji.
            if TURN.search(body):
                strength += 1
                if len(_words(body)) >= 6 and (PERSONAL.search(text) or text.endswith("?")):
                    strength += 1
            relevant = laughs or pinned or strength or (personal and len(_words(body)) >= 5)
            if relevant and strength + 1 > best:
                story = [dict(who=who, text=body)]
                best = strength + 1
                ids = [mid, reply["id"]]
        # A generic exchange, or a single reaction in isolation, is too little.
        if not (personal or (pinned and len(_words(text)) >= 5) or laughs >= 2 or (story and (laughs or best >= 3))):
            continue
        when = discord.utils.snowflake_time(int(mid))
        topic = "#" + name[:59]
        yield DiscordCard(
            quality=score + best * 2 + (2 if personal else 0),
            fingerprints=tuple(hashlib.sha256(key.encode()).hexdigest() for key in ids),
            id="discord:" + mid, by=author, author=author, quote=text, story=story,
            approved=[line["who"] for line in story], year=when.year, topic=topic,
            hint=f"Em {when:%m/%Y}, no canal {topic}.", twist=bool(story),
        )


class DiscordQuotes:
    """One instance per authorized guild. Only server configuration supplies channel IDs."""

    def __init__(self, guild, channels, token):
        self.guild = guild
        self.channels = channels
        self._token = token
        self._next = 0

    @classmethod
    def configured(cls, value, guilds, token):
        if not value.strip():
            return {}
        guild, *channels = (item.strip() for item in value.split(","))
        if (guild not in guilds or not 1 <= len(channels) <= 3 or len(set(channels)) != len(channels)
                or any(not re.fullmatch("[1-9][0-9]{0,19}", cid) for cid in channels)):
            raise ValueError("Defina QUEM_DISCORD com o ID de um servidor autorizado e de 1 a 3 canais.")
        return {guild: cls(guild, channels, token)}

    async def _get(self, session, path, **params):
        async with session.get(API + path, params=params, allow_redirects=False,
                               headers={"Authorization": f"Bot {self._token}"}) as response:
            if response.status == 202:
                raise QuoteError("O Discord ainda está preparando a busca. Tente de novo em alguns instantes.")
            if response.status == 404 and path.startswith("/channels/") and "/messages/" in path:
                return None  # Deleted reply target.
            if response.status == 429:
                delay = math.ceil(float(response.headers.get("Retry-After", 60)))
                self._next = max(self._next, time.monotonic() + delay)
                raise QuoteError(f"O Discord pediu uma pausa. Tente novamente em {delay} s.")
            if response.status == 403 and path.endswith("/search"):
                raise QuoteError("Confira o Message Content Intent e o acesso ao histórico do Magna Games.")
            if response.status != 200:
                raise QuoteError(FAILED)
            return await response.json()

    async def fetch(self, session, authors, players, until):
        people = sorted(authors)
        params = dict(limit=25, author_id=people, author_type="user", channel_id=self.channels,
                      has=["-link", "-image", "-file", "-video", "-sticker", "-snapshot"])
        if until:
            try:
                day = date.fromisoformat(until)
                if not date(2015, 1, 1) <= day <= datetime.now(UTC).date():
                    raise ValueError
            except (ValueError, TypeError):
                raise ValueError("Escolha uma data entre 2015 e hoje.") from None
            end = datetime.combine(day + timedelta(days=1), datetime.min.time(), UTC)
            params["max_id"] = discord.utils.time_snowflake(end)
        wait = math.ceil(self._next - time.monotonic())
        if wait > 0:
            raise ValueError(f"Aguarde {wait} s para buscar de novo.")
        self._next = time.monotonic() + 30
        try:
            async with asyncio.timeout(18):
                return await self._sample(session, authors, players, params)
        except QuoteError:
            raise
        except (aiohttp.ClientError, TimeoutError, KeyError, TypeError, ValueError, AttributeError, OverflowError):
            raise QuoteError(FAILED) from None

    async def _sample(self, session, authors, players, params):
        roles = await self._get(session, f"/guilds/{self.guild}/roles")
        base = next((int(role["permissions"]) for role in roles if role["id"] == self.guild), 0)
        channels = {}
        for cid in self.channels:
            path = f"/channels/{cid}"
            channel = await self._get(session, path)
            if channel.get("id") != cid or not _public(channel, self.guild, base):
                raise QuoteError("Use somente canais de texto que todo o servidor pode ler, inclusive o histórico.")
            channels[cid] = channel["name"]

        # No history crawl. Ask Discord directly about the consenting players.
        async def search(**query):
            data = await self._get(session, f"/guilds/{self.guild}/messages/search", **params, **query)
            hits = [m for group in data["messages"] for m in group
                    if m.get("channel_id") in channels and m.get("hit") is not False]
            if hits and not any(m.get("content") for m in hits):
                raise QuoteError("Não recebi texto. Confira o Message Content Intent do Magna Games.")
            return {m["id"]: m for m in hits if _line(m, m["channel_id"], authors)}

        replies = await search(replied_to_user_id=params["author_id"])
        if len(players) >= 4:
            # Busy channels often have few pairs of text messages among the latest replies.
            replies.update(await search(replied_to_user_id=params["author_id"], content="mas"))
        messages = dict(replies)
        first, second, reserve = secrets.SystemRandom().sample(COMMON, 3)
        for word in (first, second, secrets.choice(SPECIFIC)):
            messages.update(await search(content=word))
        if "max_id" not in params:
            messages.update(await search(pinned="true"))

        def strong():
            return [mid for mid, msg in messages.items() if msg.get("pinned") or _distinctive(msg["content"])]

        if len(strong()) < 7:
            messages.update(await search(content=reserve))
        if len(players) >= 4:
            # Search for the payoff to the promising lines, not just recent replies.
            targets = strong()[:25]
            if targets:
                messages.update(await search(replied_to_message_id=targets))
            # Search omits the original text. Only resolve replies between opted-in people.
            await self._parents(session, replies.values(), messages, authors)
        ranked = []
        for cid, name in channels.items():
            ranked.extend(highlights(messages.values(), cid, name, authors, players))
        result = []
        used = set()
        for card in sorted(ranked, key=lambda c: -c.quality):
            texts = {" ".join(body.casefold().split()) for body in
                     [card.quote, *(line["text"] for line in card.story)]}
            if texts.isdisjoint(used):
                result.append(card)
                used.update(texts)
        return result

    async def _parents(self, session, replies, messages, authors):
        candidates = {}
        for msg in replies:
            ref = msg.get("message_reference") or {}
            key = ref.get("message_id", "")
            cid, body = msg["channel_id"], msg["content"]
            if (msg["type"] != 19 or ref.get("channel_id") != cid or key in messages
                    or not re.fullmatch("[0-9]{1,20}", key) or len(body) > LINE
                    or len(_words(body)) < 3):
                continue
            priority = 2 * bool(LAUGH.search(body)) + bool(TURN.search(body))
            priority += 2 * bool(_distinctive(body))
            if priority:
                priority += len(_words(body)) >= 6
                candidates[(cid, key)] = max(priority, candidates.get((cid, key), 0))
        resolved = 0
        for cid, key in sorted(candidates, key=candidates.get, reverse=True)[:6]:
            parent = await self._get(session, f"/channels/{cid}/messages/{key}")
            if not parent or parent.get("id") != key:
                continue
            text = _line(parent, cid, authors)
            if text and len(text) >= 15 and len(_words(text)) >= 3:
                messages[key] = parent
                resolved += 1
                if resolved == 3:
                    break
