import asyncio
import json
import os
import tempfile
from pathlib import Path
from unittest import IsolatedAsyncioTestCase
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock, Mock, patch

import discord

from magna.activity import quem_disse
from magna.activity.discord_quotes import DiscordCard, DiscordQuotes, _sent, highlights
from magna.activity.game import Room
from magna.activity.quem_disse import Deck

PLAYERS = set("abcd")
QUOTE = "Eu prometo que hoje vou dormir antes da meia noite"
REPLY = "Mas você mandou isso às quatro da manhã"
CHANNEL = dict(id="45", guild_id="12", type=0, name="geral", permission_overwrites=[])


def msg(mid="100", uid="a", text=QUOTE, parent=None, laughs=0, **kwargs):
    data = dict(id=mid, author={"id": uid, "global_name": uid.upper()}, channel_id="45", type=0, content=text)
    if parent:
        data.update(type=19, message_reference=dict(message_id=parent["id"], channel_id="45"),
                    referenced_message=parent)
    if laughs:
        data["reactions"] = [dict(emoji=dict(name="😂"), count=laughs)]
    return {**data, **kwargs}


def cards(*messages):
    return list(highlights(messages, {"45": "geral"}))


def reply_to(body, status=200):
    ctx = MagicMock()
    ctx.__aenter__.return_value = Mock(status=status, headers={}, json=AsyncMock(return_value=body))
    return ctx


def session(*bodies, status=200):
    client = Mock()
    client.get.side_effect = [reply_to(body, status) for body in bodies]
    return client


def router(search, routes=None):
    """Answer each Discord path: search results come from a function of the query."""
    client = Mock()
    routes = {"/guilds/12/channels": [CHANNEL], "/channels/45": CHANNEL, **(routes or {})}

    def get(url, params=None, **kwargs):
        path = url.removeprefix("https://discord.com/api/v10")
        if path.endswith("/messages/search"):
            return reply_to(search(params))
        return reply_to(routes[path])
    client.get.side_effect = get
    return client


def searches(client):
    return [c.kwargs["params"] for c in client.get.call_args_list if c.args[0].endswith("/messages/search")]


