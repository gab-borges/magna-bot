import asyncio
import json
import os
import tempfile
from pathlib import Path
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, MagicMock, Mock, patch

from magna.activity.discord_quotes import DiscordCard, DiscordQuotes, READ, highlights
from magna.activity.game import Room
from magna.activity.quem_disse import Deck

AUTHORS = set("abc")
PLAYERS = set("abcd")
QUOTE = "Eu prometo que hoje vou dormir antes da meia noite"
REPLY = "Mas você mandou isso às quatro da manhã"
CHANNEL = dict(id="45", guild_id="12", type=0, name="geral", permission_overwrites=[])
ROLES = [dict(id="12", permissions=str(READ))]


def msg(mid="100", uid="a", text=QUOTE, parent=None, laughs=0, **kwargs):
    data = dict(id=mid, author={"id": uid}, channel_id="45", type=0, content=text)
    if parent:
        data.update(type=19, message_reference=dict(message_id=parent["id"], channel_id="45"),
                    referenced_message=parent)
    if laughs:
        data["reactions"] = [dict(emoji=dict(name="😂"), count=laughs)]
    return {**data, **kwargs}


def cards(*messages, players=PLAYERS):
    return list(highlights(messages, "45", "geral", AUTHORS, players))


def session(*bodies, status=200):
    client = Mock()
    responses = []
    for body in bodies:
        ctx = MagicMock()
        ctx.__aenter__.return_value = Mock(status=status, headers={}, json=AsyncMock(return_value=body))
        responses.append(ctx)
    client.get.side_effect = responses
    return client


