import asyncio
import json
import math
import unittest
from datetime import UTC, datetime
from functools import partial
from unittest.mock import AsyncMock, Mock, call, patch

from cogs.timeguessr import TimeGuessr, haversine, location_score
from magna.activity.game import READY_SECONDS, Room


def photo(number):
    return {
        "URL": f"https://example.com/private-{number}.jpg",
        "Year": "1987", "Country": "Brazil",
        "Description": "Uma foto em São Paulo",
        "Location": {"lat": -23.55, "lng": -46.63, "hidden": "metadata"},
    }


PIN = {"year": 1987, "point": {"lat": -23.55, "lng": -46.63}}


class RoomTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.cog = Mock(spec=TimeGuessr)
        self.cog.score_round.side_effect = partial(TimeGuessr.score_round, self.cog)
        self.cog.fetch_rounds = AsyncMock(return_value=[photo(1), photo(2)])
        self.changed = asyncio.Event()
        self.room = Room(self.cog, "wg", self.changed.set)
        self.addAsyncCleanup(self.room.close)
        self.room.join("a", "Ana", None)
        self.room.join("b", "Bia", "/avatar")
        self.room.handle("a", {"type": "selectGame", "game": "timeguessr"})

    def test_menu_is_shared_and_follows_the_current_host(self):
        room = self.room
        with self.assertRaises(ValueError):
            room.handle("b", {"type": "openMenu"})
        room.handle("a", {"type": "openMenu"})
        self.assertEqual(room.snapshot("b")["phase"], "menu")
        with self.assertRaises(ValueError):
            room.handle("a", {"type": "start"})
        with self.assertRaises(ValueError):
            room.handle("b", {"type": "selectGame", "game": "infiltrado"})
        room.leave("a")
        room.handle("b", {"type": "selectGame", "game": "infiltrado"})
        room.join("c", "Caio", None)
        self.assertIn("spy", room.snapshot("c"))
        room.leave("b")
        room.leave("c")
        room.join("d", "Dani", None)
        self.assertEqual(room.snapshot("d")["phase"], "menu")
        self.assertNotIn("spy", room.snapshot("d"))

    def test_leader_passes_the_lead_and_others_vote_in_the_menu(self):
        room = self.room
        room.join("c", "Caio", None)
        with self.assertRaises(ValueError):
            room.handle("b", {"type": "gameVote", "game": "tribunal"})  # still in the lobby
        room.handle("a", {"type": "openMenu"})
        room.handle("b", {"type": "gameVote", "game": "tribunal"})
        room.handle("c", {"type": "gameVote", "game": "codenames"})
        room.handle("c", {"type": "gameVote", "game": "codenames"})  # a second click takes it back
        self.assertEqual(room.snapshot("a")["votes"], {"b": "tribunal"})
        for bad in ({"type": "gameVote", "game": "xadrez"}, {"type": "passHost", "player": "b"}):
            with self.assertRaises(ValueError):
                room.handle("c" if bad["type"] == "passHost" else "b", bad)
        with self.assertRaises(ValueError):
            room.handle("a", {"type": "gameVote", "game": "tribunal"})  # the leader just picks
        for target in ("a", "zz"):
            with self.assertRaises(ValueError):
                room.handle("a", {"type": "passHost", "player": target})
        room.handle("a", {"type": "passHost", "player": "b"})
        self.assertEqual(room.snapshot("c")["host"], "b")
        self.assertEqual(room.snapshot("c")["votes"], {})  # the new leader's vote is gone
        room.handle("a", {"type": "gameVote", "game": "quemdisse"})
        room.handle("b", {"type": "selectGame", "game": "quemdisse"})
        self.assertNotIn("votes", room.snapshot("a"))
        room.handle("b", {"type": "openMenu"})
        self.assertEqual(room.snapshot("a")["votes"], {})

    def configure(self, **changes):
        settings = dict(self.room.settings, **changes)
        self.room.handle("a", {"type": "configure", "settings": settings})

    async def start(self, ready=True, **changes):
        self.configure(**changes)
        self.room.handle("a", {"type": "start"})
        self.assertEqual(self.room.phase, "loading")
        self.changed.clear()
        await asyncio.wait_for(self.changed.wait(), timeout=1)
        if ready and self.room.phase == "playing":
            self.ready("a", "b")

    def ready(self, *uids):
        for uid in uids:
            self.room.handle(uid, dict(type="ready", roundId=self.room.photo_token))

    def guess(self, uid, guess=PIN):
        self.room.handle(uid, dict(type="guess", guess=guess, roundId=self.room.photo_token))

    async def test_map_game_private_until_reveal_then_final_and_rematch(self):
        await self.start(seconds=45, rounds=2)
        room = self.room
        self.cog.fetch_rounds.assert_awaited_once_with("aleatorio", "wg", 2)
        self.cog.mark_seen.assert_called_once_with("wg", photo(1))
        self.assertEqual(room.photo_url, photo(1)["URL"])
        initial = room.snapshot("a")
        self.assertEqual(initial["phase"], "playing")
        self.assertEqual(initial["round"], 1)
        self.assertEqual(initial["photo"], "/api/photo/" + initial["roundId"])
        self.assertTrue(0 < initial["remaining"] <= 45_000)
        self.guess("a", dict(PIN, year=1979))
        self.guess("a")  # edits replace the previous submission
        self.assertEqual(room.snapshot("a")["mine"], PIN)
        other = room.snapshot("b")
        self.assertTrue(other["players"][0]["guessed"])
        public_data = json.dumps(other).replace(initial["roundId"], "").replace(room.next_token, "")
        for secret in ("1987", "1979", "23.55", "46.63", "private-", "Brazil", "foto"):
            self.assertNotIn(secret, public_data)
        for field in ("mine", "answer"):
            self.assertNotIn(field, other)
        self.assertNotIn("result", other["players"][0])

        self.guess("b", {"year": 1990, "point": {"lat": 0, "lng": 0}})
        reveal = room.snapshot("b")
        self.assertEqual(reveal["phase"], "reveal")
        self.assertEqual(reveal["remaining"], 0)
        self.assertEqual(reveal["answer"], dict(
            PIN, country="Brasil", description=photo(1)["Description"]
        ))
        first, second = reveal["players"]
        self.assertEqual(first["result"]["points"], 5000)
        self.assertEqual(first["score"], 5000)
        self.assertEqual(first["result"]["guess"], PIN)
        self.assertEqual(second["score"], 2200 + location_score(haversine(-23.55, -46.63, 0, 0)))
        with self.assertRaises(ValueError):
            self.guess("b")
        # Both online players must confirm "next" before the round advances.
        room.handle("b", {"type": "next"})
        self.assertEqual(room.phase, "reveal")
        self.assertEqual(room.snapshot("a")["nextReady"], ["b"])
        room.handle("a", {"type": "next"})
        self.ready("a", "b")
        self.assertEqual(self.cog.mark_seen.call_args_list, [call("wg", photo(1)), call("wg", photo(2))])
        new = room.snapshot("a")
        self.assertNotEqual(new["photo"], initial["photo"])
        self.assertNotIn("answer", new)
        self.assertNotIn("result", new["players"][0])
        self.assertNotIn("mine", new)
        self.assertEqual(new["round"], 2)
        with self.assertRaises(ValueError):
            room.handle("a", dict(type="guess", guess=PIN, roundId=initial["roundId"]))
        self.guess("a")
        self.guess("b")
        room.handle("a", {"type": "next"})
        self.assertEqual(room.phase, "reveal")
        room.handle("b", {"type": "next"})
        self.assertEqual(room.phase, "final")
        self.assertEqual(room.snapshot("a")["players"][0]["score"], 10000)
        self.assertIsNone(room.photo_url)
        room.handle("a", {"type": "rematch"})
        lobby = room.snapshot("a")
        self.assertEqual(lobby["phase"], "lobby")
        self.assertEqual(lobby["settings"]["seconds"], 45)
        self.assertEqual(lobby["players"][0]["score"], 0)
        self.assertNotIn("mine", lobby)

    async def test_country_uses_chat_rules(self):
        self.cog.fetch_rounds.return_value = [dict(photo(1), Country="Brazil or Argentina")]
        await self.start(mode="diario", location="country", rounds=5)
        self.cog.fetch_rounds.assert_awaited_once_with("diario", "wg", 5)
        self.assertEqual(self.room.snapshot("a")["settings"]["rounds"], 1)
        for invalid in (PIN, {"year": 2000, "country": "???"}, {"year": 2000, "country": []}):
            with self.assertRaises(ValueError):
                self.guess("a", invalid)
        self.guess("a", {"year": 1986, "country": "AR"})
        self.assertEqual(self.room.snapshot("a")["mine"], {"year": 1986, "country": "Argentina"})
        self.guess("b", {"year": 1987, "country": "EUA"})
        self.cog.score_round.assert_called_once()
        state = self.room.snapshot("a")
        self.assertEqual(state["answer"]["country"], "Brasil ou Argentina")
        right, wrong = (p["result"] for p in state["players"])
        self.assertTrue(right["correctCountry"])
        self.assertEqual(right["points"], 4900)
        self.assertFalse(wrong["correctCountry"])
        self.assertEqual(wrong["guess"]["country"], "Estados Unidos")
        self.assertIn("point", wrong["guess"])
        self.assertLess(wrong["points"], 5000)

    async def test_clock_waits_until_everyone_has_the_photo(self):
        room = self.room
        loop = asyncio.get_running_loop()
        with patch.object(loop, "call_later", wraps=loop.call_later) as later:
            await self.start(ready=False, seconds=45)
            state = room.snapshot("a")
            self.assertEqual(state["waiting"], {"ready": 0, "total": 2})
            self.assertEqual(state["remaining"], 45_000)
            self.assertEqual(state["next"], "/api/photo/" + room.next_token)
            self.assertEqual(room.photo_for(room.next_token), photo(2)["URL"])
            self.assertIsNone(room.photo_for("outro"))
            with self.assertRaises(ValueError):
                self.guess("a")
            self.ready("a")
            self.changed.clear()
            self.ready("a")  # repeats and other rounds change nothing
            room.handle("b", dict(type="ready", roundId="antiga"))
            self.assertFalse(self.changed.is_set())
            self.assertEqual(room.snapshot("b")["waiting"], {"ready": 1, "total": 2})
            room.leave("b")  # the only player still loading left
            self.assertNotIn("waiting", room.snapshot("a"))
            self.assertLessEqual(room.snapshot("a")["remaining"], 45_000)
            self.guess("a")
            upcoming = room.next_token
            room.handle("a", {"type": "next"})
            self.assertEqual(room.photo_token, upcoming)  # the photo clients downloaded early
            self.assertEqual(room.next_token, "")
            self.assertIsNone(room.snapshot("a")["next"])
            self.assertIn("waiting", room.snapshot("a"))
        cap = [c for c in later.call_args_list if c.args[1] == room._start_clock][-1]
        self.assertEqual(cap.args[0], READY_SECONDS)
        self.changed.clear()
        cap.args[1]()  # nobody loaded it in time: the round starts anyway
        self.assertTrue(self.changed.is_set())
        self.assertNotIn("waiting", room.snapshot("a"))
        self.guess("a")
        self.assertEqual(room.phase, "reveal")

    async def test_next_waits_for_all_online_and_unblocks_on_leave(self):
        self.cog.fetch_rounds.return_value = [photo(1), photo(2), photo(3)]
        await self.start(rounds=3)
        room = self.room
        snap = room.snapshot("a")
        # All upcoming rounds are exposed for round-1 caching.
        self.assertEqual(len(snap["upcoming"]), 2)
        self.assertEqual(room.photo_for(snap["upcoming"][0].rsplit("/", 1)[-1]), photo(2)["URL"])
        self.assertEqual(room.photo_for(snap["upcoming"][1].rsplit("/", 1)[-1]), photo(3)["URL"])
        self.guess("a")
        self.guess("b")
        room.handle("a", {"type": "next", "roundId": room.photo_token})
        self.assertEqual(room.phase, "reveal")
        self.assertEqual(room.snapshot("b")["nextReady"], ["a"])
        room.leave("b")  # remaining online players all clicked next
        self.assertEqual(room.phase, "playing")
        self.assertEqual(room.round, 2)

    def test_latency_is_shared_only_when_it_clearly_changes(self):
        room = self.room
        self.changed.clear()
        room.set_latency("a", 250)
        self.assertTrue(self.changed.is_set())
        self.assertEqual(room.snapshot("b")["players"][0]["latency"], 250)
        self.changed.clear()
        room.set_latency("a", 280)  # jitter is not worth a broadcast
        for value in (True, -1, 60_001, 1.5, "300", None):
            room.set_latency("a", value)
        room.set_latency("desconhecido", 300)
        self.assertFalse(self.changed.is_set())
        room.set_latency("a", 1200)
        self.assertEqual(room.snapshot("b")["players"][0]["latency"], 1200)
        self.assertIsNone(room.snapshot("a")["players"][1]["latency"])

    async def test_deadline_wins_even_before_timer_runs(self):
        await self.start()
        self.guess("b")
        self.room._deadline = asyncio.get_running_loop().time() - 1
        with self.assertRaises(ValueError):
            self.guess("a")
        state = self.room.snapshot("a")
        self.assertEqual(state["phase"], "reveal")
        self.assertEqual(state["players"][0]["score"], 0)
        self.assertEqual(state["players"][1]["score"], 5000)

    async def test_timer_reveals_without_guesses(self):
        loop = asyncio.get_running_loop()
        with patch.object(loop, "call_at", wraps=loop.call_at) as later:
            await self.start()
        timer = next(c for c in later.call_args_list if c.args[1] == self.room._timeout)
        self.changed.clear()
        timer.args[1]()
        self.assertTrue(self.changed.is_set())
        self.assertEqual(self.room.phase, "reveal")
        self.assertTrue(all(not p["guessed"] for p in self.room.snapshot("a")["players"]))

    async def test_host_transfer_and_reconnection_preserve_score_and_guess(self):
        await self.start()
        self.guess("a")
        self.room.leave("a")
        with self.assertRaises(ValueError):
            self.guess("a")
        self.room.join("a", "Ana nova", "/novo")
        state = self.room.snapshot("a")
        self.assertEqual(state["host"], "b")
        self.assertEqual(state["players"][0]["name"], "Ana nova")
        self.assertEqual(state["mine"], PIN)
        self.guess("b")
        self.room.leave("b")
        self.room.leave("a")
        self.room.join("a", "Ana", None)
        self.assertEqual(self.room.host, "a")
        self.room.handle("a", {"type": "next"})
        self.ready("a")
        self.assertEqual(self.room.snapshot("a")["players"][0]["score"], 5000)
        self.guess("a")
        self.assertEqual(self.room.phase, "reveal")  # offline players don't block
        self.room.handle("a", {"type": "stop"})
        self.assertEqual(list(self.room.players), ["a"])

    async def test_bad_commands_cannot_mutate_state(self):
        initial = self.room.snapshot("a")
        for changes in (dict(seconds=True), dict(seconds=9), dict(seconds=121), dict(mode="x"),
                        dict(location="x"), dict(rounds=0), dict(rounds=1.5), dict(rounds=16),
                        dict(mode="diario", rounds=6)):
            with self.assertRaises(ValueError):
                self.configure(**changes)
        for uid, action in (("b", "start"), ("unknown", "start"), ("a", "next"), ("a", "bogus")):
            with self.assertRaises(ValueError):
                self.room.handle(uid, {"type": action})
        self.assertEqual(initial, self.room.snapshot("a"))
        await self.start()
        for year in (False, None, 1799, datetime.now(UTC).year + 1, "1987", 1987.1):
            with self.assertRaises(ValueError):
                self.guess("a", dict(PIN, year=year))
        for lat, lng in ((91, 0), (0, -181), (math.nan, 0), (0, math.inf), (0, True), ("0", 0)):
            with self.assertRaises(ValueError):
                self.guess("a", dict(PIN, point=dict(lat=lat, lng=lng)))
        with self.assertRaises(ValueError):
            self.configure(seconds=60)
        with self.assertRaises(ValueError):
            self.room.handle("b", {"type": "stop"})
        self.assertNotIn("mine", self.room.snapshot("a"))
        self.room.handle("a", {"type": "stop"})
        self.assertEqual(self.room.phase, "lobby")

    async def test_loading_can_be_cancelled_and_retried(self):
        loading = asyncio.Event()

        async def slow(*_):
            loading.set()
            await asyncio.Future()

        self.cog.fetch_rounds.side_effect = slow
        self.room.handle("a", {"type": "start"})
        await asyncio.wait_for(loading.wait(), timeout=1)
        self.room.handle("a", {"type": "stop"})
        self.cog.fetch_rounds.side_effect = None
        self.cog.fetch_rounds.return_value = [dict(photo(1), Location={})]
        await self.start()
        self.assertEqual(self.room.phase, "lobby")
        self.assertIn("error", self.room.snapshot("b"))
        self.cog.mark_seen.assert_not_called()
        self.cog.fetch_rounds.return_value = [photo(2)]
        await self.start()
        self.assertEqual(self.room.phase, "playing")
        self.assertNotIn("error", self.room.snapshot("b"))

    async def test_antipodal_pin_does_not_break_reveal(self):
        self.cog.fetch_rounds.return_value = [dict(photo(1), Location={"lat": 0.08, "lng": 0})]
        await self.start()
        self.guess("a", dict(PIN, point={"lat": -0.08, "lng": 180}))
        self.room.leave("b")
        result = self.room.snapshot("a")["players"][0]["result"]
        self.assertAlmostEqual(result["km"], math.pi * 6371)