class DiscordQuoteTests(IsolatedAsyncioTestCase):
    def test_disabled_by_default_and_scoped(self):
        configure = DiscordQuotes.configured
        self.assertEqual(configure("", {"12"}, "dummy"), {})
        for invalid in ("13", "13,45", "12,bad", "12,34,34", "12," + ",".join(str(i) for i in range(1, 27))):
            with self.assertRaises(ValueError):
                configure(invalid, {"12"}, "dummy")
        self.assertEqual(list(configure("12, 45", {"12", "67"}, "dummy")), ["12"])
        self.assertEqual(configure("12", {"12"}, "dummy")["12"].channels, [])
        self.assertEqual(configure("12,1,2,3,4", {"12"}, "dummy")["12"].channels, list("1234"))

    def test_any_text_but_commands(self):
        for text in ("ok", "kkkkkkkkkkkkkkkkkk", "eu nunca vi isso", "%play toca aquela musica",
                     "!skip essa música horrível agora", "/roll 2d20 pra ver quem paga", "$w personagem aleatório pra mim",
                     ";;queue mostra a fila aí", "-p never gonna give you up", "m!help me ajuda aqui bot"):
            self.assertFalse(cards(msg(text=text, laughs=3)), text)
        for data in (dict(author=dict(id="a", bot=True)), dict(webhook_id="25"),
                     dict(author=dict(id="a", username="Deleted User")),
                     dict(author=dict(id="a", username="deleted_user_1a2b3c")),
                     dict(attachments=[{}]), dict(type=6), dict(message_snapshots=[{}])):
            self.assertFalse(cards(msg(pinned=True, **data)))
        # Links, mentions, numbers and any words are fine, with or without reactions.
        for text in ("acessem https://example.org que tá muito bom", "olha meu cpf aqui 123.456.789-00",
                     "meu pix é esse aqui galera", "||meu plano super secreto agora||", "hoje vou ali na esquina",
                     "- comprar pão\n- pagar a conta de luz"):
            self.assertTrue(cards(msg(text=text)), text)
        quote = cards(msg(text="fala com o <@7> sobre <:pepe:123> em https://example.org/x",
                          mentions=[dict(id="7", username="caio")]))[0].quote
        self.assertEqual(quote, "fala com o @caio sobre :pepe: em 🔗 example.org/x")
        self.assertTrue(cards(msg(uid="z")))  # anyone, playing or not
        self.assertEqual(cards(msg(channel_id="99"))[0].topic, "#conversa")  # any channel

    def test_a_real_reply(self):
        root = msg(laughs=2)
        self.assertFalse(cards(root, msg("101", "b", REPLY))[0].story)
        reply = msg("101", "b", REPLY, root)
        card = cards(root, reply)[0]
        self.assertEqual(card.story, [dict(who="b", text=REPLY, at=_sent("101"))])
        self.assertTrue(card.twist)
        self.assertTrue(card.ready())
        self.assertEqual(card.knows(), set())  # the author and the replier guess too
        self.assertEqual((card.channel, card.message), ("45", "100"))
        self.assertEqual(card.names, {"a": dict(name="A", avatar=None), "b": dict(name="B", avatar=None)})
        self.assertTrue(cards(root, msg("101", "z", REPLY, root))[0].story)
        self.assertFalse(cards(msg("101", "b", REPLY, msg(channel_id="99")))[0].story)

    def test_a_personal_punchline_completes_the_setup(self):
        root = msg(text="Alguém aqui ainda acredita no amor?")
        reply = msg("101", "b", "Eu prefiro acreditar na volta do meu dinheiro", root)
        pair = cards(root, reply)
        self.assertEqual(pair[0].story, [dict(who="b", text=reply["content"], at=_sent("101"))])
        self.assertGreater(pair[0].quality, pair[1].quality)

    def test_an_actual_counterpoint_can_complete_a_question_without_emoji(self):
        root = msg(text="Alguém aqui ainda acredita no amor?")
        answer = msg("101", "b", "Mas isso conta para abater no imposto de renda?", root)
        self.assertEqual(cards(root, answer)[0].story[0]["text"], answer["content"])
        self.assertEqual(cards(root, msg("102", "b", "mas isso é normal", root))[0].quote, root["content"])

    def test_two_friends_laughing_but_not_one_friend_twice(self):
        root = msg(text="A torradeira acabou de pedir demissão")
        laugh = msg("102", "b", "kkkkkk", root)
        once = cards(root, laugh, msg("103", "b", "🤣", root))[0]
        twice = cards(root, laugh, msg("103", "c", "🤣", root))[0]
        self.assertEqual(twice.quote, root["content"])
        self.assertGreater(twice.quality, once.quality)

    async def test_any_channel_the_bot_can_read(self):
        found = [CHANNEL, {**CHANNEL, "id": "46", "name": "voz", "type": 2}]
        other = "Eu juro que nunca mais vou comer pastel de vento"

        def search(params):
            return dict(messages=[[msg()], [msg("200", "c", other, channel_id="60")]])
        thread = {**CHANNEL, "id": "60", "name": "uma thread", "type": 11}
        client = router(search, {"/guilds/12/channels": found, "/channels/60": thread})
        batch = await DiscordQuotes("12", [], "dummy").fetch(client, PLAYERS, "")
        self.assertEqual({c.topic for c in batch}, {"#geral", "#uma thread"})
        self.assertFalse(any("channel_id" in params for params in searches(client)))  # the whole server
        # Channels set in QUEM_DISCORD narrow the search, and must belong to the server.
        client = router(search)
        batch = await DiscordQuotes("12", ["45"], "dummy").fetch(client, PLAYERS, "")
        self.assertEqual({c.topic for c in batch}, {"#geral"})
        self.assertTrue(all(params["channel_id"] == ["45"] for params in searches(client)))
        for bad in (dict(id="999"), dict(guild_id="67")):
            with self.assertRaisesRegex(ValueError, "canais do servidor"):
                await DiscordQuotes("12", ["45"], "dummy").fetch(session({**CHANNEL, **bad}), PLAYERS, "")

    async def test_random_pages_of_random_months_without_keywords(self):
        client = router(lambda params: dict(messages=[[msg()]], total_results=4000))
        await DiscordQuotes("12", [], "dummy").fetch(client, PLAYERS, "")
        queries = searches(client)
        self.assertFalse(any("content" in params for params in queries))
        start = discord.utils.time_snowflake(datetime(2015, 1, 1, tzinfo=UTC))
        eras = {(params["min_id"], params["max_id"]) for params in queries if "min_id" in params}
        self.assertGreaterEqual(len(eras), 7)
        for low, high in eras:
            self.assertGreaterEqual(low, start)
            span = discord.utils.snowflake_time(high) - discord.utils.snowflake_time(low)
            self.assertLessEqual(span, timedelta(days=31))
        # Each month and the pins get a second page somewhere further in.
        offsets = [params["offset"] for params in queries if "offset" in params]
        self.assertEqual(len(offsets), 8)
        self.assertTrue(all(25 <= offset < 4000 for offset in offsets))

    async def test_anyone_fixed_origin_capped_requests_dedupe_and_rate_limit(self):
        root = msg(pinned=True)
        reply = msg("101", "b", REPLY, root)
        del reply["referenced_message"]
        other = "Eu juro que nunca mais vou comer pastel de vento na feira"
        result = dict(messages=[[reply], [msg("102", "z", other)], [msg("103", channel_id="77")]])
        client = router(lambda params: result, {"/channels/45/messages/100": root})
        source = DiscordQuotes("12", ["45"], "dummy")
        batch = await source.fetch(client, PLAYERS, "")
        self.assertEqual({card.author for card in batch}, {"a", "z"})  # "z" isn't playing
        self.assertEqual(next(c for c in batch if c.author == "a").story[0]["text"], REPLY)
        self.assertLessEqual(client.get.call_count, 30)
        for call in client.get.call_args_list:
            self.assertTrue(call.args[0].startswith("https://discord.com/api/v10/"))
            self.assertFalse(call.kwargs["allow_redirects"])
            self.assertEqual(call.kwargs["headers"]["Authorization"], "Bot dummy")
        self.assertTrue(client.get.call_args.args[0].endswith("/channels/45/messages/100"))
        queries = searches(client)
        for params in queries:
            self.assertEqual(params["limit"], 25)
            self.assertEqual(params["channel_id"], ["45"])
        self.assertIn(["102"], [params.get("replied_to_message_id") for params in queries])
        with self.assertRaisesRegex(ValueError, "Aguarde"):
            await source.fetch(client, PLAYERS, "")

    async def test_waits_out_a_short_pause(self):
        searched = []
        pause = MagicMock()
        pause.__aenter__.return_value = Mock(status=429, headers={"Retry-After": "0.01"})
        client = Mock()

        def get(url, params=None, **kwargs):
            if not url.endswith("/messages/search"):
                return reply_to(CHANNEL)
            searched.append(params)
            return pause if len(searched) == 1 else reply_to(dict(messages=[[msg()]]))
        client.get.side_effect = get
        source = DiscordQuotes("12", ["45"], "dummy")
        self.assertEqual(len(await source.fetch(client, PLAYERS, "")), 1)
        self.assertEqual(searched[0], searched[1])

    async def test_finds_a_direct_followup_to_a_selected_line(self):
        root = msg()
        line = "O sol já tá batendo na janela"
        replies = dict(messages=[[msg("101", "b", line, root)], [msg("102", "d", REPLY, root, author=dict(id="d", bot=True))]])

        def search(params):
            if "replied_to_message_id" in params:
                return replies
            return dict(messages=[[root]] if "min_id" in params else [])
        client = router(search)
        batch = await DiscordQuotes("12", ["45"], "dummy").fetch(client, PLAYERS, "")
        self.assertEqual(batch[0].story[0]["text"], line)
        self.assertEqual(searches(client)[-1]["replied_to_message_id"], ["100"])

    async def test_historical_sample_no_new_pins(self):
        client = router(lambda params: dict(messages=[[msg()]]))
        source = DiscordQuotes("12", ["45"], "dummy")
        with self.assertRaisesRegex(ValueError, "data"):
            await source.fetch(client, PLAYERS, "2020-02-31")
        self.assertEqual(len(await source.fetch(client, PLAYERS, "2020-02-29")), 1)
        queries = searches(client)
        until = discord.utils.time_snowflake(datetime(2020, 3, 1, tzinfo=UTC))
        self.assertTrue(all(params["max_id"] <= until for params in queries))
        self.assertFalse(any("pinned" in params for params in queries))
        self.assertEqual(queries[-1]["replied_to_message_id"], ["100"])

    async def test_errors_reveal_no_credentials_or_content(self):
        empty = dict(messages=[[msg(str(i), text="")] for i in range(5)])
        for client, reason in [(session({}, status=429), "pausa"), (session({}, status=403), "acesso"),
                               (session(CHANNEL, empty), "Message Content")]:
            with self.assertRaisesRegex(ValueError, reason) as error:
                await DiscordQuotes("12", ["45"], "secret").fetch(client, PLAYERS, "")
            self.assertNotIn("secret", str(error.exception))

    async def test_context_is_the_conversation_around_the_quote(self):
        card = cards(msg(laughs=2))[0]
        around = [
            msg("100", text=QUOTE),
            msg("90", "b", "alguém viu o <@7>? manda https://example.org", mentions=[dict(id="7", username="caio")]),
            msg("95", "c", "eu de novo <:pepe:123>", attachments=[{}]),
            msg("97", "e", "meu cpf é 123.456.789-00"),
            msg("98", "bot", "sou um bot", author=dict(id="bot", bot=True)),
            msg("104", "b", "kkkkkkk " + "a" * 400),
            msg("99", "x", "fora do canal", channel_id="77"),
        ]
        client = router(None, {"/channels/45/messages": around})
        lines = await DiscordQuotes("12", ["45"], "dummy").context(client, card)
        self.assertEqual([(line["offset"], line["who"]) for line in lines], [(-3, "b"), (-2, "c"), (-1, "e"), (1, "b")])
        self.assertEqual(lines[0]["text"], "alguém viu o @caio? manda 🔗 example.org")
        self.assertEqual(lines[1]["text"], "eu de novo \ue0000\ue001")
        self.assertEqual(lines[1]["emoji"], [dict(name="pepe", url="https://cdn.discordapp.com/emojis/123.webp?size=96")])
        self.assertEqual(lines[1]["media"], [dict(kind="file", name="", spoiler=False)])
        self.assertEqual(lines[2]["text"], "meu cpf é 123.456.789-00")
        self.assertEqual(len(lines[3]["text"]), 280)
        self.assertEqual(client.get.call_args.kwargs["params"], dict(around="100", limit=15))
        self.assertEqual(card.names["e"]["name"], "E")
        failing = Mock()
        failing.get.side_effect = [reply_to({}, status=500)]
        self.assertEqual(await DiscordQuotes("12", ["45"], "dummy").context(failing, card), [])