class DiscordQuoteTests(IsolatedAsyncioTestCase):
    def test_disabled_by_default_and_scoped(self):
        configure = DiscordQuotes.configured
        self.assertEqual(configure("", {"12"}, "dummy"), {})
        for invalid in ("12", "13,45", "12,bad", "12,34,34", "12,1,2,3,4"):
            with self.assertRaises(ValueError):
                configure(invalid, {"12"}, "dummy")
        self.assertEqual(list(configure("12, 45", {"12", "67"}, "dummy")), ["12"])

    def test_no_weak_or_unsafe_material(self):
        for text in ("ok", "kkkkkkkkkkkkkkkkkk", "bom dia pra vocês", "acessem https://example.org",
                     "olha meu cpf 123.456.789-00", "me ajudem <@123>", "meu pix é esse aqui",
                     "||meu plano super secreto||", "%play toca aquela musica"):
            self.assertFalse(cards(msg(text=text, laughs=3 if text != "bom dia pra vocês" else 0)))
        for data in (dict(author=dict(id="a", bot=True)), dict(webhook_id="25"), dict(channel_id="99"),
                     dict(uid="d"), dict(attachments=[{}]), dict(type=6), dict(message_snapshots=[{}])):
            self.assertFalse(cards(msg(pinned=True, **data)))
        self.assertFalse(cards(msg(text="hoje vou ali na esquina", laughs=1)))
        self.assertTrue(cards(msg()))
        self.assertFalse(cards(msg(text="eu nunca vi isso")))

    def test_a_real_reply_and_enough_investigators(self):
        root = msg(laughs=2)
        self.assertFalse(cards(root, msg("101", "b", REPLY))[0].story)
        reply = msg("101", "b", REPLY, root)
        card = cards(root, reply)[0]
        self.assertEqual(card.story, [dict(who="b", text=REPLY)])
        self.assertTrue(card.twist)
        self.assertTrue(card.ready())
        self.assertEqual(card.knows(), set("ab"))
        self.assertFalse(cards(root, reply, players=AUTHORS)[0].story)
        self.assertFalse(cards(root, msg("101", "d", REPLY, root))[0].story)
        self.assertFalse(cards(msg("101", "b", REPLY, msg(channel_id="99"))))
        self.assertFalse(cards(msg("101", "b", REPLY, msg(uid="d"))))

    def test_a_personal_punchline_completes_the_setup(self):
        root = msg(text="Alguém aqui ainda acredita no amor?")
        reply = msg("101", "b", "Eu prefiro acreditar na volta do meu dinheiro", root)
        pair = cards(root, reply)
        self.assertEqual(pair[0].story, [dict(who="b", text=reply["content"])])
        self.assertGreater(pair[0].quality, pair[1].quality)

    def test_an_actual_counterpoint_can_complete_a_question_without_emoji(self):
        root = msg(text="Alguém aqui ainda acredita no amor?")
        answer = msg("101", "b", "Mas isso conta para abater no imposto de renda?", root)
        self.assertEqual(cards(root, answer)[0].story[0]["text"], answer["content"])
        self.assertFalse(cards(root, msg("102", "b", "mas isso é normal", root)))

    def test_two_friends_laughing_but_not_one_friend_twice(self):
        root = msg(text="A torradeira acabou de pedir demissão")
        laugh = msg("102", "b", "kkkkkk", root)
        self.assertFalse(cards(root, laugh, msg("103", "b", "🤣", root)))
        self.assertEqual(cards(root, laugh, msg("103", "c", "🤣", root))[0].quote, root["content"])

    async def test_public_channel_only_before_any_messages(self):
        for bad in (dict(type=11), dict(id="999"), dict(guild_id="67"), dict(nsfw=True),
                    dict(permission_overwrites=None),
                    dict(permission_overwrites=[dict(id="123", type=1, deny="1024")]),
                    dict(permission_overwrites=[dict(id="12", type=0, deny=str(READ), allow="0")])):
            client = session(ROLES, {**CHANNEL, **bad})
            with self.assertRaisesRegex(ValueError, "todo o servidor"):
                await DiscordQuotes("12", ["45"], "dummy").fetch(client, AUTHORS, PLAYERS, "")
            self.assertEqual(client.get.call_count, 2)

    async def test_fixed_origin_capped_requests_dedupe_and_rate_limit(self):
        root = msg(pinned=True)
        reply = msg("101", "b", REPLY, root)
        del reply["referenced_message"]
        result = dict(messages=[[reply], [msg("102", "d")], [msg("103", channel_id="77")]])
        client = session(ROLES, CHANNEL, *[result] * 7, root)
        source = DiscordQuotes("12", ["45"], "dummy")
        batch = await source.fetch(client, AUTHORS, PLAYERS, "")
        self.assertEqual(len(batch), 1)
        self.assertEqual(batch[0].story[0]["text"], REPLY)
        self.assertEqual(client.get.call_count, 10)
        for call in client.get.call_args_list:
            self.assertTrue(call.args[0].startswith("https://discord.com/api/v10/"))
            self.assertFalse(call.kwargs["allow_redirects"])
            self.assertEqual(call.kwargs["headers"]["Authorization"], "Bot dummy")
        self.assertTrue(client.get.call_args.args[0].endswith("/channels/45/messages/100"))
        for call in client.get.call_args_list[2:9]:
            params = call.kwargs["params"]
            self.assertEqual(params["limit"], 25)
            self.assertEqual(params["author_id"], sorted(AUTHORS))
            self.assertEqual(params["channel_id"], ["45"])
            self.assertTrue(call.args[0].endswith("/guilds/12/messages/search"))
        with self.assertRaisesRegex(ValueError, "Aguarde"):
            await source.fetch(client, AUTHORS, PLAYERS, "")

    async def test_finds_a_direct_followup_to_a_selected_line(self):
        empty = dict(messages=[])
        root = msg()
        line = "O sol já tá batendo na janela"
        replies = dict(messages=[[msg("101", "b", line, root)], [msg("102", "d", REPLY, root)]])
        client = session(ROLES, CHANNEL, empty, empty, dict(messages=[[root]]), *[empty] * 4, replies)
        source = DiscordQuotes("12", ["45"], "dummy")
        batch = await source.fetch(client, AUTHORS, PLAYERS, "")
        self.assertEqual(batch[0].story, [dict(who="b", text=line)])
        self.assertEqual(client.get.call_args.kwargs["params"]["replied_to_message_id"], ["100"])

    async def test_historical_sample_no_new_pins(self):
        client = session(ROLES, CHANNEL, *[dict(messages=[[msg()]])] * 7)
        source = DiscordQuotes("12", ["45"], "dummy")
        with self.assertRaisesRegex(ValueError, "data"):
            await source.fetch(client, AUTHORS, PLAYERS, "2020-02-31")
        self.assertEqual(len(await source.fetch(client, AUTHORS, PLAYERS, "2020-02-29")), 1)
        self.assertIn("max_id", client.get.call_args.kwargs["params"])
        self.assertEqual(client.get.call_args.kwargs["params"]["replied_to_message_id"], ["100"])
        self.assertEqual(client.get.call_count, 9)

    async def test_errors_reveal_no_credentials_or_content(self):
        for client, reason in [(session({}, status=429), "pausa"), (session({}, status=403), "acesso"),
                               (session(ROLES, CHANNEL, *[dict(messages=[[msg(text="")]])] * 5), "Message Content")]:
            with self.assertRaisesRegex(ValueError, reason) as error:
                await DiscordQuotes("12", ["45"], "secret").fetch(client, AUTHORS, PLAYERS, "")
            self.assertNotIn("secret", str(error.exception))


