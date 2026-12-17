import json
import time
from pathlib import Path
from unittest import TestCase
from unittest.mock import Mock

from magna.activity.game import Room
from magna.activity.tribunal import CASES, STAGE_SECONDS, Tribunal


class TribunalTests(TestCase):
    def setUp(self):
        self.room = Room(Mock(), "guild", Mock())
        for uid in "abcd":
            self.room.join(uid, uid.upper(), None)
        self.select("tribunal")

    def select(self, name):
        self.room.handle("a", dict(type="selectGame", game=name))

    def send(self, uid, action, **data):
        self.room.handle(uid, dict(type=action, roundId=self.room.tribunal.token, **data))

    def start(self, rounds=3, twists=True, timed=True):
        self.room.handle("a", dict(type="tribunalSettings", rounds=rounds, twists=twists, timed=timed))
        self.room.handle("a", dict(type="start"))
        return self.room.tribunal

    def advance_to_vote(self, actor="a"):
        tribunal = self.room.tribunal
        while self.room.phase == "trial":
            self.send(actor, "tribunalAdvance", stage=tribunal.stage)
        self.assertEqual(self.room.phase, "verdict_vote")

    def test_deck_integrity_canonical_cases_and_no_em_dashes(self):
        self.assertGreaterEqual(len(CASES), 24)
        ids = [case.id for case in CASES]
        titles = [case.title.casefold().strip() for case in CASES]
        self.assertEqual(len(set(ids)), len(ids))
        self.assertEqual(len(set(titles)), len(titles))

        canonical_titles = {
            "Descanse em paz, após os anúncios",
            "A vaga era pra ontem",
            "O céu é o limite do cartão",
            "Filho único até a abertura do envelope",
            "Alta por óbito",
            "Até que a morte nos dê desconto",
        }
        self.assertTrue(canonical_titles.issubset({case.title for case in CASES}))

        for case in CASES:
            self.assertEqual(len(case.prosecutor_evidence), 2)
            self.assertNotEqual(case.prosecutor_evidence[0].strip(), case.prosecutor_evidence[1].strip())
            self.assertTrue(2 <= len(case.defendant_role.split()) <= 6, f"Bad defendant_role length in {case.id}")
            self.assertLessEqual(len(case.charge), 70, f"Charge too long in {case.id}: {case.charge}")
            self.assertNotIn("\n", case.charge, f"Multiline charge in {case.id}")
            self.assertIn("você", case.defendant_confession.casefold(), f"Missing 2nd person in {case.id}")
            fields = [
                case.id,
                case.title,
                case.category,
                case.defendant_role,
                case.charge,
                case.accusation,
                case.prosecutor_evidence[0],
                case.prosecutor_evidence[1],
                case.defendant_confession,
                case.defense_thesis,
                case.defense_phrase,
                case.twist,
                case.sentence_guilty,
                case.sentence_innocent,
            ]
            for value in fields:
                self.assertIsInstance(value, str)
                self.assertTrue(value.strip(), f"Empty field in case {case.id}")
                self.assertNotIn("\u2014", value, f"Em-dash found in case {case.id}")

        self.assertEqual(
            STAGE_SECONDS,
            {
                "prep": 0,
                "prosecution": 90,
                "defendant": 60,
                "defense": 90,
                "interrogation": 120,
                "twist_prosecution": 45,
                "twist_defense": 45,
            },
        )

        source = Path("magna/activity/tribunal.py").read_text(encoding="utf-8")
        self.assertNotIn("\u2014", source)
        test_source = Path("tests/test_tribunal.py").read_text(encoding="utf-8")
        self.assertNotIn("\u2014", test_source)

        first = next(c for c in CASES if c.id == "descanse-em-paz-apos-os-anuncios")
        self.assertEqual(first.defendant_role, "Dono da funerária Último Clique")
        self.assertEqual(first.charge, "Lucrar com o luto em transmissão de velório")
        self.assertIn("Último Clique", first.accusation)
        self.assertIn("R$ 49,90", first.prosecutor_evidence[0])
        self.assertEqual(first.defense_phrase, "Minha mãe teria feito de graça.")
        self.assertIn("548,90", first.sentence_guilty)

    def test_lobby_bounds_settings_and_menu_switching(self):
        tribunal = self.room.tribunal
        self.assertIsInstance(tribunal, Tribunal)
        self.assertEqual((tribunal.rounds, tribunal.twists, tribunal.timed), (3, True, True))

        bad_commands = [
            None,
            dict(type="selectGame", game="other"),
            dict(type="tribunalSettings", rounds=0, twists=True, timed=True),
            dict(type="tribunalSettings", rounds=11, twists=True, timed=True),
            dict(type="tribunalSettings", rounds=True, twists=True, timed=True),
            dict(type="tribunalSettings", rounds=2.5, twists=True, timed=True),
            dict(type="tribunalSettings", rounds=3, twists="yes", timed=True),
            dict(type="tribunalSettings", rounds=3, twists=1, timed=True),
            dict(type="tribunalSettings", rounds=3, twists=True, timed=0),
        ]
        for command in bad_commands:
            with self.assertRaises(ValueError):
                self.room.handle("a", command)

        for command in [
            dict(type="tribunalSettings", rounds=2, twists=False, timed=False),
            dict(type="start"),
            dict(type="openMenu"),
        ]:
            with self.assertRaises(ValueError):
                self.room.handle("b", command)

        # Too few players (3)
        self.room.leave("d")
        with self.assertRaises(ValueError):
            self.room.handle("a", dict(type="start"))

        # Too many players (13)
        for uid in "defghijklm":
            self.room.join(uid, uid.upper(), None)
        with self.assertRaises(ValueError):
            self.room.handle("a", dict(type="start"))

        # 12 players works
        self.room.leave("m")
        self.start(rounds=1)
        self.assertEqual(self.room.phase, "trial")
        self.assertEqual(len(self.room.tribunal.jury), 9)

        # Cannot switch games or open menu during trial, verdict_vote, or reveal
        with self.assertRaises(ValueError):
            self.select("timeguessr")
        with self.assertRaises(ValueError):
            self.room.handle("a", dict(type="openMenu"))

        self.advance_to_vote()
        with self.assertRaises(ValueError):
            self.room.handle("a", dict(type="openMenu"))

        juror = self.room.tribunal.jury[0]
        self.send(juror, "tribunalVote", verdict="guilty")
        self.send("a", "tribunalCloseVote")
        self.assertEqual(self.room.phase, "reveal")
        with self.assertRaises(ValueError):
            self.room.handle("a", dict(type="openMenu"))

        # Reach final: non-host still cannot openMenu, host CAN openMenu from final
        self.send("a", "next")
        self.assertEqual(self.room.phase, "final")
        with self.assertRaises(ValueError):
            self.room.handle("b", dict(type="openMenu"))

        self.room.leave("l")  # offline player dropped when returning to menu from final
        self.room.handle("a", dict(type="openMenu"))
        self.assertEqual(self.room.phase, "menu")
        self.assertIsNone(self.room.tribunal)
        self.assertNotIn("tribunal", self.room.snapshot("a"))
        self.assertEqual(self.room.round, 0)
        self.assertEqual(len(self.room.players), 11)
        self.assertTrue(all(p.score == 0 for p in self.room.players.values()))

        # Open menu from lobby and empty room reset
        self.select("tribunal")
        self.assertEqual(self.room.phase, "lobby")
        self.room.handle("a", dict(type="openMenu"))
        self.assertEqual(self.room.phase, "menu")
        self.select("tribunal")
        for uid in list(self.room.players):
            self.room.leave(uid)
        self.assertEqual(self.room.phase, "menu")
        self.assertIsNone(self.room.tribunal)
        self.room.cog.fetch_rounds.assert_not_called()

    def test_privacy_guarantees_across_all_phases(self):
        self.room.join("e", "E", None)
        tribunal = self.start(rounds=1, twists=True, timed=True)
        self.room.join("spec", "Spec", None)
        case = tribunal.case

        # During prep..interrogation: strict role privacy, no twist, no revealedCards, no sentences
        for expected_stage in ("prep", "prosecution", "defendant", "defense", "interrogation"):
            self.assertEqual(tribunal.stage, expected_stage)
            for uid in ("a", "b", "c", "d", "e", "spec"):
                snap = self.room.snapshot(uid)
                t = snap["tribunal"]
                blob = json.dumps(snap, ensure_ascii=False)
                self.assertIsNone(snap["photo"])
                self.assertIsNone(snap["next"])
                self.assertEqual(t["case"]["defendantRole"], case.defendant_role)
                self.assertEqual(t["case"]["charge"], case.charge)
                self.assertNotIn("twist", t)
                self.assertNotIn("revealedCards", t)
                self.assertNotIn("verdict", t)
                self.assertNotIn("voted", t)
                self.assertNotIn("myVote", t)
                self.assertNotIn(case.twist, blob)
                self.assertNotIn(case.sentence_guilty, blob)
                self.assertNotIn(case.sentence_innocent, blob)

                if expected_stage == "prep":
                    self.assertIn("ready", t)
                else:
                    self.assertNotIn("ready", t)

                secret = t["secret"]
                if uid == tribunal.prosecutor:
                    self.assertEqual(secret, dict(role="prosecutor", evidence=list(case.prosecutor_evidence)))
                    self.assertNotIn(case.defendant_confession, blob)
                    self.assertNotIn(case.defense_thesis, blob)
                    self.assertNotIn(case.defense_phrase, blob)
                elif uid == tribunal.defendant:
                    self.assertEqual(secret, dict(role="defendant", confession=case.defendant_confession))
                    self.assertNotIn(case.prosecutor_evidence[0], blob)
                    self.assertNotIn(case.prosecutor_evidence[1], blob)
                    self.assertNotIn(case.defense_thesis, blob)
                    self.assertNotIn(case.defense_phrase, blob)
                elif uid == tribunal.defense:
                    self.assertEqual(secret, dict(role="defense", thesis=case.defense_thesis, phrase=case.defense_phrase))
                    self.assertNotIn(case.prosecutor_evidence[0], blob)
                    self.assertNotIn(case.prosecutor_evidence[1], blob)
                    self.assertNotIn(case.defendant_confession, blob)
                elif uid in tribunal.jury:
                    self.assertEqual(secret, dict(role="jury"))
                    for hidden in (*case.prosecutor_evidence, case.defendant_confession, case.defense_thesis, case.defense_phrase):
                        self.assertNotIn(hidden, blob)
                else:
                    self.assertEqual(secret, dict(role="spectator"))
                    for hidden in (*case.prosecutor_evidence, case.defendant_confession, case.defense_thesis, case.defense_phrase):
                        self.assertNotIn(hidden, blob)

            self.send("a", "tribunalAdvance", stage=expected_stage)

        # During twist stages: twist IS visible, revealedCards & sentences still hidden
        for expected_stage in ("twist_prosecution", "twist_defense"):
            self.assertEqual(tribunal.stage, expected_stage)
            for uid in ("a", "b", "c", "d", "e", "spec"):
                t = self.room.snapshot(uid)["tribunal"]
                self.assertEqual(t["twist"], case.twist)
                self.assertNotIn("revealedCards", t)
                self.assertNotIn("verdict", t)
            self.send("a", "tribunalAdvance", stage=expected_stage)

        # During verdict_vote: revealedCards & twist visible; ballots private; sentences hidden
        self.assertEqual(self.room.phase, "verdict_vote")
        j0, j1 = tribunal.jury
        self.send(j0, "tribunalVote", verdict="guilty")
        for uid in ("a", "b", "c", "d", "e", "spec"):
            snap = self.room.snapshot(uid)
            t = snap["tribunal"]
            blob = json.dumps(snap, ensure_ascii=False)
            self.assertEqual(t["twist"], case.twist)
            self.assertEqual(t["revealedCards"], dict(
                evidence=list(case.prosecutor_evidence),
                confession=case.defendant_confession,
                thesis=case.defense_thesis,
                phrase=case.defense_phrase,
            ))
            self.assertEqual(t["voted"], [j0])
            self.assertNotIn("verdict", t)
            self.assertNotIn(case.sentence_guilty, blob)
            self.assertNotIn(case.sentence_innocent, blob)
            if uid == j0:
                self.assertEqual(t["myVote"], "guilty")
            elif uid == j1:
                self.assertIsNone(t["myVote"])
            else:
                self.assertNotIn("myVote", t)

        # Reveal: only winning sentence is exposed, never the alternate sentence or individual ballots
        self.send(j1, "tribunalVote", verdict="guilty")
        self.assertEqual(self.room.phase, "reveal")
        snap = self.room.snapshot("a")
        t = snap["tribunal"]
        blob = json.dumps(snap, ensure_ascii=False)
        self.assertEqual(t["verdict"]["sentence"], case.sentence_guilty)
        self.assertEqual(t["case"]["defendantRole"], case.defendant_role)
        self.assertEqual(t["case"]["charge"], case.charge)
        self.assertEqual(t["history"][0]["defendantRole"], case.defendant_role)
        self.assertEqual(t["history"][0]["charge"], case.charge)
        self.assertNotIn(case.sentence_innocent, blob)
        self.assertNotIn("myVote", t)
        self.assertNotIn("voted", t)
        self.assertNotIn("ballots", t["verdict"])

    def test_full_trial_flow_stage_guards_timers_ready_and_swap_case(self):
        tribunal = self.start(rounds=2, twists=True, timed=True)
        self.assertEqual(tribunal.stage, "prep")
        self.assertIsNone(tribunal.speaker)
        self.assertIsNone(tribunal._stage_end)
        snap = self.room.snapshot("a")
        self.assertEqual(snap["tribunal"]["stageSeconds"], 0)
        self.assertEqual(snap["remaining"], 0)
        self.assertEqual(snap["tribunal"]["case"]["defendantRole"], tribunal.case.defendant_role)
        self.assertEqual(snap["tribunal"]["case"]["charge"], tribunal.case.charge)

        # Ready indicator: only main roles in prep
        juror = tribunal.jury[0]
        with self.assertRaises(ValueError):
            self.send(juror, "tribunalReady")
        self.send(tribunal.prosecutor, "tribunalReady")
        self.send(tribunal.prosecutor, "tribunalReady")  # idempotent
        self.send(tribunal.defense, "tribunalReady")
        self.assertEqual(self.room.snapshot("a")["tribunal"]["ready"], sorted([tribunal.prosecutor, tribunal.defense]))

        # Non-host cannot swap case
        with self.assertRaises(ValueError):
            self.send("b", "tribunalSwapCase")

        # Advance to prosecution, then swap case (even mid-trial)
        self.send("a", "tribunalAdvance", stage="prep")
        self.assertEqual(tribunal.stage, "prosecution")
        old_case_id = tribunal.case.id
        old_token = tribunal.token
        old_roles = tribunal.roles

        # Exhaust remaining deck to verify refill excludes current case
        tribunal.deck.clear()
        self.send("a", "tribunalSwapCase")
        self.assertNotEqual(tribunal.case.id, old_case_id)
        self.assertNotEqual(tribunal.token, old_token)
        self.assertEqual(self.room.round, 1)
        self.assertEqual(tribunal.roles, old_roles)
        self.assertEqual(tribunal.stage, "prep")
        self.assertIsNone(tribunal._stage_end)
        self.assertEqual(self.room.snapshot("a")["tribunal"]["stageSeconds"], 0)
        self.assertEqual(self.room.snapshot("a")["remaining"], 0)
        self.assertEqual(tribunal.ready, set())

        # Stale token rejected
        with self.assertRaises(ValueError):
            self.room.handle("a", dict(type="tribunalAdvance", roundId=old_token, stage="prep"))

        # Stale stage rejected
        with self.assertRaises(ValueError):
            self.send("a", "tribunalAdvance", stage="prosecution")

        # Non-host cannot advance prep (speaker is None)
        non_host = next(u for u in "bcd")
        with self.assertRaises(ValueError):
            self.send(non_host, "tribunalAdvance", stage="prep")

        # Walk every timed stage and check exact durations and positive remaining time
        self.send("a", "tribunalAdvance", stage="prep")
        self.assertEqual(tribunal.stage, "prosecution")
        self.assertEqual(tribunal.speaker, tribunal.prosecutor)
        snap = self.room.snapshot("a")
        self.assertEqual(snap["tribunal"]["stageSeconds"], 90)
        self.assertTrue(0 < snap["remaining"] <= 90_000)

        # Timeout never auto-skips on timed stages
        tribunal._stage_end = time.monotonic() - 5
        self.assertEqual(self.room.snapshot("a")["remaining"], 0)
        self.assertEqual(tribunal.stage, "prosecution")

        # Ready is rejected outside prep
        with self.assertRaises(ValueError):
            self.send(tribunal.defendant, "tribunalReady")

        # Non-speaker non-host rejected during speaker stage
        other_non_host = next(u for u in "bcd" if u != tribunal.prosecutor)
        with self.assertRaises(ValueError):
            self.send(other_non_host, "tribunalAdvance", stage="prosecution")

        self.send(tribunal.prosecutor, "tribunalAdvance", stage="prosecution")
        self.assertEqual(tribunal.stage, "defendant")
        self.assertEqual(tribunal.speaker, tribunal.defendant)
        snap = self.room.snapshot("a")
        self.assertEqual(snap["tribunal"]["stageSeconds"], 60)
        self.assertTrue(0 < snap["remaining"] <= 60_000)

        self.send(tribunal.defendant, "tribunalAdvance", stage="defendant")
        self.assertEqual(tribunal.stage, "defense")
        self.assertEqual(tribunal.speaker, tribunal.defense)
        snap = self.room.snapshot("a")
        self.assertEqual(snap["tribunal"]["stageSeconds"], 90)
        self.assertTrue(0 < snap["remaining"] <= 90_000)

        self.send(tribunal.defense, "tribunalAdvance", stage="defense")
        self.assertEqual(tribunal.stage, "interrogation")
        self.assertIsNone(tribunal.speaker)
        snap = self.room.snapshot("a")
        self.assertEqual(snap["tribunal"]["stageSeconds"], 120)
        self.assertTrue(0 < snap["remaining"] <= 120_000)

        # Interrogation can only be advanced by host
        with self.assertRaises(ValueError):
            self.send(non_host, "tribunalAdvance", stage="interrogation")
        self.send("a", "tribunalAdvance", stage="interrogation")

        self.assertEqual(tribunal.stage, "twist_prosecution")
        self.assertEqual(tribunal.speaker, tribunal.prosecutor)
        snap = self.room.snapshot("a")
        self.assertEqual(snap["tribunal"]["stageSeconds"], 45)
        self.assertTrue(0 < snap["remaining"] <= 45_000)
        self.send(tribunal.prosecutor, "tribunalAdvance", stage="twist_prosecution")

        self.assertEqual(tribunal.stage, "twist_defense")
        self.assertEqual(tribunal.speaker, tribunal.defense)
        snap = self.room.snapshot("a")
        self.assertEqual(snap["tribunal"]["stageSeconds"], 45)
        self.assertTrue(0 < snap["remaining"] <= 45_000)
        self.send(tribunal.defense, "tribunalAdvance", stage="twist_defense")

        self.assertEqual(self.room.phase, "verdict_vote")
        self.assertIsNone(tribunal.stage)
        self.assertIsNone(tribunal.speaker)
        snap = self.room.snapshot("a")
        self.assertEqual(snap["tribunal"]["stageSeconds"], 0)
        self.assertEqual(snap["remaining"], 0)

    def test_twists_off_and_untimed_flow(self):
        tribunal = self.start(rounds=1, twists=False, timed=False)
        self.assertEqual(self.room.snapshot("a")["remaining"], 0)
        self.assertEqual(self.room.snapshot("a")["tribunal"]["stageSeconds"], 0)
        visited = []
        while self.room.phase == "trial":
            visited.append(tribunal.stage)
            snap = self.room.snapshot("a")
            self.assertNotIn("twist", snap["tribunal"])
            self.assertEqual(snap["tribunal"]["stageSeconds"], 0)
            self.assertEqual(snap["remaining"], 0)
            self.send("a", "tribunalAdvance", stage=tribunal.stage)

        self.assertEqual(visited, ["prep", "prosecution", "defendant", "defense", "interrogation"])
        self.assertEqual(self.room.phase, "verdict_vote")
        self.assertNotIn("twist", self.room.snapshot("a")["tribunal"])

        case = tribunal.case
        self.send(tribunal.jury[0], "tribunalVote", verdict="innocent")
        self.assertEqual(self.room.phase, "reveal")
        self.assertNotIn("twist", self.room.snapshot("a")["tribunal"])
        self.assertIsNone(tribunal.history[0]["twist"])
        self.assertEqual(tribunal.history[0]["defendantRole"], case.defendant_role)
        self.assertEqual(tribunal.history[0]["charge"], case.charge)

        # Untimed with twists enabled: all 7 stages report stageSeconds=0 and remaining=0
        self.send("a", "next")
        self.room.handle("a", dict(type="rematch"))
        tribunal = self.start(rounds=1, twists=True, timed=False)
        visited_twists = []
        while self.room.phase == "trial":
            visited_twists.append(tribunal.stage)
            snap = self.room.snapshot("a")
            self.assertEqual(snap["tribunal"]["stageSeconds"], 0)
            self.assertEqual(snap["remaining"], 0)
            self.send("a", "tribunalAdvance", stage=tribunal.stage)
        self.assertEqual(
            visited_twists,
            ["prep", "prosecution", "defendant", "defense", "interrogation", "twist_prosecution", "twist_defense"],
        )

    def test_voting_scoring_ties_disconnects_and_close_vote(self):
        self.room.join("e", "E", None)
        self.room.join("f", "F", None)
        tribunal = self.start(rounds=4, twists=False, timed=False)

        # Case 1: Guilty wins (2 guilty vs 1 innocent) -> prosecutor +1
        self.advance_to_vote()
        j0, j1, j2 = tribunal.jury
        for non_juror in (tribunal.prosecutor, tribunal.defendant, tribunal.defense):
            with self.assertRaises(ValueError):
                self.send(non_juror, "tribunalVote", verdict="guilty")
        with self.assertRaises(ValueError):
            self.send(j0, "tribunalVote", verdict="maybe")
        with self.assertRaises(ValueError):
            self.send("a", "tribunalCloseVote")  # zero ballots

        self.send(j0, "tribunalVote", verdict="guilty")
        with self.assertRaises(ValueError):
            self.send(j0, "tribunalVote", verdict="innocent")  # double vote
        with self.assertRaises(ValueError):
            self.send("b", "tribunalCloseVote")  # non-host cannot close vote

        self.send(j1, "tribunalVote", verdict="innocent")
        self.send(j2, "tribunalVote", verdict="guilty")
        self.assertEqual(self.room.phase, "reveal")
        v1 = tribunal.verdict
        self.assertEqual((v1["guilty"], v1["innocent"], v1["convicted"], v1["tie"]), (2, 1, True, False))
        self.assertEqual(v1["winners"], [tribunal.prosecutor])
        self.assertEqual(self.room.players[tribunal.prosecutor].score, 1)
        self.assertEqual(self.room.players[tribunal.defendant].score, 0)
        self.assertEqual(self.room.players[tribunal.defense].score, 0)

        # Case 2: Exact tie (1 guilty vs 1 innocent via disconnect of 3rd juror) -> innocent wins
        self.send("a", "next")
        self.advance_to_vote()
        j0, j1, j2 = tribunal.jury
        before_def = self.room.players[tribunal.defendant].score
        before_law = self.room.players[tribunal.defense].score
        before_pro = self.room.players[tribunal.prosecutor].score
        self.send(j0, "tribunalVote", verdict="guilty")
        self.send(j1, "tribunalVote", verdict="innocent")
        self.assertEqual(self.room.phase, "verdict_vote")
        self.room.leave(j2)  # auto-closes because remaining online jurors all voted
        self.assertEqual(self.room.phase, "reveal")
        v2 = tribunal.verdict
        self.assertEqual((v2["guilty"], v2["innocent"], v2["convicted"], v2["tie"]), (1, 1, False, True))
        self.assertEqual(v2["winners"], [tribunal.defendant, tribunal.defense])
        self.assertEqual(v2["sentence"], tribunal.case.sentence_innocent)
        self.assertEqual(self.room.players[tribunal.defendant].score, before_def + 1)
        self.assertEqual(self.room.players[tribunal.defense].score, before_law + 1)
        self.assertEqual(self.room.players[tribunal.prosecutor].score, before_pro)

        # Reconnect j2 for Case 3: innocent majority via host tribunalCloseVote escape hatch
        self.room.join(j2, j2.upper(), None)
        host = self.room.host
        self.send(host, "next")
        self.advance_to_vote(actor=host)
        j0, j1, j2 = tribunal.jury
        self.send(j0, "tribunalVote", verdict="innocent")
        self.assertEqual(self.room.phase, "verdict_vote")
        self.send(host, "tribunalCloseVote")
        self.assertEqual(self.room.phase, "reveal")
        v3 = tribunal.verdict
        self.assertEqual((v3["guilty"], v3["innocent"], v3["convicted"], v3["tie"]), (0, 1, False, False))

        # Case 4: disconnecting BEFORE any ballot does not auto-close with 0 ballots
        self.send(host, "next")
        self.advance_to_vote(actor=host)
        for j in tribunal.jury:
            self.room.leave(j)
        self.assertEqual(self.room.phase, "verdict_vote")
        # Rejoin one juror and vote to finish session
        self.room.join(tribunal.jury[0], "Back", None)
        self.send(tribunal.jury[0], "tribunalVote", verdict="guilty")
        self.assertEqual(self.room.phase, "reveal")
        self.send(self.room.host, "next")
        self.assertEqual(self.room.phase, "final")
        self.assertEqual(len(self.room.snapshot(self.room.host)["tribunal"]["history"]), 4)

        # Rematch resets everything cleanly
        self.room.handle(self.room.host, dict(type="rematch"))
        self.assertEqual(self.room.phase, "lobby")
        self.assertEqual(tribunal.history, [])
        self.assertEqual(tribunal.main_counts, {})
        self.assertEqual(tribunal.last_roles, {})
        self.assertTrue(all(p.score == 0 for p in self.room.players.values()))

    def test_best_performance_star(self):
        self.room.join("e", "E", None)
        self.room.join("f", "F", None)
        tribunal = self.start(rounds=2, twists=False, timed=False)
        self.advance_to_vote()
        j0, j1, j2 = tribunal.jury
        with self.assertRaises(ValueError):
            self.send(j0, "tribunalVote", verdict="guilty", star="jury")
        self.send(j0, "tribunalVote", verdict="guilty", star="defense")
        self.assertEqual(self.room.snapshot(j0)["tribunal"]["myStar"], "defense")
        self.assertIsNone(self.room.snapshot(j1)["tribunal"]["myStar"])
        self.send(j1, "tribunalVote", verdict="guilty", star="defense")
        self.send(j2, "tribunalVote", verdict="innocent", star="prosecutor")
        verdict = tribunal.verdict
        # Convicted: the prosecutor wins, and the losing defense still takes the star.
        self.assertTrue(verdict["convicted"])
        self.assertEqual(verdict["stars"], {"prosecutor": 1, "defendant": 0, "defense": 2})
        self.assertEqual(verdict["starred"], [tribunal.defense])
        self.assertEqual(self.room.players[tribunal.prosecutor].score, 1)
        self.assertEqual(self.room.players[tribunal.defense].score, 1)
        self.assertEqual(self.room.players[tribunal.defendant].score, 0)
        # No stars given: nobody gets the bonus. A tie in stars shares it.
        self.send("a", "next")
        self.advance_to_vote()
        before = {uid: p.score for uid, p in self.room.players.items()}
        j0, j1, j2 = tribunal.jury
        self.send(j0, "tribunalVote", verdict="innocent", star="prosecutor")
        self.send(j1, "tribunalVote", verdict="innocent", star="defendant")
        self.send(j2, "tribunalVote", verdict="innocent")
        self.assertCountEqual(tribunal.verdict["starred"], [tribunal.prosecutor, tribunal.defendant])
        gained = {uid: self.room.players[uid].score - before[uid] for uid in before}
        self.assertEqual(gained[tribunal.prosecutor], 1)
        self.assertEqual(gained[tribunal.defendant], 2)
        self.assertEqual(gained[tribunal.defense], 1)

    def test_fair_role_rotation_and_deck_cycling(self):
        # 4 players, 4 cases -> each player plays 3 main roles (all 3 distinct!) and 1 jury
        tribunal = self.start(rounds=4, twists=False, timed=False)
        roles_played = {uid: [] for uid in "abcd"}
        for case_idx in range(4):
            roles_played[tribunal.prosecutor].append("prosecutor")
            roles_played[tribunal.defendant].append("defendant")
            roles_played[tribunal.defense].append("defense")
            self.advance_to_vote()
            self.send(tribunal.jury[0], "tribunalVote", verdict="guilty")
            if case_idx < 3:
                self.send("a", "next")

        for uid in "abcd":
            self.assertEqual(tribunal.main_counts[uid], 3)
            self.assertEqual(set(roles_played[uid]), {"prosecutor", "defendant", "defense"})

        # Deck cycling: 24 consecutive draws see all 24 distinct cases, then refill never repeats back-to-back
        self.send("a", "next")
        self.room.handle("a", dict(type="rematch"))
        tribunal.deck.clear()
        prev_id = None
        first_cycle = []
        all_drawn = []
        for _ in range(3):
            tribunal = self.start(rounds=10, twists=False, timed=False)
            for _ in range(10):
                self.assertNotEqual(tribunal.case.id, prev_id)
                prev_id = tribunal.case.id
                all_drawn.append(prev_id)
                if len(first_cycle) < len(CASES):
                    first_cycle.append(prev_id)
                self.advance_to_vote()
                self.send(tribunal.jury[0], "tribunalVote", verdict="innocent")
                self.send("a", "next")
            self.room.handle("a", dict(type="rematch"))
        self.assertEqual(len(first_cycle), len(CASES))
        self.assertEqual(len(set(first_cycle)), len(CASES))
        self.assertEqual(len(all_drawn), 30)

    def test_late_joiner_reconnect_and_host_transfer(self):
        tribunal = self.start(rounds=2, twists=False, timed=False)
        self.room.join("e", "E", None)
        self.assertEqual(self.room.snapshot("e")["tribunal"]["secret"], dict(role="spectator"))
        with self.assertRaises(ValueError):
            self.send("e", "tribunalReady")

        # Main role disconnects & reconnects -> secret preserved
        pro = tribunal.prosecutor
        original_secret = self.room.snapshot(pro)["tribunal"]["secret"]
        self.room.leave(pro)
        self.room.join(pro, pro.upper(), None)
        self.assertEqual(self.room.snapshot(pro)["tribunal"]["secret"], original_secret)

        # Advance to verdict_vote, late joiner cannot vote
        self.advance_to_vote(actor=self.room.host)
        with self.assertRaises(ValueError):
            self.send("e", "tribunalVote", verdict="guilty")

        # Add another juror scenario by testing reconnect with vote preserved
        self.room.join("f", "F", None)
        juror = tribunal.jury[0]
        # Host transfers when current host leaves
        current_host = self.room.host
        self.room.leave(current_host)
        new_host = self.room.host
        self.assertNotEqual(new_host, current_host)
        self.assertTrue(self.room.players[new_host].online)

        # If juror was the host who left, rejoin them so they can vote
        if not self.room.players[juror].online:
            self.room.join(juror, juror.upper(), None)
        self.send(juror, "tribunalVote", verdict="innocent")
        self.assertEqual(self.room.phase, "reveal")

        # Next case includes late joiners 'e' and 'f', and prioritizes them (main_counts == 0)
        self.send(new_host, "next")
        self.assertEqual(self.room.phase, "trial")
        active = {tribunal.prosecutor, tribunal.defendant, tribunal.defense, *tribunal.jury}
        self.assertIn("e", active)
        self.assertIn("f", active)
        mains = {tribunal.prosecutor, tribunal.defendant, tribunal.defense}
        self.assertIn("e", mains)
        self.assertIn("f", mains)

        # Reconnect preserves juror's myVote during verdict_vote with >= 2 jurors
        self.advance_to_vote(actor=new_host)
        self.assertGreaterEqual(len(tribunal.jury), 2)
        voter = tribunal.jury[0]
        self.send(voter, "tribunalVote", verdict="guilty")
        self.room.leave(voter)
        self.room.join(voter, voter.upper(), None)
        self.assertEqual(self.room.snapshot(voter)["tribunal"]["myVote"], "guilty")
        with self.assertRaises(ValueError):
            self.send(voter, "tribunalVote", verdict="innocent")
