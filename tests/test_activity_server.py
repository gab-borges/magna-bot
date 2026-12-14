import asyncio
import os
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

import aiohttp
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from nacl.signing import SigningKey

from cogs.timeguessr_web import TimeGuessrWeb, setup
from magna.activity.access import Access
from magna.activity.server import ACTIVITY_FILE, Service, create_app, download_photo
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
        self.assertEqual((await self.state(host, "lobby"))["host"], "34")
        replay = await self.connect(ticket=ticket)
        self.assertEqual((await replay.receive_json(timeout=2))["type"], "denied")
        await replay.close()
        other = await self.connect(ticket=await self.invite(35, 13))
        await other.receive_json(timeout=2)
        self.assertEqual((await self.state(other, "lobby"))["host"], "35")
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
        await self.state(tab, "final")
        self.assertEqual((await self.client.get(game["photo"])).status, 404)

    async def test_photos_download_ahead_in_round_order(self):
        self.source.fetch_rounds.return_value = [photo(n) for n in range(1, 5)]
        requested = []

        async def fetch(session, url):
            requested.append(url)
            return url.encode(), "image/jpeg"

        with patch("magna.activity.server.download_photo", side_effect=fetch):
            host = await self.connect(ticket=await self.invite())
            await host.receive_json(timeout=2)
            await self.state(host, "lobby")
            await host.send_json({"type": "start"})
            game = await self.state(host, "playing")
            response = await self.client.get(game["next"])
            self.assertEqual(await response.read(), photo(2)["URL"].encode())
            self.assertIn("immutable", response.headers["Cache-Control"])
            response = await self.client.get(game["photo"])
            self.assertEqual(await response.read(), photo(1)["URL"].encode())
            self.assertEqual(requested[:2], [photo(1)["URL"], photo(2)["URL"]])
            self.assertNotIn(photo(4)["URL"], requested)  # only the next two are kept ahead
            self.assertEqual((await self.client.get("/api/photo/" + "x" * 32)).status, 404)
            await host.close()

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