class DiscordMediaTests(IsolatedAsyncioTestCase):
    def test_pictures_gifs_stickers_and_previews_as_discord_shows_them(self):
        from magna.activity.discord_quotes import _context_text
        big = dict(content_type="image/png", proxy_url="https://media.discordapp.net/attachments/1/2/a.png?ex=1",
                   url="https://cdn.discordapp.com/attachments/1/2/a.png", width=1280, height=640, size=9)
        text, media, _ = _context_text(msg(text="olha isso", attachments=[big, dict(big, filename="SPOILER_b.png")]))
        self.assertEqual(text, "olha isso")
        self.assertEqual(media[0], dict(kind="image", url=big["proxy_url"] + "&width=640&height=320",
                                        width=1280, height=640, spoiler=False))
        self.assertTrue(media[1]["spoiler"])
        gif = dict(type="gifv", url="https://tenor.com/view/x", video=dict(
            proxy_url="https://images-ext-1.discordapp.net/external/v.mp4", width=200, height=100))
        self.assertEqual(_context_text(msg(text="https://tenor.com/view/x", embeds=[gif]))[:2],
                         ("", [dict(kind="gifv", url=gif["video"]["proxy_url"], width=200, height=100)]))
        article = dict(type="article", url="https://news.example/a", title="Título", description="meu cpf é 123.456.789-00",
                       provider=dict(name="Notícias"), thumbnail=dict(proxy_url="https://images-ext-1.discordapp.net/t.png"))
        text, media, _ = _context_text(msg(text="leiam https://news.example/a", embeds=[article]))
        self.assertEqual(text, "leiam 🔗 news.example/a")
        self.assertEqual(media, [dict(kind="link", site="Notícias", title="Título", description="meu cpf é 123.456.789-00",
                                      thumb="https://images-ext-1.discordapp.net/t.png")])
        stickers = [dict(id="55", name="Gato", format_type=1), dict(id="56", name="Lottie", format_type=3)]
        self.assertEqual(_context_text(msg(text="", sticker_items=stickers))[1],
                         [dict(kind="sticker", url="https://media.discordapp.net/stickers/55.png?size=160",
                               width=160, height=160, name="Gato")])
        video = dict(content_type="video/mp4", proxy_url="https://media.discordapp.net/v.mp4", size=99 * 2 ** 20)
        self.assertEqual(_context_text(msg(text="", attachments=[video]))[1][0]["kind"], "file")

    def test_custom_emoji_become_images(self):
        from magna.activity.discord_quotes import _context_text
        text, _, emoji = _context_text(msg(text="olha <a:festa:9> isso \ue000 <:chad:12>"))
        self.assertEqual(text, "olha \ue0000\ue001 isso  \ue0001\ue001")  # a stray marker is dropped
        self.assertEqual([e["url"] for e in emoji], ["https://cdn.discordapp.com/emojis/9.gif?size=96",
                                                     "https://cdn.discordapp.com/emojis/12.webp?size=96"])
        text, _, emoji = _context_text(msg(text="a" * 277 + " <:chad:12>"))
        self.assertTrue(text.endswith("a…"))
        self.assertEqual(emoji, [None])
        many = " ".join(f"<:e{i}:{i}>" for i in range(25))
        text, _, emoji = _context_text(msg(text=many))
        self.assertEqual(len(emoji), 20)
        self.assertIn(":e24:", text)

    async def test_a_clip_the_browser_cannot_play_becomes_an_animated_picture(self):
        import shutil
        import subprocess
        from magna.activity.server import animate
        self.assertEqual(await animate(b"png", "image/png"), (b"png", "image/png"))
        if not shutil.which("ffmpeg"):
            self.skipTest("ffmpeg is not installed")
        with tempfile.TemporaryDirectory() as folder:
            clip = Path(folder, "clip.mp4")
            subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=24:duration=1",
                            "-pix_fmt", "yuv420p", "-c:v", "libx264", str(clip)], check=True)
            data, kind = await animate(clip.read_bytes(), "video/mp4")
        self.assertEqual(kind, "image/webp")
        self.assertEqual((data[:4], data[8:12]), (b"RIFF", b"WEBP"))
        from aiohttp import web
        with self.assertRaises(web.HTTPBadGateway):
            await animate(b"not a video", "video/mp4")

    async def test_proxy_serves_only_discord_media(self):
        from aiohttp import web
        from magna.activity.server import download_media
        for url in ("http://media.discordapp.net/a.png", "https://example.org/a.png",
                    "https://media.discordapp.net.evil.org/a.png", "https://user@cdn.discordapp.com/a.png",
                    "https://images-ext-x.discordapp.net/a.png"):
            with self.assertRaises(web.HTTPBadGateway):
                await download_media(Mock(), url)
        for kind, ok in (("image/gif", True), ("video/mp4", True), ("text/html", False)):
            response = MagicMock()
            response.status, response.content_type = 200, kind

            async def chunks(size):
                yield b"data"
            response.content.iter_chunked = chunks
            ctx = MagicMock()
            ctx.__aenter__.return_value = response
            client = Mock()
            client.get.return_value = ctx
            if ok:
                self.assertEqual(await download_media(client, "https://images-ext-1.discordapp.net/x"), (b"data", kind))
                self.assertFalse(client.get.call_args.kwargs["allow_redirects"])
            else:
                with self.assertRaises(web.HTTPBadGateway):
                    await download_media(client, "https://cdn.discordapp.com/x")


