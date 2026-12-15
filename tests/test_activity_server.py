import asyncio
import io
import json
import os
import tempfile
import time
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, Mock, patch

import aiohttp
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from nacl.signing import SigningKey
from PIL import Image

from cogs.timeguessr_web import TimeGuessrWeb, setup
from magna.activity.access import Access
from magna.activity.server import ACTIVITY_FILE, Service, create_app, download_photo, shrink
from magna.activity.tiles import StreetTiles, Tile
from tests.test_activity_access import member
from tests.test_activity_game import PIN, photo

ORIGIN = "https://jogo.example.org"


class BrowserTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        key = SigningKey.generate()
        self.access = Access("browser", {"56"}, verify_key_hex=bytes(key.verify_key).hex())
        env = {"GAME_URL": ORIGIN, "GAME_GUILDS": "56", "GAME_SIGNING_KEY": bytes(key).hex()}
        with patch.dict(os.environ, env):
            self.cog = TimeGuessrWeb()
        self.source = Mock(fetch_rounds=AsyncMock(return_value=[photo(1)]))
        self.client = TestClient(TestServer(create_app(self.source, self.access, ORIGIN, dist=None)))
        await self.client.start_server()
        self.addAsyncCleanup(self.client.close)

    async def invite(self, uid=34, room=12):
        user = member()
        user.id = uid
        user.voice.channel.id = room
        response = AsyncMock()
        interaction = SimpleNamespace(user=user, response=response)
        await self.cog.timeguessr_web.callback(self.cog, interaction)
        args = response.send_message.await_args
        self.assertTrue(args.kwargs['ephemeral'])
        url = args.kwargs['view'].children[0].url
        self.assertTrue(url.startswith(ORIGIN + "/#"))
        return url.split("#")[1]

    async def connect(self, **payload):
        ws = await self.client.ws_connect("/api/ws", origin=ORIGIN)
        await ws.send_json(payload)
        return ws

    async def state(self, ws, phase):
        async with asyncio.timeout(2):
            while True:
                state = await ws.receive_json()
                self.assertEqual(state["type"], "state")
                if state["phase"] == phase:
                    return state

    async def test_private_button_room_isolation_and_resume(self):
        ticket = await self.invite()
        host = await self.connect(ticket=ticket)
        session = await host.receive_json(timeout=2)
        self.assertEqual(session["type"], "session")
        self.assertEqual((await self.state(host, "menu"))["host"], "34")
        replay = await self.connect(ticket=ticket)
        self.assertEqual((await replay.receive_json(timeout=2))["type"], "denied")
        await replay.close()
        other = await self.connect(ticket=await self.invite(35, 13))
        await other.receive_json(timeout=2)
        self.assertEqual((await self.state(other, "menu"))["host"], "35")
        await host.send_json(dict(type="selectGame", game="timeguessr"))
        await self.state(host, "lobby")
        guest = await self.connect(ticket=await self.invite(36))
        await guest.receive_json(timeout=2)
        lobby = await self.state(guest, "lobby")
        self.assertEqual([p["id"] for p in lobby["players"]], ["34", "36"])
        await guest.send_json({"type": "start"})
        self.assertEqual((await guest.receive_json(timeout=2))["type"], "error")
        await host.send_json({"type": "start"})
        game = await self.state(host, "playing")
        self.assertNotIn("answer", game)
        self.assertNotIn("private-1", str(game))
        with patch("magna.activity.server.download_photo", return_value=(b"photo", "image/jpeg")) as fetch:
            for _ in range(2):
                response = await self.client.get(game["photo"])
                self.assertEqual(await response.read(), b"photo")
            fetch.assert_awaited_once()
        await self.state(guest, "playing")
        self.assertEqual(game["waiting"], {"ready": 0, "total": 2})
        for ws in (host, guest):
            await ws.send_json({"type": "ready", "roundId": game["roundId"]})
        while "waiting" in await self.state(host, "playing"):
            pass
        guess = {"type": "guess", "guess": PIN, "roundId": game["roundId"]}
        await host.send_json(guess)
        self.assertNotIn("mine", await self.state(guest, "playing"))
        tab = await self.connect(resume=session["token"])
        self.assertEqual((await self.state(tab, "playing"))["mine"], PIN)
        await host.close()
        await guest.send_json(guess)
        result = await self.state(tab, "reveal")
        self.assertEqual(result["host"], "34")
        self.assertEqual(result["players"][0]["score"], 5000)
        await tab.send_json({"type": "next"})
        await guest.send_json({"type": "next"})
        await self.state(tab, "final")
        self.assertEqual((await self.client.get(game["photo"])).status, 404)

    async def test_infiltrado_three_separate_views_and_return_to_timeguessr(self):
        clients = {}
        for uid in (34, 35, 36):
            ws = await self.connect(ticket=await self.invite(uid))
            self.assertEqual((await ws.receive_json(timeout=2))["type"], "session")
            await self.state(ws, "menu")
            clients[str(uid)] = ws
        host = clients["34"]
        await host.send_json(dict(type="selectGame", game="infiltrado"))
        await host.send_json(dict(type="spySettings", rounds=1, mode="similar"))
        await host.send_json(dict(type="start"))
        states = {uid: await self.state(ws, "clues") for uid, ws in clients.items()}
        token = states["34"]["roundId"]
        words = [state["spy"]["word"] for state in states.values()]
        self.assertEqual(len(set(words)), 2)
        for state in states.values():
            self.assertNotIn("result", state["spy"])
            self.assertIsNone(state["photo"])
            self.assertIsNone(state["next"])
            self.assertEqual(state["roundId"], token)
        for uid in states["34"]["spy"]["order"]:
            await clients[uid].send_json(dict(type="clue", speaker=uid, roundId=token))
            # Different sockets can arrive in any order. Await each turn before sending the next.
            if uid != states["34"]["spy"]["order"][-1]:
                await self.state(host, "clues")
        for ws in clients.values():
            await self.state(ws, "vote")
        for uid, target in zip(clients, ("35", "36", "34")):
            await clients[uid].send_json(dict(type="vote", target=target, roundId=token))
        for ws in clients.values():
            spy = (await self.state(ws, "reveal"))["spy"]
            self.assertTrue(spy["result"]["tie"])
            self.assertNotIn("myVote", spy)
            self.assertNotIn("ballots", spy["result"])
        await host.send_json(dict(type="next", roundId=token))
        await self.state(host, "final")
        await host.send_json(dict(type="rematch"))
        await self.state(host, "lobby")
        await host.send_json(dict(type="openMenu"))
        for ws in clients.values():
            self.assertNotIn("spy", await self.state(ws, "menu"))
        await host.send_json(dict(type="selectGame", game="timeguessr"))
        lobby = await self.state(host, "lobby")
        self.assertNotIn("spy", lobby)
        self.assertEqual(len(lobby["players"]), 3)
        self.source.fetch_rounds.assert_not_called()

    async def test_tribunal_four_players_full_round_and_return_to_menu(self):
        async def wait_stage(ws, expected):
            async with asyncio.timeout(2):
                while True:
                    msg = await ws.receive_json()
                    self.assertEqual(msg["type"], "state")
                    if msg["phase"] == "trial" and msg["tribunal"]["stage"] == expected:
                        return msg

        clients = {}
        for uid in (34, 35, 36, 37):
            ws = await self.connect(ticket=await self.invite(uid))
            self.assertEqual((await ws.receive_json(timeout=2))["type"], "session")
            await self.state(ws, "menu")
            clients[str(uid)] = ws
        host = clients["34"]
        await host.send_json(dict(type="selectGame", game="tribunal"))
        await self.state(host, "lobby")
        await host.send_json(dict(type="tribunalSettings", rounds=1, twists=True, timed=True))
        await host.send_json(dict(type="start"))

        states = {uid: await wait_stage(ws, "prep") for uid, ws in clients.items()}
        token = states["34"]["roundId"]
        roles = states["34"]["tribunal"]["roles"]
        self.assertEqual(len(roles["jury"]), 1)
        seen_roles = {state["tribunal"]["secret"]["role"] for state in states.values()}
        self.assertEqual(seen_roles, {"prosecutor", "defendant", "defense", "jury"})
        for state in states.values():
            self.assertIsNone(state["photo"])
            self.assertIsNone(state["next"])
            self.assertEqual(state["remaining"], 0)
            self.assertEqual(state["tribunal"]["stageSeconds"], 0)
            self.assertTrue(state["tribunal"]["case"]["defendantRole"])
            self.assertTrue(state["tribunal"]["case"]["charge"])
            self.assertNotIn("twist", state["tribunal"])
            self.assertNotIn("revealedCards", state["tribunal"])

        await clients[roles["prosecutor"]].send_json(dict(type="tribunalReady", roundId=token))
        ready_state = await wait_stage(host, "prep")
        self.assertEqual(ready_state["tribunal"]["ready"], [roles["prosecutor"]])

        # Walk through all stages using host/speaker permissions
        await host.send_json(dict(type="tribunalAdvance", roundId=token, stage="prep"))
        pros_state = await wait_stage(host, "prosecution")
        self.assertGreater(pros_state["remaining"], 0)
        self.assertEqual(pros_state["tribunal"]["stageSeconds"], 90)
        await clients[roles["prosecutor"]].send_json(dict(type="tribunalAdvance", roundId=token, stage="prosecution"))
        await wait_stage(host, "defendant")
        await clients[roles["defendant"]].send_json(dict(type="tribunalAdvance", roundId=token, stage="defendant"))
        await wait_stage(host, "defense")
        await clients[roles["defense"]].send_json(dict(type="tribunalAdvance", roundId=token, stage="defense"))
        await wait_stage(host, "interrogation")
        await host.send_json(dict(type="tribunalAdvance", roundId=token, stage="interrogation"))
        twist_state = await wait_stage(host, "twist_prosecution")
        self.assertTrue(twist_state["tribunal"]["twist"])
        await clients[roles["prosecutor"]].send_json(
            dict(type="tribunalAdvance", roundId=token, stage="twist_prosecution")
        )
        await wait_stage(host, "twist_defense")
        await clients[roles["defense"]].send_json(dict(type="tribunalAdvance", roundId=token, stage="twist_defense"))

        vote_states = {uid: await self.state(ws, "verdict_vote") for uid, ws in clients.items()}
        juror = roles["jury"][0]
        self.assertIsNone(vote_states[juror]["tribunal"]["myVote"])
        self.assertNotIn("myVote", vote_states[roles["prosecutor"]]["tribunal"])
        self.assertIn("revealedCards", vote_states[juror]["tribunal"])

        await clients[juror].send_json(dict(type="tribunalVote", roundId=token, verdict="guilty"))
        for ws in clients.values():
            reveal = (await self.state(ws, "reveal"))["tribunal"]
            self.assertTrue(reveal["verdict"]["convicted"])
            self.assertEqual(reveal["verdict"]["winners"], [roles["prosecutor"]])
            self.assertTrue(reveal["verdict"]["sentence"])
            self.assertNotIn("myVote", reveal)

        await host.send_json(dict(type="next", roundId=token))
        final = await self.state(host, "final")
        self.assertEqual(len(final["tribunal"]["history"]), 1)

        # Host returns directly to menu from final
        await host.send_json(dict(type="openMenu"))
        for ws in clients.values():
            menu = await self.state(ws, "menu")
            self.assertNotIn("tribunal", menu)
            self.assertTrue(all(p["score"] == 0 for p in menu["players"]))
        self.source.fetch_rounds.assert_not_called()

    async def test_photos_download_ahead_in_round_order(self):
        self.source.fetch_rounds.return_value = [photo(n) for n in range(1, 5)]
        requested = []

        async def fetch(session, url):
            requested.append(url)
            return url.encode(), "image/jpeg"

        with patch("magna.activity.server.download_photo", side_effect=fetch):
            host = await self.connect(ticket=await self.invite())
            await host.receive_json(timeout=2)
            await self.state(host, "menu")
            await host.send_json(dict(type="selectGame", game="timeguessr"))
            await self.state(host, "lobby")
            await host.send_json({"type": "start"})
            game = await self.state(host, "playing")
            response = await self.client.get(game["next"])
            self.assertEqual(await response.read(), photo(2)["URL"].encode())
            self.assertIn("immutable", response.headers["Cache-Control"])
            response = await self.client.get(game["photo"])
            self.assertEqual(await response.read(), photo(1)["URL"].encode())
            self.assertEqual(len(game["upcoming"]), 3)
            response = await self.client.get(game["upcoming"][2])
            self.assertEqual(await response.read(), photo(4)["URL"].encode())
            self.assertEqual(requested[:2], [photo(1)["URL"], photo(2)["URL"]])
            self.assertEqual(requested, [photo(n)["URL"] for n in range(1, 5)])
            self.assertEqual((await self.client.get("/api/photo/" + "x" * 32)).status, 404)
            await host.close()

    async def test_tiles_require_an_active_room_and_valid_coordinates(self):
        host = await self.connect(ticket=await self.invite())
        await host.receive_json(timeout=2)
        await self.state(host, "menu")
        await host.send_json(dict(type="selectGame", game="timeguessr"))
        lobby = await self.state(host, "lobby")
        prefix = f"/api/map/{lobby['mapKey']}"
        url = prefix + "/16/33186/22546.png"
        tile = Tile(b"detail", time.monotonic() + 600, None)
        with patch.object(StreetTiles, "get", return_value=tile) as get:
            self.assertEqual((await self.client.get(url)).status, 404)
            await host.send_json({"type": "start"})
            await self.state(host, "playing")
            for path in ("/7/0/0", "/20/1/1", "/8/256/0", "/8/0/256", "/8/0/-1", "/8/0/a"):
                self.assertEqual((await self.client.get(prefix + path + ".png")).status, 404)
            self.assertEqual((await self.client.get("/api/map/unknown/8/0/0.png")).status, 404)
            get.assert_not_called()
            response = await self.client.get(url, headers={"Referer": ORIGIN + "/?private"})
            self.assertEqual(await response.read(), b"detail")
            self.assertEqual(response.content_type, "image/png")
            self.assertIn("private", response.headers["Cache-Control"])
            self.assertEqual(get.await_args.args[1:], ("16/33186/22546", ORIGIN + "/"))
            await host.send_json({"type": "stop"})
            await self.state(host, "lobby")
            self.assertEqual((await self.client.get(url)).status, 404)
        await host.close()

    async def test_ping_is_answered_and_shared_as_latency(self):
        host = await self.connect(ticket=await self.invite())
        await host.receive_json(timeout=2)
        await self.state(host, "menu")
        await host.send_json({"type": "ping", "t": "x", "rtt": "y"})  # ignored, no reply
        await host.send_json({"type": "ping", "t": 123.5, "rtt": 300})
        self.assertEqual(await host.receive_json(timeout=2), {"type": "pong", "t": 123.5})
        state = await self.state(host, "menu")
        self.assertEqual(state["players"][0]["latency"], 300)
        await host.close()

    async def test_codenames_round_shows_targets_only_to_each_captain(self):
        clients = {}
        for uid in (34, 35, 36, 37):
            ws = await self.connect(ticket=await self.invite(uid))
            self.assertEqual((await ws.receive_json(timeout=2))["type"], "session")
            await self.state(ws, "menu")
            clients[str(uid)] = ws
        host = clients["34"]
        await host.send_json(dict(type="selectGame", game="codenames"))
        await self.state(host, "lobby")
        await host.send_json(dict(type="codenamesSettings", rounds=1, pace="normal"))
        for uid, team in zip(clients, ("red", "red", "blue", "blue")):
            await clients[uid].send_json(dict(type="team", team=team))
        while len((await self.state(host, "lobby"))["codenames"]["teams"]) < 4:
            pass
        await host.send_json(dict(type="start"))
        states = {uid: await self.state(ws, "hint") for uid, ws in clients.items()}
        token = states["34"]["roundId"]
        sides = states["34"]["codenames"]["sides"]
        captains = {team: side["captain"] for team, side in sides.items()}
        speakers = {team: side["speaker"] for team, side in sides.items()}
        targets = {}
        for uid, state in states.items():
            view = state["codenames"]
            self.assertEqual(state["roundId"], token)
            self.assertGreater(state["remaining"], 40_000)
            self.assertIsNone(state["photo"])
            self.assertEqual(len(view["board"]), 16)
            self.assertEqual(view["board"], states["34"]["codenames"]["board"])
            if view["me"]["role"] == "captain":
                targets[view["me"]["team"]] = view["targets"]
            else:
                self.assertNotIn("targets", view)
        self.assertEqual(set(targets), {"red", "blue"})
        self.assertFalse(set(targets["red"]) & set(targets["blue"]))
        for team, clue in (("red", "Casamento"), ("blue", "Drácula")):
            await clients[captains[team]].send_json(dict(type="clue", clue=clue, roundId=token))
        for ws in clients.values():
            view = (await self.state(ws, "intercept"))["codenames"]
            self.assertEqual(view["sides"]["blue"]["clue"], "Drácula")
            if view["me"]["role"] != "captain":
                self.assertNotIn("targets", view)
        for team, rival in (("red", "blue"), ("blue", "red")):
            ws = clients[speakers[team]]
            await ws.send_json(dict(type="intercept", index=targets[rival][0], roundId=token))
            await ws.send_json(dict(type="lock", roundId=token))
        await self.state(host, "guess")
        for team in ("red", "blue"):
            ws = clients[speakers[team]]
            for index in targets[team][:2]:
                await ws.send_json(dict(type="pick", index=index, roundId=token))
            await ws.send_json(dict(type="confirm", roundId=token))
        for ws in clients.values():
            view = (await self.state(ws, "reveal"))["codenames"]
            self.assertEqual({team: view["result"][team]["points"] for team in ("red", "blue")},
                             dict(red=3, blue=3))
        await host.send_json(dict(type="next", roundId=token))
        tiebreak = await self.state(host, "hint")
        self.assertEqual(tiebreak["round"], 2)
        await host.send_json(dict(type="stop"))
        await self.state(host, "lobby")
        await host.send_json(dict(type="openMenu"))
        self.assertNotIn("codenames", await self.state(host, "menu"))

    async def test_quem_disse_keeps_cards_private_and_shares_the_guild_deck(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        env = patch.dict(os.environ, {"DATA_DIR": directory.name})
        env.start()
        self.addCleanup(env.stop)
        clients = {}
        for uid in (44, 45, 46):
            ws = await self.connect(ticket=await self.invite(uid))
            self.assertEqual((await ws.receive_json(timeout=2))["type"], "session")
            await self.state(ws, "menu")
            clients[str(uid)] = ws
        host = clients["44"]
        await host.send_json(dict(type="selectGame", game="quemdisse"))
        lobby = await self.state(host, "lobby")
        self.assertEqual(set(lobby["quem"]["people"]), set(clients))
        # The longest card, written in accents and emoji, still fits in one message.
        quote = "😂" * 280
        story = [dict(who="44", text="🤡" * 200) for _ in range(3)]
        card = dict(quote=quote, author="44", hint="ã" * 160, story=story, note="ê" * 240,
                    topic="ô" * 60, gap="ú" * 40, level="normal")
        # Sent as the browser does, in UTF-8 instead of escapes.
        message = json.dumps(dict(type="quemCard", card=card), ensure_ascii=False)
        self.assertGreater(len(message.encode()), 4096)
        await host.send_str(message)
        while not (state := await self.state(host, "lobby"))["quem"]["deck"]["mine"]:
            pass
        self.assertEqual(state["quem"]["deck"]["mine"][0]["quote"], quote)
        guest = await self.state(clients["45"], "lobby")
        while guest["quem"]["deck"]["ready"] < 1:
            guest = await self.state(clients["45"], "lobby")
        self.assertNotIn("😂", str(guest))
        # Another call in the same server sees the card in its counts at once.
        other = await self.connect(ticket=await self.invite(47, 13))
        await other.receive_json(timeout=2)
        await self.state(other, "menu")
        await other.send_json(dict(type="selectGame", game="quemdisse"))
        self.assertEqual((await self.state(other, "lobby"))["quem"]["deck"]["ready"], 1)
        await host.send_json(dict(type="start"))
        for uid, ws in clients.items():
            shown = (await self.state(ws, "silent"))["quem"]["round"]
            self.assertEqual(shown["quote"], quote)
            self.assertNotIn("author", shown)
            self.assertNotIn("story", shown)
            self.assertEqual(shown["role"], "accomplice" if uid == "44" else "investigator")
        await host.send_json(dict(type="stop"))
        await self.state(host, "lobby")

    def test_large_photos_are_reencoded_smaller(self):
        photo_bytes = io.BytesIO()
        Image.effect_noise((3000, 2000), 64).convert("RGB").save(photo_bytes, "JPEG", quality=95)
        data, kind = shrink(photo_bytes.getvalue(), "image/jpeg")
        self.assertEqual(kind, "image/webp")
        self.assertLess(len(data), len(photo_bytes.getvalue()))
        with Image.open(io.BytesIO(data)) as smaller:
            self.assertEqual(smaller.width, 2560)
        self.assertEqual(shrink(b"not a photo", "image/png"), (b"not a photo", "image/png"))

    async def test_cannot_bypass_invite_or_read_tokens(self):
        config = await (await self.client.get("/api/config")).json()
        self.assertEqual(set(config), {"mode", "clientId", "countries"})
        self.assertIn("Brasil", config["countries"])
        self.assertEqual((await self.client.post("/api/token", json={"code": "test"})).status, 403)
        with self.assertRaises(aiohttp.WSServerHandshakeError):
            await self.client.ws_connect("/api/ws", origin="https://unrelated.example")
        for payload in ({"name": "visitante"}, {"resume": "bad"}, {"ticket": None}):
            ws = await self.connect(**payload)
            self.assertEqual((await ws.receive_json(timeout=2))["type"], "denied")
            await ws.close()

    async def test_feature_is_opt_in(self):
        bot = AsyncMock()
        with patch.dict(os.environ, {"GAME_SIGNING_KEY": ""}):
            await setup(bot)
        bot.add_cog.assert_not_called()

    def test_activity_file_tracks_connected_players(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {"DATA_DIR": directory}):
            path = os.path.join(directory, ACTIVITY_FILE)
            service = Service(Mock(), self.access, ORIGIN)
            service.mark_activity()
            self.assertFalse(os.path.exists(path))
            service.sockets.add(object())
            service.mark_activity()
            self.assertTrue(os.path.exists(path))
            service.sockets.clear()
            service.mark_activity()
            self.assertFalse(os.path.exists(path))

    async def test_only_known_photo_cdn_is_requested(self):
        session = Mock()
        for url in ("http://images.timeguessr.com/x", "https://invalid.example/",
                    "https://images.timeguessr.com:99/x", "https://user@images.timeguessr.com/"):
            with self.assertRaises(web.HTTPBadGateway):
                await download_photo(session, url)
        session.get.assert_not_called()

    async def test_voice_names_are_served_from_data_dir(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {"DATA_DIR": directory, "VO_NAMES_DIR": ""}):
            empty = await (await self.client.get("/api/vo/names")).json()
            self.assertEqual(empty, {"names": []})
            self.assertEqual((await self.client.get("/api/vo/names/alpha.mp3")).status, 404)

            names_dir = os.path.join(directory, "vo", "names")
            os.makedirs(names_dir, exist_ok=True)
            with open(os.path.join(names_dir, "alpha.mp3"), "wb") as f:
                f.write(b"ID3test")
            with open(os.path.join(names_dir, "ignore.txt"), "w") as f:
                f.write("nope")

            listing = await (await self.client.get("/api/vo/names")).json()
            self.assertEqual(listing, {"names": ["alpha"]})
            clip = await self.client.get("/api/vo/names/alpha.mp3")
            self.assertEqual(clip.status, 200)
            self.assertEqual(await clip.read(), b"ID3test")
            self.assertEqual((await self.client.get("/api/vo/names/bad..slug.mp3")).status, 404)


class StreetTileTests(unittest.IsolatedAsyncioTestCase):
    async def test_cache_coalesces_requests_and_revalidates_old_images(self):
        async def chunks():
            yield b"tile"

        session = MagicMock()
        response = session.get.return_value.__aenter__.return_value
        response.status = 200
        response.content_type = "image/png"
        response.headers = {"ETag": '"123"'}
        response.content = Mock()
        response.content.iter_chunked.return_value = chunks()
        cache = StreetTiles()

        async def request():
            return await cache.get(session, "8/105/120", ORIGIN)

        first, other = await asyncio.gather(request(), request())
        self.assertEqual(first.data, b"tile")
        self.assertIs(first, other)
        self.assertIs(first, await request())
        session.get.assert_called_once()
        args, kwargs = session.get.call_args
        self.assertEqual(args, ("https://tile.openstreetmap.org/8/105/120.png",))
        self.assertIn("MagnaTimeGuessr", kwargs["headers"]["User-Agent"])
        self.assertEqual(kwargs["headers"]["Referer"], ORIGIN)
        self.assertFalse(kwargs["allow_redirects"])
        first.expires = 0
        response.status = 304
        self.assertIs(first, await request())
        self.assertEqual(session.get.call_args.kwargs["headers"]["If-None-Match"], '"123"')
        self.assertGreater(first.expires, time.monotonic())

    async def test_failed_tiles_can_be_retried(self):
        session = MagicMock()
        response = session.get.return_value.__aenter__.return_value
        cache = StreetTiles()
        for status, content_type in [(302, "image/png"), (200, "text/html")]:
            response.status = status
            response.content_type = content_type
            with self.assertRaises(web.HTTPBadGateway):
                await cache.get(session, "8/105/120", ORIGIN)
        self.assertEqual(session.get.call_count, 2)
        self.assertFalse(cache.cache)