class DiscordRoomTests(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(os.environ, {"DATA_DIR": tmp.name})
        env.start()
        self.addCleanup(env.stop)
        self.fetch = AsyncMock(return_value=cards(msg(laughs=2), msg("101", "b", REPLY, msg(laughs=2))))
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

    def consent(self):
        for uid in AUTHORS:
            self.send(uid, "quemConsent", enabled=True)

    async def search(self):
        self.send("a", "quemSearch")
        await self.game.search

    async def test_consent_is_personal_and_only_host_can_fetch(self):
        self.send("a", "quemConsent", enabled=True, uidOverride="b")
        self.assertFalse(self.view("b")["deck"]["discord"]["allowed"])
        with self.assertRaises(ValueError):
            self.send("a", "quemSearch")
        self.consent()
        with self.assertRaises(ValueError):
            self.send("b", "quemSearch")
        self.send("a", "quemSearch", channel="99")
        self.assertTrue(self.view()["deck"]["discord"]["busy"])
        with self.assertRaises(ValueError):
            self.send("a", "start")
        await self.game.search
        self.fetch.assert_awaited_once_with(AUTHORS, PLAYERS, "")
        self.send("a", "quemConsent", enabled=False)
        self.assertEqual(self.view()["deck"]["playable"], 0)

    async def test_discord_round_respects_untimed_host_controls(self):
        self.consent()
        self.send("a", "quemSettings", pace="free", rounds=1)
        await self.search()
        self.send("a", "start")
        for phase in ("silent", "debate"):
            self.assertEqual(self.room.phase, phase)
            self.assertIsNone(self.game._timer)
            self.assertNotIn("author", self.view()["round"])
            with self.assertRaises(ValueError):
                self.send("d", "quemAdvance", roundId=self.game.token)
            self.send("a", "quemAdvance", roundId=self.game.token)
        self.assertEqual(self.room.phase, "reveal")
        self.assertEqual(self.view()["round"]["step"], "votes")
        self.assertNotIn("story", self.view()["round"])

    async def test_departure_cancels_pending_search(self):
        self.consent()
        self.send("a", "quemSearch")
        task = self.game.search
        self.room.leave("c")
        await asyncio.gather(task, return_exceptions=True)
        self.assertTrue(task.cancelled())
        self.assertEqual(self.view()["deck"]["discord"]["count"], 2)
        self.assertEqual(self.view()["deck"]["playable"], 0)

    async def test_reveal_no_spoilers_no_text_on_disk_and_no_repeat(self):
        self.consent()
        await self.search()
        for uid in PLAYERS:
            self.assertNotIn(QUOTE, json.dumps(self.view(uid), ensure_ascii=False))
        self.assertEqual(self.view()["deck"]["playable"], 1)
        self.send("a", "start")
        current = self.view()["round"]
        self.assertEqual(current["quote"], QUOTE)
        self.assertNotIn("author", current)
        self.assertNotIn("story", current)
        self.assertEqual(set(current["options"]), AUTHORS)
        self.assertEqual(self.view("b")["round"]["role"], "accomplice")
        self.game._advance(self.room)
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
        self.consent()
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
                        quality=10 if len(pair) == 2 else 2)
            for i, pair in enumerate(("cd", "bc", "ab", "b", "e", "cd"))
        ]
        chosen, fair = self.game.deck.plan("abcde", 5, extra=pool)
        self.assertTrue(fair)
        self.assertEqual(len({c.id for c in chosen}), 5)
        self.assertTrue(chosen[-1].story)
        for uid in "abcde":
            self.assertGreaterEqual(sum(uid not in c.knows() for c in chosen), 3)

    async def test_keep_the_reveal_without_losing_the_scoreboard(self):
        for uid in PLAYERS:
            self.send(uid, "quemConsent", enabled=True)
        self.fetch.return_value = [
            DiscordCard(id=str(i), by=author, author=author, quote=f"fala {i}",
                        story=[dict(who="a", text=REPLY)] if i < 3 else [],
                        approved=["a"], fingerprints=(str(i),), quality=10 if i < 3 else 1)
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
        self.consent()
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
        source = Mock(fetch=self.fetch)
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
            for ws in sockets[:3]:
                await ws.send_json(dict(type="quemConsent", enabled=True))
            await wait(host, lambda s: s["quem"]["deck"]["discord"]["count"] == 3)
            await host.send_json(dict(type="quemSearch", until="", channels=["99"]))
            state = await wait(host, lambda s: s["quem"]["deck"]["playable"] == 1)
            self.assertNotIn(QUOTE, str(state))
            self.assertEqual(self.fetch.await_args.args[1:], (AUTHORS, PLAYERS, ""))
            await sockets[4].send_json(dict(type="quemSettings", pace="normal", rounds=2))
            other = await wait(sockets[4], lambda s: s["quem"]["rounds"] == 2)
            self.assertEqual(other["quem"]["deck"]["playable"], 0)
            await host.send_json(dict(type="start"))
            state = await wait(host, lambda s: s["phase"] == "silent")
            self.assertEqual(state["quem"]["round"]["quote"], QUOTE)
            for ws in sockets:
                await ws.close()