class DiscordRoomTests(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(os.environ, {"DATA_DIR": tmp.name})
        env.start()
        self.addCleanup(env.stop)
        # The reply alone would be a card too. The search drops it as a repeat of the story.
        self.fetch = AsyncMock(return_value=cards(msg(laughs=2), msg("101", "b", REPLY, msg(laughs=2)))[:1])
        self.room = Room(Mock(), "12", Mock(), quotes=self.fetch)
        self.addAsyncCleanup(self.room.close)
        for uid in "abcd":
            self.room.join(uid, uid, None)
        self.send("a", "selectGame", game="quemdisse")
        self.game = self.room.quem

    def send(self, uid, action, **kwargs):
        self.room.handle(uid, dict(type=action, **kwargs))

    def view(self, uid="d"):
        return self.room.snapshot(uid)["quem"]

    async def search(self):
        self.send("a", "quemSearch")
        await self.game.search

    async def test_anyone_can_be_quoted_and_only_host_can_fetch(self):
        with self.assertRaises(ValueError):
            self.send("b", "quemSearch")
        self.send("a", "quemSearch", channel="99")
        self.assertTrue(self.view()["deck"]["discord"]["busy"])
        with self.assertRaises(ValueError):
            self.send("a", "start")
        await self.game.search
        self.fetch.assert_awaited_once_with(PLAYERS, "")
        self.assertEqual(self.view()["deck"]["playable"], 1)

    async def test_two_players_both_guess_even_their_own_conversation(self):
        for uid in "cd":
            self.room.leave(uid)
        await self.search()
        self.assertEqual(self.view("a")["deck"]["playable"], 1)
        self.send("a", "start")
        self.assertEqual(self.room.phase, "guess")
        for uid in "ab":  # a wrote the quote and b replied to it
            self.assertEqual(self.view(uid)["round"]["role"], "investigator")
            self.send(uid, "quemMark", option="a", roundId=self.game.token)
        self.assertEqual(self.room.phase, "reveal")
        result = self.game.result
        self.assertTrue(all(result[uid]["right"] and result[uid]["points"] for uid in "ab"))

    async def test_one_player_can_play_alone(self):
        for uid in "bcd":
            self.room.leave(uid)
        await self.search()
        self.assertEqual(self.view("a")["deck"]["playable"], 1)
        self.send("a", "start")
        self.assertEqual(self.room.phase, "guess")
        self.assertEqual(self.view("a")["round"]["role"], "investigator")
        self.send("a", "quemMark", option="a", roundId=self.game.token)
        self.assertEqual(self.room.phase, "reveal")
        self.assertTrue(self.game.result["a"]["right"])
        for _ in range(len(quem_disse.STEPS)):
            if self.room.phase == "reveal":
                self.send("a", "next", roundId=self.game.token)
        self.assertEqual(self.room.phase, "final")
        self.assertTrue(self.view("a")["scored"])

    async def test_context_grows_during_the_guess_and_dates_show_at_the_reveal(self):
        lines = [dict(who=who, text=f"fala {i}", offset=i - 7, at=1600000000 + i) for i, who in enumerate("bacbcza")]
        lines.append(dict(who="b", text=REPLY, offset=1, at=1600000100))
        self.room.context = AsyncMock(return_value=lines)
        await self.search()
        self.send("a", "start")
        await asyncio.gather(*self.game._context.values())
        self.room.context.assert_awaited_once()
        round_ = self.view()["round"]
        self.assertEqual(round_["context"], dict(level=0, levels=3, lines=[]))  # the quote alone first
        self.assertIsNotNone(self.game._stage)
        self.game._show_more(self.room, self.game.token)
        context = self.view()["round"]["context"]
        self.assertEqual(context["level"], 1)
        self.assertEqual([(line["who"], line["text"]) for line in context["lines"]], [("z", "fala 5"), (None, "fala 6")])
        self.assertFalse(any("at" in line for line in context["lines"]))  # dates would narrow it down
        self.assertNotIn("a", {line["who"] for line in context["lines"]})
        self.assertNotIn(REPLY, json.dumps(self.view(), ensure_ascii=False))
        self.send("c", "quemMark", option="a", roundId=self.game.token)
        self.game._show_more(self.room, self.game.token)
        self.assertEqual(len(self.view()["round"]["context"]["lines"]), 4)
        self.game._show_more(self.room, self.game.token)
        context = self.view()["round"]["context"]
        self.assertEqual((context["level"], len(context["lines"])), (3, 7))
        self.assertIsNone(self.game._stage)  # nothing more to show
        self.assertEqual([line["who"] for line in context["lines"]], ["b", None, "c", "b", "c", "z", None])
        self.game._show_more(self.room, "old round")
        self.assertEqual(self.view()["round"]["context"]["level"], 3)
        for uid in "abd":
            self.send(uid, "quemMark", option="b", roundId=self.game.token)
        self.assertEqual(self.room.phase, "reveal")
        self.game._advance(self.room)
        reveal = self.view()["round"]
        self.assertEqual(reveal["context"]["lines"][1]["who"], "a")
        self.assertEqual(reveal["context"]["lines"][0]["at"], 1600000000)
        self.assertEqual(reveal["at"], _sent("100"))
        self.assertEqual(reveal["topic"], "#geral")
        self.game._advance(self.room)
        reveal = self.view()["round"]
        self.assertEqual(reveal["step"], "story")
        self.assertEqual(len(reveal["context"]["lines"]), 8)
        self.assertEqual(reveal["story"], [])  # the reply already shows in the conversation
        self.game._next(self.room)
        result = self.view()["round"]["result"]
        self.assertEqual((result["c"]["points"], result["d"]["points"]), (100, 0))

    async def test_context_media_is_served_by_round_tokens_only(self):
        secret = "https://media.discordapp.net/attachments/1/2/a.png?ex=1&hm=assinatura"
        self.room.context = AsyncMock(return_value=[dict(who="b", text="\ue0000\ue001", offset=-1, media=[
            dict(kind="image", url=secret, width=10, height=10, spoiler=False)],
            emoji=[dict(name="chad", url="https://cdn.discordapp.com/emojis/12.webp?size=96"), None])])
        await self.search()
        self.send("a", "start")
        await asyncio.gather(*self.game._context.values())
        self.game._show_more(self.room, self.game.token)
        item = self.view()["round"]["context"]["lines"][0]["media"][0]
        self.assertNotIn("assinatura", json.dumps(self.view()))
        self.assertTrue(item["src"].startswith("/api/media/"))
        token = item["src"].removeprefix("/api/media/")
        self.assertEqual(self.room.media_for(token), secret)
        emoji = self.view()["round"]["context"]["lines"][0]["emoji"]
        self.assertEqual((emoji[0]["name"], emoji[1]), ("chad", None))
        self.assertEqual(self.room.media_for(emoji[0]["src"].removeprefix("/api/media/")),
                         "https://cdn.discordapp.com/emojis/12.webp?size=96")
        self.assertIsNone(self.room.media_for("outro"))
        self.send("a", "stop")
        self.assertIsNone(self.room.media_for(token))

    async def test_context_arriving_mid_guess_starts_showing(self):
        gate = asyncio.Event()

        async def slow(card):
            await gate.wait()
            return [dict(who="b", text="fala", offset=-1)]
        self.room.context = slow
        await self.search()
        self.send("a", "start")
        self.assertNotIn("context", self.view()["round"])
        self.assertIsNone(self.game._stage)
        gate.set()
        await asyncio.gather(*self.game._context.values())
        self.assertIsNotNone(self.game._stage)
        self.game._show_more(self.room, self.game.token)
        self.assertEqual(self.view()["round"]["context"]["level"], 1)

    async def test_an_absent_author_is_named_and_mixed_with_absent_decoys(self):
        root = msg(uid="z", laughs=2)
        others = [msg(str(200 + i), uid, f"Eu juro que nunca mais vou comer pastel de vento {uid}", laughs=2)
                  for i, uid in enumerate("xw")]
        self.fetch.return_value = cards(root, msg("101", "y", REPLY, root), *others)
        await self.search()
        self.send("a", "start")
        state = self.view("d")
        options = state["round"]["options"]
        first = self.game.card.author
        self.assertIn(first, options)
        self.assertEqual(set(options), set("zyxw"))  # all away, like the author
        self.assertEqual({state["people"][uid]["name"] for uid in options}, set("ZYXW"))
        self.assertEqual(state["round"]["role"], "investigator")
        self.assertEqual(self.view("a")["round"]["role"], "investigator")

    async def test_reveal_no_spoilers_no_text_on_disk_and_no_repeat(self):
        await self.search()
        for uid in PLAYERS:
            self.assertNotIn(QUOTE, json.dumps(self.view(uid), ensure_ascii=False))
        self.assertEqual(self.view()["deck"]["playable"], 1)
        self.send("a", "start")
        current = self.view()["round"]
        self.assertEqual(current["quote"], QUOTE)
        self.assertNotIn("author", current)
        self.assertNotIn("story", current)
        self.assertEqual(set(current["options"]), set("abcd"))
        for uid in PLAYERS:  # the author and the replier included
            self.assertEqual(self.view(uid)["round"]["role"], "investigator")
        self.send("d", "quemHint", roundId=self.game.token)
        self.assertIn("#geral", self.view()["round"]["hint"])
        for _ in range(2):
            self.game._advance(self.room)
        self.assertEqual(self.view()["round"]["author"], "a")
        self.assertNotIn("story", self.view()["round"])
        self.game._advance(self.room)
        self.assertEqual(self.view()["round"]["story"][0]["text"], REPLY)
        deck = self.game.deck
        saved = Path(deck.path).read_text()
        self.assertNotIn(QUOTE, saved)
        self.assertNotIn(REPLY, saved)
        self.assertEqual(len(Deck(deck.path).recent), 2)
        self.send("a", "stop")
        await self.search()
        self.assertEqual(self.view()["deck"]["playable"], 0)

    async def test_veto_survives_new_fetch(self):
        await self.search()
        self.send("a", "start")
        self.send("d", "quemVeto", roundId=self.game.token)
        self.send("a", "rematch")
        await self.search()
        self.assertFalse(self.view()["deck"]["playable"])

    def test_reconsider_a_pair_when_the_remaining_cards_would_disable_scoring(self):
        pool = [
            DiscordCard(id=str(i), by=pair[0], author=pair[0], quote=f"fala {i}",
                        story=[dict(who=pair[1], text=REPLY)] if len(pair) == 2 else [],
                        approved=list(pair), twist=len(pair) == 2, fingerprints=(str(i),),
                        quality=10 if len(pair) == 2 else 2, seen=list(pair))  # as if they knew it
            for i, pair in enumerate(("cd", "bc", "ab", "b", "e", "cd"))
        ]
        chosen, fair = self.game.deck.plan("abcde", 5, extra=pool)
        self.assertTrue(fair)
        self.assertEqual(len({c.id for c in chosen}), 5)
        self.assertTrue(chosen[-1].story)
        for uid in "abcde":
            self.assertGreaterEqual(sum(uid not in c.knows() for c in chosen), 3)

    async def test_keep_the_reveal_without_losing_the_scoreboard(self):
        self.fetch.return_value = [
            DiscordCard(id=str(i), by=author, author=author, quote=f"fala {i}",
                        story=[dict(who="a", text=REPLY)] if i < 3 else [],
                        approved=["a"], fingerprints=(str(i),), quality=10 if i < 3 else 1,
                        seen=[author, "a"] if i < 3 else [author])  # as if they knew it
            for i, author in enumerate("bcdbcd")
        ]
        self.send("a", "quemSettings", rounds=4, pace="normal")
        await self.search()
        self.assertTrue(self.view()["deck"]["fair"])
        self.send("a", "start")
        self.assertTrue(self.game.scored)
        selected = [self.game.card] + [self.game.automatic[key] for key in self.game.queue]
        self.assertTrue(any(c.story for c in selected))
        for uid in PLAYERS:
            self.assertGreaterEqual(sum(uid not in c.knows() for c in selected), 2)

    async def test_retry_during_cooldown_preserves_the_current_deck(self):
        await self.search()
        self.fetch.side_effect = ValueError("Aguarde 15 s")
        await self.search()
        view = self.view()["deck"]
        self.assertEqual(view["playable"], 1)
        self.assertIn("Aguarde", view["discord"]["note"])

    async def test_websocket_uses_authenticated_guild_and_room_only(self):
        from aiohttp.test_utils import TestClient, TestServer
        from magna.activity.access import Identity
        from magna.activity.server import create_app

        access = Mock(mode="discord", client_id="1")
        access.authenticate = AsyncMock(side_effect=[
            Identity(uid, uid, None, guild, room)
            for guild, room, uid in [("12", "x", "a"), ("12", "x", "b"), ("12", "x", "c"),
                                     ("12", "x", "d"), ("12", "y", "a"), ("34", "x", "a")]
        ])
        source = Mock(fetch=self.fetch, context=AsyncMock(return_value=[]))
        app = create_app(Mock(), access, dist=None, quotes={"12": source})

        async def wait(ws, predicate):
            async with asyncio.timeout(3):
                while True:
                    frame = await ws.receive_json()
                    self.assertEqual(frame["type"], "state")
                    if predicate(frame):
                        return frame

        async with TestClient(TestServer(app)) as client:
            sockets = []
            for _ in range(6):
                ws = await client.ws_connect("/api/ws")
                await ws.send_json(dict(scope="12", room="x"))
                await wait(ws, lambda s: s["phase"] == "menu")
                sockets.append(ws)
            for index in (0, 4, 5):
                await sockets[index].send_json(dict(type="selectGame", game="quemdisse"))
                state = await wait(sockets[index], lambda s: s["phase"] == "lobby")
                self.assertEqual("discord" in state["quem"]["deck"], index != 5)
            host = sockets[0]
            await host.send_json(dict(type="quemSearch", until="", channels=["99"]))
            state = await wait(host, lambda s: s["quem"]["deck"]["playable"] == 1)
            self.assertNotIn(QUOTE, str(state))
            self.assertEqual(self.fetch.await_args.args[1:], (PLAYERS, ""))
            await sockets[4].send_json(dict(type="quemSettings", pace="normal", rounds=2))
            other = await wait(sockets[4], lambda s: s["quem"]["rounds"] == 2)
            self.assertEqual(other["quem"]["deck"]["playable"], 0)
            await host.send_json(dict(type="start"))
            state = await wait(host, lambda s: s["phase"] == "guess")
            self.assertEqual(state["quem"]["round"]["quote"], QUOTE)
            for ws in sockets:
                await ws.close()
