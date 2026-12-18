import asyncio
import json
import os
import tempfile
from unittest import IsolatedAsyncioTestCase
from unittest.mock import Mock, patch

from magna.activity import quem_disse
from magna.activity.game import Room
from magna.activity.quem_disse import Deck


def card(author, quote="eu até ia responder o cara", **extra):
    return dict(quote=quote, author=author, **extra)


class QuemDisseTests(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        env = patch.dict(os.environ, {"DATA_DIR": self.tmp.name})
        env.start()
        self.addCleanup(env.stop)
        self.room = self.open_room()
        self.qd = self.room.quem

    def open_room(self, players="abcd"):
        room = Room(Mock(), "guild", Mock())
        for uid in players:
            room.join(uid, uid.upper(), None)
        room.handle(players[0], dict(type="selectGame", game="quemdisse"))
        self.addCleanup(lambda: room.quem and room.quem.reset())
        return room

    def send(self, uid, action, **data):
        self.room.handle(uid, dict(type=action, **data))

    def play(self, uid, action, **data):
        self.room.handle(uid, dict(type=action, roundId=self.qd.token, **data))

    def submit(self, by, **fields):
        self.send(by, "quemCard", card=card(**fields))
        return self.qd.deck.cards[-1]

    def view(self, uid):
        return self.room.snapshot(uid)["quem"]

    def start(self, rounds=1, pace="normal"):
        self.send("a", "quemSettings", rounds=rounds, pace=pace)
        self.send("a", "start")

    def test_people_who_open_the_game_can_be_quoted(self):
        self.assertEqual(set(self.qd.deck.people), set("abcd"))
        self.assertEqual(self.view("b")["people"]["c"]["name"], "C")
        with self.assertRaisesRegex(ValueError, "quem disse"):
            self.send("a", "quemCard", card=card("zz"))
        for bad in ([], {"x": 1}, 7):
            with self.assertRaises(ValueError):
                self.send("a", "quemCard", card=card(bad))
        with self.assertRaisesRegex(ValueError, "280"):
            self.send("a", "quemCard", card=card("b", quote="x" * 281))
        with self.assertRaisesRegex(ValueError, "aquecimento"):
            self.send("a", "quemCard", card=card("b", level="warmup"))

    def test_the_writing_stays_intact_but_hidden_characters_go(self):
        made = self.submit("a", author="a", quote="  agente‮  junto...\n\n\n\nfim  ")
        self.assertEqual(made.quote, "agente  junto...\n\nfim")

    def test_cards_stay_private_until_everyone_quoted_approves(self):
        made = self.submit("a", author="b", story=[dict(who="c", text="caio ele escreveu agente funerário")])
        self.assertEqual(made.state(), "waiting")
        mine = self.view("a")["deck"]
        self.assertEqual(mine["mine"][0]["missing"], ["b", "c"])
        self.assertEqual(mine["waiting"], 1)
        # The quoted see the whole card to approve it; anyone else only sees counts.
        self.assertEqual(self.view("b")["deck"]["asks"][0]["quote"], made.quote)
        self.assertNotIn("note", self.view("b")["deck"]["asks"][0])
        other = self.view("d")["deck"]
        self.assertEqual((other["mine"], other["asks"], other["approved"]), ([], [], []))
        self.assertNotIn(made.quote, json.dumps(self.room.snapshot("d")))
        with self.assertRaisesRegex(ValueError, "aprovação"):
            self.send("d", "quemApprove", id=made.id)
        self.send("b", "quemApprove", id=made.id)
        self.assertEqual(made.state(), "waiting")
        self.send("c", "quemApprove", id=made.id)
        self.assertEqual(made.state(), "ready")
        self.assertEqual(self.view("b")["deck"]["approved"][0]["id"], made.id)
        # Withdrawing an approval takes the card out of play for good.
        self.send("c", "quemRefuse", id=made.id)
        self.assertEqual((made.status, made.reason), ("withdrawn", "refused"))
        with self.assertRaisesRegex(ValueError, "apagá-la"):
            self.send("a", "quemCard", id=made.id, card=card("b"))
        self.send("a", "quemDelete", id=made.id)
        self.assertEqual(self.qd.deck.cards, [])

    def test_editing_a_card_asks_for_approval_again(self):
        made = self.submit("a", author="b")
        self.send("b", "quemApprove", id=made.id)
        with self.assertRaisesRegex(ValueError, "indicou"):
            self.send("b", "quemCard", id=made.id, card=card("b", quote="outra"))
        self.send("a", "quemCard", id=made.id, card=card("b", quote="outra frase"))
        self.assertEqual((made.quote, made.approved, made.state()), ("outra frase", [], "waiting"))

    def test_deck_survives_a_restart_and_is_shared_by_the_guild(self):
        made = self.submit("a", author="a", hint="foi num currículo")
        other = self.open_room("efgh")
        self.assertIs(other.quem.deck, self.qd.deck)
        self.assertEqual(set(self.qd.deck.people), set("abcdefgh"))
        reloaded = Deck(self.qd.deck.path)
        self.assertEqual([(c.id, c.quote, c.hint) for c in reloaded.cards], [(made.id, made.quote, made.hint)])
        self.assertEqual(reloaded.people["e"], dict(name="E", avatar=None))

    def test_unreadable_deck_is_kept_aside(self):
        path = os.path.join(self.tmp.name, "quem-disse-isso-broken.json")
        with open(path, "w") as f:
            f.write("{not json")
        with self.assertLogs("magna.activity.quem_disse", "ERROR"):
            deck = Deck(path)
        self.assertEqual(deck.cards, [])
        self.assertFalse(os.path.exists(path))
        self.assertTrue(any(name.startswith("quem-disse-isso-broken.json.corrupt-") for name in os.listdir(self.tmp.name)))

    async def test_deck_changes_only_in_the_lobby(self):
        self.submit("a", author="a")
        self.start()
        with self.assertRaisesRegex(ValueError, "sala de espera"):
            self.send("b", "quemCard", card=card("b"))

    def test_nobody_starts_without_a_card_the_call_can_play(self):
        with self.assertRaisesRegex(ValueError, "Nenhuma carta"):
            self.start()
        # With only two people in the dark, a card still plays. With one, it doesn't.
        self.submit("a", author="b", story=[dict(who="c", text="resposta")])
        self.send("b", "quemApprove", id=self.qd.deck.cards[0].id)
        self.send("c", "quemApprove", id=self.qd.deck.cards[0].id)
        self.assertEqual(self.view("a")["deck"]["playable"], 0)
        with self.assertRaisesRegex(ValueError, "Nenhuma carta"):
            self.start()

    async def test_alone_you_play_the_cards_of_others(self):
        theirs = self.submit("b", author="c")
        self.send("c", "quemApprove", id=theirs.id)
        mine = self.submit("a", author="d")
        self.send("d", "quemApprove", id=mine.id)
        for uid in "bcd":
            self.room.leave(uid)
        self.assertEqual(self.view("a")["deck"]["playable"], 1)
        self.start(rounds=2)
        self.assertEqual(self.view("a")["round"]["role"], "investigator")
        with patch.object(self.qd, "_elapsed", return_value=0):
            self.play("a", "quemMark", option="c")
        self.assertEqual(self.room.phase, "reveal")
        self.assertEqual(self.qd.result["a"]["points"], 100)
        for _ in quem_disse.STEPS:
            if self.room.phase == "reveal":
                self.play("a", "next")
        self.assertEqual(self.room.phase, "final")
        self.assertEqual(self.view("a")["scores"]["a"]["right"], 1)

    async def test_round_hides_the_author_and_scores_only_who_did_not_know(self):
        made = self.submit("a", author="b", hint="começou num currículo",
                           story=[dict(who="c", text="caio ele escreveu agente funerário")], gap="8 segundos depois")
        for uid in "bc":
            self.send(uid, "quemApprove", id=made.id)
        self.room.join("e", "E", None)
        self.room.join("f", "F", None)
        self.start()
        self.assertEqual(self.room.phase, "guess")
        options = self.view("d")["round"]["options"]
        self.assertIn("b", options)
        self.assertEqual(len(options), 4)
        for uid in "abcdef":
            state = self.room.snapshot(uid)
            text = json.dumps(state["quem"]["round"])
            self.assertNotIn("author", state["quem"]["round"])
            self.assertNotIn("agente funerário", text)
            self.assertNotIn("currículo", text)
        self.assertEqual(self.view("a")["round"]["role"], "accomplice")
        self.assertEqual(self.view("d")["round"]["role"], "investigator")
        self.assertEqual(self.view("d")["round"]["investigators"], list("def"))
        decoy = next(o for o in options if o != "b")
        # Whoever knows the answer only watches.
        with self.assertRaisesRegex(ValueError, "conhece"):
            self.play("a", "quemMark", option=decoy)
        with self.assertRaisesRegex(ValueError, "conhece"):
            self.play("a", "quemHint")
        self.play("e", "quemHint")
        self.assertEqual(self.view("e")["round"]["hint"], "começou num currículo")
        self.assertNotIn("hint", self.view("d")["round"])
        # Halfway through the clock a right answer is worth 75, less 20 for the hint.
        with patch.object(self.qd, "_elapsed", return_value=15):
            self.play("e", "quemMark", option="b")
        with patch.object(self.qd, "_elapsed", return_value=3):
            self.play("d", "quemMark", option=decoy)
        with self.assertRaisesRegex(ValueError, "já foi"):
            self.play("d", "quemMark", option="b")
        self.assertEqual(self.view("a")["round"]["answered"], ["d", "e"])
        self.assertEqual(self.view("e")["round"]["seconds"], 15)
        self.assertNotIn("votes", self.view("a")["round"])
        # The guess ends once every investigator has answered.
        self.play("f", "quemMark", option=decoy)
        self.assertEqual((self.room.phase, self.view("d")["round"]["step"]), ("reveal", "votes"))
        votes = self.view("d")["round"]
        self.assertEqual(votes["votes"], dict(d=decoy, e="b", f=decoy))
        self.assertNotIn("author", votes)
        self.assertNotIn("story", votes)
        self.play("a", "next")
        shown = self.view("d")["round"]
        self.assertEqual((shown["step"], shown["author"], shown["accomplices"]), ("story", "b", list("abc")))
        self.assertEqual(shown["story"][0]["text"], "caio ele escreveu agente funerário")
        self.assertNotIn("at", shown)  # only Discord messages have a date
        self.assertEqual(set(made.seen), set("abcdef"))
        self.play("a", "next")
        result = self.view("d")["round"]["result"]
        self.assertEqual({u: r.get("points") for u, r in result.items()},
                         dict(a=None, b=None, c=None, d=0, e=55, f=0))
        self.assertEqual(result["e"]["seconds"], 15)
        scores = self.view("d")["scores"]
        self.assertEqual(scores["e"], dict(points=55, possible=100, right=1))
        self.assertNotIn("a", scores)
        self.play("a", "next")
        self.assertEqual(self.room.phase, "final")
        final = self.view("d")
        self.assertEqual(final["awards"]["accused"], dict(id=decoy, votes=2))
        self.assertEqual(final["awards"]["fastest"], dict(id="e", seconds=15))
        self.assertEqual(final["history"][0]["right"], 1)
        self.assertEqual(made.stats["plays"], 1)
        # Everyone who saw the answer now plays it as an accomplice, so it leaves this call's deck.
        self.room.handle("a", dict(type="rematch"))
        self.assertEqual(self.view("a")["deck"]["playable"], 0)

    async def test_sooner_is_worth_more(self):
        self.submit("a", author="a")
        self.start()
        for elapsed, worth in ((0, 100), (6, 90), (29.96, 50), (45, 50)):
            self.qd.answered["x"] = round(min(elapsed, 30), 1)
            self.assertEqual(self.qd._worth("x"), worth)
        self.qd.hinted.add("x")
        self.assertEqual(self.qd._worth("x"), 30)

    async def test_card_pulled_mid_round_is_replaced_without_counting(self):
        first = self.submit("a", author="a", quote="primeira")
        second = self.submit("b", author="b", quote="segunda")
        self.start(rounds=1)
        dealt = self.qd.card
        spare = second if dealt is first else first
        self.play("c", "quemMark", option=self.qd.options[0])
        self.play("d", "quemVeto")
        self.assertEqual((dealt.status, dealt.reason), ("withdrawn", "match"))
        self.assertIs(self.qd.card, spare)
        self.assertEqual((self.room.round, self.qd.total, self.room.phase), (1, 1, "guess"))
        view = self.view("c")
        self.assertEqual(view["notice"], "replaced")
        self.assertIsNone(view["round"]["mark"])
        # Without another card the round is simply dropped.
        self.play("c", "quemVeto")
        self.assertEqual(self.room.phase, "final")
        self.assertEqual(self.view("c")["history"], [])

    async def test_dull_cards_go_back_to_their_sender(self):
        made = self.submit("a", author="a")
        self.start()
        for uid in "bcd":
            self.play(uid, "quemMark", option="a")
        with self.assertRaisesRegex(ValueError, "Ação indisponível|rodada atual"):
            self.play("b", "quemReact", kind="meh")
        self.play("a", "next")  # without a story, straight to the points
        self.assertEqual(self.qd.step, "points")
        for uid, kind in zip("bcd", ("meh", "meh", "pearl")):
            self.play(uid, "quemReact", kind=kind)
        self.play("a", "next")
        self.assertEqual(self.room.phase, "final")
        self.assertEqual((made.status, made.reason), ("review", "meh"))
        self.assertEqual((made.stats["meh"], made.stats["pearl"], made.stats["right"]), (2, 1, 3))
        self.assertEqual(self.view("a")["awards"]["pearl"]["quote"], made.quote)

    async def test_clock_ends_the_guess_and_the_reveal_waits_for_the_host(self):
        self.submit("a", author="a")
        with patch.dict(quem_disse.PACES, normal=0.05), \
                patch.dict(quem_disse.REVEAL_SECONDS, votes=0.01, author=0.01):
            self.start()
            self.play("b", "quemMark", option="a")
            self.assertGreater(self.room.snapshot("b")["remaining"], 0)
            for _ in range(50):
                await asyncio.sleep(0.01)
                if self.room.phase == "reveal" and self.qd.step == "points":
                    break
        self.assertEqual(self.qd.step, "points")
        # The talk after the reveal has no clock.
        self.assertIsNone(self.qd._timer)
        self.assertEqual(self.room.snapshot("b")["remaining"], 0)
        result = self.view("b")["round"]["result"]
        self.assertEqual((result["b"]["points"], result["c"]["points"]), (100, 0))
        self.assertIsNone(result["c"]["seconds"])

    async def test_guess_ends_when_the_last_player_without_an_answer_leaves(self):
        self.submit("a", author="a")
        self.start()
        for uid in "bc":
            self.play(uid, "quemMark", option="a")
        self.assertEqual(self.room.phase, "guess")
        self.room.leave("d")
        self.assertEqual(self.room.phase, "reveal")

    async def test_plan_spreads_rounds_and_saves_a_twist_for_the_end(self):
        for uid in "abcd":
            self.submit(uid, author=uid, quote="fala de " + uid)
        self.submit("a", author="a", quote="aquecimento", level="warmup", year=2021, topic="currículo")
        self.submit("b", author="b", quote="reviravolta", twist=True)
        cards, fair = self.qd.deck.plan(list("abcd"), 6)
        self.assertTrue(fair)
        self.assertEqual((cards[0].quote, cards[-1].quote), ("aquecimento", "reviravolta"))
        self.assertTrue(all(x.author != y.author for x, y in zip(cards, cards[1:])))
        # Two cards everyone but one person knows leave that person out of half the match.
        cards, fair = self.qd.deck.plan(list("abcd"), 1)
        self.assertFalse(fair)

    async def test_warmup_shows_year_and_topic_up_front(self):
        self.submit("a", author="a", level="warmup", year=2021, topic="currículo")
        self.start()
        shown = self.view("b")["round"]
        self.assertEqual((shown["year"], shown["topic"], len(shown["options"])), (2021, "currículo", 3))

    async def test_paces_set_the_clock_to_answer(self):
        self.assertEqual(quem_disse.PACES, dict(normal=30, relaxed=45))
        with self.assertRaisesRegex(ValueError, "ritmo"):
            self.send("a", "quemSettings", rounds=3, pace="free")
        self.submit("a", author="a")
        self.start(pace="relaxed")
        self.assertEqual(self.view("b")["seconds"], 45)
        self.assertGreater(self.qd.remaining(), 44_000)
        for action in ("quemConfirm", "quemAdvance", "quemMore"):
            with self.assertRaises(ValueError):
                self.play("a", action)
