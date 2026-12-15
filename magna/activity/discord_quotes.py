"""One on-demand sample for Quem disse isso?, using the Activity's own bot.

Anyone's messages in the server's public text channels can be quoted, whether or
not they are in the call. Each round can also show the conversation around the
quote, fetched only when the round is dealt.
"""
import asyncio
import hashlib
import math
import re
import secrets
import time
from collections import Counter
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta

import aiohttp
import discord

from magna.activity.access import API, _avatar
from magna.activity.quem_disse import Card, LINE, QUOTE, _clean

READ = discord.Permissions(view_channel=True, read_message_history=True).value
FAILED = "Não consegui buscar as pérolas. Confira o acesso do Magna Games aos canais e tente novamente."
UNSAFE = re.compile(
    r"(?i)https?://|www\.|discord\.gg|@|<[#:/]|<a:|\|\||```|(?:\d[ .()+/-]*){7}|"
    r"\b(?:senha|token|cpf|pix|endereço|telefone|whatsapp|diagnóstico|segredo)\b"
)
# Context lines may mention people or link things. Only these hide a line entirely.
PRIVATE = re.compile(
    r"(?i)\|\||(?:\d[ .()+/-]*){7}|\b(?:senha|token|cpf|pix|endereço|telefone|whatsapp|diagnóstico|segredo)\b"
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
PAGE = 25
# Discord search refuses offsets past this. Deeper pages sample older conversations.
MAX_OFFSET = 9975
MAX_CHANNELS = 25
# Authors to ask Discord for replies to, among those found in the first searches.
REPLY_AUTHORS = 10
# Messages fetched around a quote: up to this many before and after it.
AROUND = 15
BEFORE, AFTER = 7, 5
CONTEXT_TEXT = 280


class QuoteError(ValueError):
    """Safe to display in the lobby."""


@dataclass
class DiscordCard(Card):
    # These cards live only in the room. Remember both halves to avoid reusing a reveal.
    fingerprints: tuple = ()
    quality: int = 0
    names: dict = None  # uid -> {name, avatar} for everyone shown with the card
    channel: str = ""
    message: str = ""
    # Filled when the round is dealt: [{who, text, offset}], offset < 0 before the quote.
    context: list = field(default_factory=list)
    context_loaded: bool = False


def _profile(author):
    name = author.get("global_name") or author.get("username") or "Alguém"
    key = author.get("avatar")
    return dict(name=str(name)[:32], avatar=_avatar(author["id"], key) if isinstance(key, str) else None)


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


def _person(message):
    author = message.get("author", {})
    # A deleted account keeps its messages but no name worth guessing.
    deleted = re.match(r"(?i)deleted[ _]user", str(author.get("username") or author.get("global_name") or ""))
    return (isinstance(author.get("id"), str) and not deleted and not author.get("bot") and not author.get("system")
            and not message.get("webhook_id") and message.get("type") in (0, 19))


def _line(message, channel):
    """Anyone's plain text message, never a bot's, a link, an attachment or private data."""
    if (message.get("channel_id") != channel or not _person(message)
            or any(message.get(key) for key in ("attachments", "embeds", "sticker_items", "message_snapshots", "poll"))):
        return None
    try:
        text = _clean(message.get("content"), QUOTE, "frase", required=True, lines=6)
    except ValueError:
        return None
    if text.startswith(("%", "/", "!", ">")) or UNSAFE.search(text):
        return None
    return text


def _context_text(message):
    """A conversation line as people saw it, with mentions as names and without links."""
    mentions = {m["id"]: _profile(m)["name"] for m in message.get("mentions", []) if isinstance(m.get("id"), str)}
    text = message.get("content") or ""
    text = re.sub(r"<@!?(\d+)>", lambda m: "@" + mentions.get(m.group(1), "alguém"), text)
    text = re.sub(r"<a?:(\w+):\d+>", r":\1:", text)
    text = re.sub(r"<[#@&][!&]?\d+>", "#canal", text)
    text = re.sub(r"(?i)https?://\S+|www\.\S+|discord\.gg/\S+", "[link]", text)
    if PRIVATE.search(text):
        return "(mensagem oculta)"
    if message.get("attachments") or message.get("sticker_items"):
        text = (text + " [anexo]").strip()
    try:
        text = _clean(text, 10_000, "fala", lines=6)
    except ValueError:
        text = " ".join(text.split())
    if len(text) > CONTEXT_TEXT:
        text = text[:CONTEXT_TEXT - 1].rstrip() + "…"
    return text or "[anexo]"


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


def highlights(messages, channel, name, players):
    """Only pair explicit Discord replies. Never infer a conversation by adjacency."""
    lines = {}
    replies = {}
    laughing = {}
    for msg in messages:
        text = _line(msg, channel)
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
        names = {author: _profile(msg["author"])}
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
                names = {author: _profile(msg["author"]), who: _profile(reply["author"])}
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
            hint=f"Em {when:%m/%Y}, no canal {topic}.", twist=bool(story), names=names,
            channel=channel, message=mid,
        )


class DiscordQuotes:
    """One instance per authorized guild. Only server configuration chooses the guild and channels."""

    def __init__(self, guild, channels, token):
        self.guild = guild
        self.channels = channels  # empty: every text channel the whole server can read
        self._token = token
        self._next = 0

    @classmethod
    def configured(cls, value, guilds, token):
        if not value.strip():
            return {}
        guild, *channels = (item.strip() for item in value.split(","))
        channels = [cid for cid in channels if cid]
        if (guild not in guilds or len(channels) > MAX_CHANNELS or len(set(channels)) != len(channels)
                or any(not re.fullmatch("[1-9][0-9]{0,19}", cid) for cid in channels)):
            raise ValueError("Defina QUEM_DISCORD com o ID de um servidor autorizado e, se quiser, os canais.")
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

    async def fetch(self, session, players, until):
        params = dict(limit=PAGE, author_type="user",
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
            async with asyncio.timeout(25):
                return await self._sample(session, players, params)
        except QuoteError:
            raise
        except (aiohttp.ClientError, TimeoutError, KeyError, TypeError, ValueError, AttributeError, OverflowError):
            raise QuoteError(FAILED) from None

    async def _channels(self, session):
        roles = await self._get(session, f"/guilds/{self.guild}/roles")
        base = next((int(role["permissions"]) for role in roles if role["id"] == self.guild), 0)
        if not self.channels:
            found = await self._get(session, f"/guilds/{self.guild}/channels")
            channels = {c["id"]: c["name"] for c in found if _public(c, self.guild, base)}
            if not channels:
                raise QuoteError("Nenhum canal de texto aberto a todo o servidor.")
            return dict(sorted(channels.items())[:MAX_CHANNELS])
        channels = {}
        for cid in self.channels:
            channel = await self._get(session, f"/channels/{cid}")
            if channel.get("id") != cid or not _public(channel, self.guild, base):
                raise QuoteError("Use somente canais de texto que todo o servidor pode ler, inclusive o histórico.")
            channels[cid] = channel["name"]
        return channels

    async def _sample(self, session, players, params):
        channels = await self._channels(session)
        params = dict(params, channel_id=list(channels))
        rng = secrets.SystemRandom()
        seen = Counter()  # every person in the results, even without a usable line

        # No history crawl. Ask Discord directly for a few kinds of message.
        async def search(**query):
            data = await self._get(session, f"/guilds/{self.guild}/messages/search", **params, **query)
            hits = [m for group in data["messages"] for m in group
                    if m.get("channel_id") in channels and m.get("hit") is not False]
            if hits and not any(m.get("content") for m in hits):
                raise QuoteError("Não recebi texto. Confira o Message Content Intent do Magna Games.")
            seen.update(m["author"]["id"] for m in hits if _person(m))
            total = data.get("total_results")
            return {m["id"]: m for m in hits if _line(m, m["channel_id"])}, total if type(total) is int else 0

        messages = {}
        first, second, reserve = rng.sample(COMMON, 3)
        for word in (first, second, rng.choice(SPECIFIC)):
            found, total = await search(content=word)
            messages.update(found)
            if word != first and total > PAGE:
                # The latest page alone keeps the same few people and weeks in every match.
                found, _ = await search(content=word, offset=rng.randrange(PAGE, min(total, MAX_OFFSET)))
                messages.update(found)
        if "max_id" not in params:
            messages.update((await search(pinned="true"))[0])

        def strong():
            return [mid for mid, msg in messages.items() if msg.get("pinned") or _distinctive(msg["content"])]

        def authors(ids):
            return Counter(messages[mid]["author"]["id"] for mid in ids)

        if len(strong()) < 7:
            messages.update((await search(content=reserve))[0])
        # Whoever showed up without a good line yet gets one search of their own.
        quiet = [uid for uid, _ in seen.most_common() if uid not in authors(strong())][:REPLY_AUTHORS]
        if quiet:
            messages.update((await search(author_id=quiet))[0])
        # Replies to whoever wrote the most promising lines so far.
        talkers = authors(strong())
        talkers.update(authors(messages))
        repliers = [uid for uid, _ in talkers.most_common(REPLY_AUTHORS)]
        replies = {}
        if repliers:
            replies = (await search(replied_to_user_id=repliers))[0]
            if len(players) >= 4:
                # Busy channels often have few pairs of text messages among the latest replies.
                replies.update((await search(replied_to_user_id=repliers, content="mas"))[0])
        messages.update(replies)
        if len(players) >= 4:
            # Search for the payoff to the promising lines, not just recent replies.
            targets = strong()[:25]
            if targets:
                messages.update((await search(replied_to_message_id=targets))[0])
            # Search omits the original text. Resolve a few parents of promising replies.
            await self._parents(session, replies.values(), messages)
        ranked = []
        for cid, name in channels.items():
            ranked.extend(highlights(messages.values(), cid, name, players))
        result = []
        used = set()
        for card in sorted(ranked, key=lambda c: -c.quality):
            texts = {" ".join(body.casefold().split()) for body in
                     [card.quote, *(line["text"] for line in card.story)]}
            if texts.isdisjoint(used):
                result.append(card)
                used.update(texts)
        return result

    async def _parents(self, session, replies, messages):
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
            text = _line(parent, cid)
            if text and len(text) >= 15 and len(_words(text)) >= 3:
                messages[key] = parent
                resolved += 1
                if resolved == 3:
                    break

    async def context(self, session, card):
        """The conversation around a card's message, for one round. Empty when unavailable."""
        if not card.channel or not card.message:
            return []
        try:
            async with asyncio.timeout(10):
                data = await self._get(session, f"/channels/{card.channel}/messages",
                                       around=card.message, limit=AROUND)
        except (QuoteError, aiohttp.ClientError, TimeoutError):
            return []
        if not isinstance(data, list):
            return []
        mid = int(card.message)
        before, after = [], []
        for message in sorted(data, key=lambda m: int(m["id"])):
            key = int(message["id"])
            if key == mid or message.get("channel_id") != card.channel or not _person(message):
                continue
            who = message["author"]["id"]
            if card.names is not None and who not in card.names:
                card.names[who] = _profile(message["author"])
            (before if key < mid else after).append(dict(who=who, text=_context_text(message)))
        before, after = before[-BEFORE:], after[:AFTER]
        return ([dict(line, offset=i - len(before)) for i, line in enumerate(before)]
                + [dict(line, offset=i + 1) for i, line in enumerate(after)])
