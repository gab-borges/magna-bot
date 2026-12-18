import asyncio
import unicodedata
from unittest import IsolatedAsyncioTestCase
from unittest.mock import Mock

from magna.activity import codenames
from magna.activity.codenames import (
    BOARD_SIZE, BOARD_SIZES, CLUSTERS, PACES, RESUME_SECONDS, TARGETS, WORDS)
from magna.activity.game import Room


def fold(word):
    return "".join(c for c in unicodedata.normalize("NFKD", word.casefold()) if c.isalnum())


class CodenamesTests(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.room = Room(Mock(), 'guild', Mock())
        for uid in 'abcd':
            self.room.join(uid, uid.upper(), None)
        self.room.handle('a', dict(type='selectGame', game='codenames'))
        self.cn = self.room.codenames
        self.addCleanup(self.cn.reset)

    def send(self, uid, action, **data):
        self.room.handle(uid, dict(type=action, roundId=self.cn.token, **data))

    def teams(self, red='ab', blue='cd'):
        for team, people in (('red', red), ('blue', blue)):
            for uid in people:
                self.room.handle(uid, dict(type='team', team=team))

    def start(self, rounds=2, **teams):
        self.teams(**teams)
        self.room.handle('a', dict(type='codenamesSettings', rounds=rounds, pace='normal'))
        self.room.handle('a', dict(type='start'))

    def fix_roles(self):
        """Pin the drawn roles so a test can follow known players."""
        for team, captain, speaker in (('red', 'a', 'b'), ('blue', 'c', 'd')):
            self.side(team).captain, self.side(team).speaker = captain, speaker

    def side(self, team):
        return self.cn.sides[team]

    def state(self, uid):
        return self.room.snapshot(uid)['codenames']

    def other_words(self, *excluded):
        return [i for i in range(BOARD_SIZE) if i not in excluded]

    def safe(self):
        """Cards that are nobody's target and not the black card."""
        return [i for i in range(len(self.cn.board))
                if i != self.cn.black and all(i not in s.targets for s in self.cn.sides.values())]

    def clues(self, red=TARGETS, blue=TARGETS):
        for team, word, count in (('red', 'Primeira', red), ('blue', 'Segunda', blue)):
            self.send(self.side(team).captain, 'clue', clue=word, count=count)

    def play_round(self, red_hits=0, blue_hits=0, red_catch=False, blue_catch=False):
        """Make each team find the given number of its own targets and maybe intercept."""
        self.clues()
        decoys = self.safe()
        for team, rival, catch in (('red', 'blue', red_catch), ('blue', 'red', blue_catch)):
            speaker = self.side(team).speaker
            self.send(speaker, 'intercept', index=self.side(rival).targets[0] if catch else decoys[0])
            self.send(speaker, 'lock')
        self.assertEqual(self.room.phase, 'guess')
        for team, hits in (('red', red_hits), ('blue', blue_hits)):
            side = self.side(team)
            for index in side.targets[:hits] + decoys[1:1 + TARGETS - hits]:
                self.send(side.speaker, 'pick', index=index)
            self.send(side.speaker, 'confirm')
        self.assertEqual(self.room.phase, 'reveal')

    def test_deck_is_large_and_clean(self):
        keys = [fold(word) for word in WORDS]
        self.assertGreaterEqual(len(WORDS), 400)
        self.assertEqual(len(set(keys)), len(keys))
        self.assertTrue(all(word.isalpha() and 2 <= len(word) <= 10 for word in WORDS))
        for word in ('Aliança', 'Alho', 'Caixão', 'Cartório', 'Divórcio', 'Morcego'):
            self.assertIn(word, WORDS)

    def test_clue_rules(self):
        board = ['Espelho', 'Caixão', 'Lua', 'Alho']
        for raw in ('Drácula', 'Homem-Aranha', '007', "D'Artagnan"):
            self.assertEqual(codenames._clue(' ' + raw + ' ', board), raw)
        for raw in ('', '   ', None, 3, 'dois termos', 'caixao', 'caixoes', 'ESPELHOS', 'luas', 'Alhos',
                    'x' * 25, '!!!', 'olá?'):
            with self.assertRaises(ValueError, msg=raw):
                codenames._clue(raw, board)

    async def test_clusters_are_clean_and_build_balanced_boards(self):
        word_set = set(WORDS)
        self.assertGreaterEqual(len(CLUSTERS), 40)
        for cluster in CLUSTERS:
            self.assertGreaterEqual(len(cluster), 12)
            self.assertEqual(len(set(cluster)), len(cluster))
            for word in cluster:
                self.assertIn(word, word_set)
        self.start(rounds=6)
        seen_boards = []
        for _ in range(6):
            self.assertEqual(len(self.cn.board), BOARD_SIZE)
            self.assertEqual(len(set(self.cn.board)), BOARD_SIZE)
            red, blue = self.side('red'), self.side('blue')
            self.assertEqual(len(set(red.targets + blue.targets)), 2 * TARGETS)
            red_words = {self.cn.board[i] for i in red.targets}
            blue_words = {self.cn.board[i] for i in blue.targets}
            # Each team's 3 targets come from a single semantic cluster for solvable clues.
            self.assertTrue(any(red_words.issubset(cl) for cl in CLUSTERS))
            self.assertTrue(any(blue_words.issubset(cl) for cl in CLUSTERS))
            seen_boards.append(tuple(self.cn.board))
            self.play_round(red_hits=2, blue_hits=1)
            if self.room.round < 6:
                self.send('a', 'next')
        self.assertEqual(len(set(seen_boards)), 6)

    async def test_free_untimed_mode_and_escape_actions(self):
        self.teams()
        self.room.handle('a', dict(type='codenamesSettings', rounds=1, pace='free'))
        self.assertEqual(self.state('a')['pace'], 'free')
        self.assertEqual(self.state('a')['seconds'], dict(hint=0, intercept=0, guess=0))
        self.room.handle('a', dict(type='start'))
        self.fix_roles()
        self.assertEqual(self.room.phase, 'hint')
        self.assertIsNone(self.cn._timer)
        self.assertEqual(self.room.snapshot('a')['remaining'], 0)

        # Pause and resume in free mode never schedules a countdown timer.
        self.room.leave('b')
        self.assertTrue(self.cn.paused)
        self.room.join('b', 'B', None)
        self.assertFalse(self.cn.paused)
        self.assertIsNone(self.cn._timer)
        self.assertEqual(self.room.snapshot('a')['remaining'], 0)

        # Non-host cannot force-advance; host can advance if a captain is stuck.
        self.send('a', 'clue', clue='Casamento')
        with self.assertRaises(ValueError):
            self.send('b', 'advance')
        self.send('a', 'advance')
        self.assertEqual(self.room.phase, 'intercept')
        self.assertIsNone(self.side('blue').clue)
        self.assertIsNone(self.cn._timer)

        # Spokespeople can skip interception cleanly without soft-locking.
        with self.assertRaises(ValueError):
            self.send('a', 'skipIntercept')
        self.send('b', 'skipIntercept')
        self.send('d', 'intercept', index=self.side('red').targets[0])
        self.send('d', 'lock')
        self.assertEqual(self.room.phase, 'guess')
        self.assertIsNone(self.side('red').intercept)
        self.assertIsNone(self.cn._timer)

        # Confirming both teams finishes the round into reveal.
        self.send('b', 'pick', index=self.side('red').targets[0])
        self.send('b', 'confirm')
        self.send('d', 'pick', index=self.side('blue').targets[0])
        self.send('d', 'confirm')
        self.assertEqual(self.room.phase, 'reveal')
        self.assertEqual(self.cn.result['red']['points'], 1)
        self.assertEqual(self.cn.result['blue']['points'], 2)

    async def test_advance_rejected_in_timed_pace(self):
        self.start(rounds=1)
        with self.assertRaises(ValueError):
            self.send('a', 'advance')

    async def test_lobby_settings_teams_and_start_rules(self):
        for uid, command in [('a', dict(type='codenamesSettings', rounds=11, pace='normal')),
                             ('a', dict(type='codenamesSettings', rounds=True, pace='normal')),
                             ('a', dict(type='codenamesSettings', rounds=3, pace='turbo')),
                             ('b', dict(type='codenamesSettings', rounds=3, pace='normal')),
                             ('b', dict(type='start')), ('b', dict(type='shuffleTeams')),
                             ('a', dict(type='team', team='green')), ('a', None),
                             ('a', dict(type='clue', clue='x', roundId=''))]:
            with self.assertRaises(ValueError):
                self.room.handle(uid, command)
        self.room.handle('a', dict(type='codenamesSettings', rounds=3, pace='relaxed'))
        self.assertEqual(self.state('b')['rounds'], 3)
        self.assertEqual(self.state('b')['seconds'], PACES['relaxed'])
        self.teams(red='abcd', blue='')
        with self.assertRaises(ValueError):
            self.room.handle('a', dict(type='start'))
        self.assertEqual(self.room.phase, 'lobby')
        self.room.handle('a', dict(type='shuffleTeams'))
        self.assertEqual(sorted(self.state('a')['teams'].values()), ['blue', 'blue', 'red', 'red'])
        self.room.leave('d')
        with self.assertRaises(ValueError):
            self.room.handle('a', dict(type='start'))
        # Players without a team are dealt into the smaller one.
        for uid in 'defgh':
            self.room.join(uid, uid.upper(), None)
        self.teams(red='abc', blue='')
        self.room.handle('a', dict(type='start'))
        self.assertEqual(self.room.phase, 'hint')
        self.assertEqual(sorted(len(side.members) for side in self.cn.sides.values()), [4, 4])

    async def test_secret_targets_sealed_clues_and_team_marks(self):
        self.room.join('e', 'E', None)
        self.room.handle('e', dict(type='team', team='blue'))
        self.room.leave('e')
        self.start()
        red, blue = self.side('red'), self.side('blue')
        self.assertEqual(self.room.phase, 'hint')
        self.assertEqual(len(set(self.cn.board)), BOARD_SIZE)
        self.assertEqual(len(set(red.targets + blue.targets)), 2 * TARGETS)
        self.assertEqual({red.captain, red.speaker}, set('ab'))
        self.assertEqual({blue.captain, blue.speaker}, set('cd'))
        self.assertGreater(self.room.snapshot('a')['remaining'], 40_000)
        captain = self.state(red.captain)
        self.assertEqual(captain['targets'], red.targets)
        self.assertEqual(captain['me'], dict(team='red', role='captain'))
        self.assertIsNone(captain['myClue'])
        for uid in (red.speaker, blue.speaker):
            self.assertNotIn('targets', self.state(uid))
        self.assertEqual(self.state(blue.captain)['targets'], blue.targets)
        with self.assertRaises(ValueError):
            self.send(red.speaker, 'clue', clue='Casamento')
        with self.assertRaises(ValueError):
            self.send(red.captain, 'clue', clue=self.cn.board[0])
        self.send(red.captain, 'clue', clue='Casamento')
        with self.assertRaises(ValueError):
            self.send(red.captain, 'clue', clue='Outra')
        self.assertEqual(self.state(red.captain)['myClue'], 'Casamento')
        for uid in 'abcd':
            state = self.state(uid)
            self.assertTrue(state['sides']['red']['sent'])
            self.assertNotIn('clue', state['sides']['red'])
            if uid not in (red.captain, blue.captain):
                self.assertNotIn('myClue', state)
        self.send(blue.captain, 'clue', clue='Drácula')
        self.assertEqual(self.room.phase, 'intercept')
        self.assertEqual(self.state('c')['sides']['red']['clue'], 'Casamento')
        self.assertNotIn('myClue', self.state(red.captain))

        # Silent interception: only the spokesperson marks; investigators may hint.
        with self.assertRaises(ValueError):
            self.send(red.captain, 'intercept', index=0)
        with self.assertRaises(ValueError):
            self.send(red.speaker, 'lock')
        self.send(red.speaker, 'intercept', index=blue.targets[0])
        self.assertEqual(self.state(red.captain)['intercept'], blue.targets[0])
        self.assertIsNone(self.state(blue.speaker)['intercept'])
        self.send(red.speaker, 'lock')
        with self.assertRaises(ValueError):
            self.send(red.speaker, 'intercept', index=1)
        self.assertTrue(self.state('c')['sides']['red']['locked'])
        self.send(blue.speaker, 'intercept', index=red.targets[1])
        self.send(blue.speaker, 'intercept', index=None)
        self.send(blue.speaker, 'intercept', index=red.targets[2])
        self.send(blue.speaker, 'lock')
        self.assertEqual(self.room.phase, 'guess')

        # Picks and suggestions stay inside the team.
        decoys = self.safe()
        for index in red.targets[:2] + decoys[:1]:
            self.send(red.speaker, 'pick', index=index)
        with self.assertRaises(ValueError):
            self.send(red.speaker, 'pick', index=decoys[1])
        self.send(red.speaker, 'pick', index=decoys[0])
        self.assertEqual(self.state(red.captain)['picks'], red.targets[:2])
        self.assertEqual(self.state(blue.speaker)['picks'], [])
        with self.assertRaises(ValueError):
            self.send(red.captain, 'pick', index=red.targets[2])
        with self.assertRaises(ValueError):
            self.send(red.speaker, 'suggest', index=red.targets[2])
        self.send(red.speaker, 'pick', index=red.targets[2])
        self.send(red.speaker, 'confirm')
        with self.assertRaises(ValueError):
            self.send(red.speaker, 'pick', index=decoys[0])
        self.assertTrue(self.state('c')['sides']['red']['confirmed'])
        self.send(blue.speaker, 'pick', index=blue.targets[0])
        self.send(blue.speaker, 'confirm')

        self.assertEqual(self.room.phase, 'reveal')
        result = self.state('a')['result']
        self.assertEqual(result['red'], dict(targets=red.targets, picks=red.targets, hits=red.targets,
                                             intercept=blue.targets[0], intercepted=True, perfect=True,
                                             points=5, black=False))
        self.assertEqual(result['blue']['points'], 2)
        self.assertFalse(result['blue']['perfect'])
        self.assertEqual(self.state('d')['score'], dict(red=dict(guesses=4, intercepts=1),
                                                        blue=dict(guesses=1, intercepts=1)))
        self.assertNotIn('targets', self.state(red.captain))
        self.assertEqual(self.room.snapshot('a')['remaining'], 0)
        self.assertEqual(self.state('b')['history'][0]['clues'], dict(red='Casamento', blue='Drácula'))

    async def test_board_size_setting(self):
        self.teams()
        for size in (11, 17, 36, '16', True, None):
            with self.assertRaises(ValueError, msg=size):
                self.room.handle('a', dict(type='codenamesSettings', rounds=2, pace='normal', size=size))
        self.assertEqual(self.state('b')['size'], BOARD_SIZE)
        # Older clients that send only rounds and pace keep the current board size.
        self.room.handle('a', dict(type='codenamesSettings', rounds=2, pace='normal', size=25))
        self.room.handle('a', dict(type='codenamesSettings', rounds=2, pace='normal'))
        self.assertEqual(self.state('b')['size'], 25)
        for size in BOARD_SIZES:
            self.room.handle('a', dict(type='codenamesSettings', rounds=2, pace='normal', size=size))
            self.room.handle('a', dict(type='start'))
            self.assertEqual(len(self.cn.board), size)
            self.assertEqual(len(set(self.cn.board)), size)
            self.assertEqual(len(set(self.side('red').targets + self.side('blue').targets)), 2 * TARGETS)
            self.fix_roles()
            self.clues()
            # Every card of a bigger board can be marked; nothing past its end.
            with self.assertRaises(ValueError):
                self.send('b', 'intercept', index=size)
            self.send('b', 'intercept', index=size - 1)
            self.room.handle('a', dict(type='stop'))

    async def test_clue_count_limits_the_picks(self):
        self.start()
        self.fix_roles()
        red, blue = self.side('red'), self.side('blue')
        for count in (0, TARGETS + 1, '2', True, 1.5):
            with self.assertRaises(ValueError, msg=count):
                self.send('a', 'clue', clue='Casamento', count=count)
        self.assertFalse(red.sent)
        self.send('a', 'clue', clue='Casamento', count=2)
        self.assertEqual(self.state('a')['myCount'], 2)
        self.assertNotIn('count', self.state('d')['sides']['red'])
        self.cn._expire(self.room, self.cn.token, 'hint')
        sides = self.state('d')['sides']
        self.assertEqual((sides['red']['clue'], sides['red']['count']), ('Casamento', 2))
        # Without a clue the team may still try all of its targets.
        self.assertEqual((sides['blue']['clue'], sides['blue']['count']), (None, None))
        self.assertEqual(blue.limit, TARGETS)
        self.cn._expire(self.room, self.cn.token, 'intercept')
        self.room.join('e', 'E', None)
        red.members.append('e')
        for index in red.targets:
            self.send('e', 'suggest', index=index)
        self.assertEqual(self.state('b')['suggestions'], dict(e=red.targets[1:]))
        self.send('b', 'pick', index=red.targets[0])
        self.send('b', 'pick', index=red.targets[1])
        with self.assertRaises(ValueError):
            self.send('b', 'pick', index=red.targets[2])
        self.send('b', 'confirm')
        for index in blue.targets:
            self.send('d', 'pick', index=index)
        self.send('d', 'confirm')
        # Two of two is a perfect clue, worth a bonus point; without a clue there is no bonus.
        self.assertEqual(self.cn.result['red']['points'], 3)
        self.assertTrue(self.cn.result['red']['perfect'])
        self.assertEqual(self.cn.result['blue']['points'], 3)
        self.assertFalse(self.cn.result['blue']['perfect'])
        self.assertEqual(self.state('a')['history'][0]['counts'], dict(red=2, blue=None))

    async def test_perfect_clue_bonus(self):
        self.start()
        self.fix_roles()
        self.clues(red=1, blue=3)
        self.send('b', 'skipIntercept')
        self.send('d', 'skipIntercept')
        red, blue = self.side('red'), self.side('blue')
        self.send('b', 'pick', index=red.targets[0])
        self.send('b', 'confirm')
        for index in blue.targets[:2] + self.safe()[:1]:
            self.send('d', 'pick', index=index)
        self.send('d', 'confirm')
        # One of one is worth as much as two of three: the bonus rewards a clue fully understood.
        self.assertEqual(self.cn.result['red']['points'], 2)
        self.assertEqual(self.cn.result['blue']['points'], 2)
        self.assertEqual(self.cn.score['red'], dict(guesses=2, intercepts=0))

    async def test_black_card_is_secret_and_knocks_out_the_team(self):
        self.start(rounds=3)
        self.fix_roles()
        black = self.cn.black
        self.assertIsNotNone(black)
        self.assertNotIn(black, self.side('red').targets + self.side('blue').targets)
        for uid in 'ac':
            self.assertEqual(self.state(uid)['black'], black)
        for uid in 'bd':
            self.assertNotIn('black', self.state(uid))
        self.clues()
        self.assertEqual(self.state('a')['black'], black)
        # Blue bets its interception on the black card; red plays it safe.
        self.send('d', 'intercept', index=black)
        self.send('d', 'lock')
        self.send('b', 'skipIntercept')
        self.assertNotIn('black', self.state('d'))
        for index in self.side('red').targets[:1]:
            self.send('b', 'pick', index=index)
        self.send('b', 'confirm')
        for index in self.side('blue').targets:
            self.send('d', 'pick', index=index)
        self.send('d', 'confirm')
        state = self.state('d')
        self.assertEqual(state['black'], black)
        self.assertEqual(state['eliminated'], ['blue'])
        self.assertTrue(state['result']['blue']['black'])
        self.assertFalse(state['result']['red']['black'])
        # Blue scored more but marked the black card, so the match ends with red ahead.
        self.assertGreater(self.cn.total('blue'), self.cn.total('red'))
        self.send('a', 'next')
        self.assertEqual(self.room.phase, 'final')
        self.assertEqual(self.state('c')['winner'], 'red')
        self.assertEqual(self.state('c')['history'][0]['eliminated'], ['blue'])
        self.room.handle('a', dict(type='rematch'))
        self.assertEqual(self.state('a')['eliminated'], [])

    async def test_both_teams_on_the_black_card_and_no_black_card(self):
        self.start(rounds=3)
        self.fix_roles()
        self.clues()
        black = self.cn.black
        self.send('b', 'skipIntercept')
        self.send('d', 'skipIntercept')
        self.send('b', 'pick', index=self.side('red').targets[0])
        self.send('b', 'pick', index=black)
        self.send('b', 'confirm')
        self.send('d', 'pick', index=black)
        self.send('d', 'confirm')
        self.assertEqual(self.cn.eliminated, ['red', 'blue'])
        self.send('a', 'next')
        # Both out at once: the score decides.
        self.assertEqual(self.room.phase, 'final')
        self.assertEqual(self.state('a')['winner'], 'red')

        self.room.handle('a', dict(type='rematch'))
        with self.assertRaises(ValueError):
            self.room.handle('a', dict(type='codenamesSettings', rounds=1, pace='normal', black=1))
        self.room.handle('a', dict(type='codenamesSettings', rounds=1, pace='normal', black=False))
        self.assertFalse(self.state('b')['blackCard'])
        self.room.handle('a', dict(type='start'))
        self.assertIsNone(self.cn.black)
        self.assertNotIn('black', self.state(self.side('red').captain))
        self.play_round(red_hits=1, blue_hits=1)
        self.assertNotIn('black', self.state('a'))
        self.assertEqual(self.cn.eliminated, [])

    async def test_suggestions_rotation_tiebreak_and_rematch(self):
        self.start(rounds=2)
        red, blue = self.side('red'), self.side('blue')
        self.clues()
        self.assertEqual(sorted(red.members), sorted([red.captain, red.speaker]))
        decoy = self.safe()[0]
        self.send(red.speaker, 'intercept', index=decoy)
        self.send(red.speaker, 'lock')
        self.assertEqual(self.room.phase, 'intercept')
        self.cn._expire(self.room, self.cn.token, 'intercept')
        self.assertEqual(self.room.phase, 'guess')
        self.assertIsNone(self.side('blue').intercept)
        for team in ('red', 'blue'):
            self.send(self.side(team).speaker, 'pick', index=self.side(team).targets[0])
            self.send(self.side(team).speaker, 'confirm')
        captains = {team: self.side(team).captain for team in ('red', 'blue')}
        self.send('a', 'next')
        self.assertEqual(self.room.round, 2)
        for team in ('red', 'blue'):
            # With two players a team swaps captain and spokesperson every round.
            self.assertNotEqual(self.side(team).captain, captains[team])
        self.play_round(red_hits=1, blue_hits=1)
        self.send('a', 'next')
        self.assertTrue(self.cn.tiebreak)
        self.assertEqual(self.room.round, 3)
        self.play_round(red_hits=3, blue_hits=1, blue_catch=True)
        self.send('a', 'next')
        self.assertEqual(self.room.phase, 'final')
        final = self.state('c')
        self.assertEqual(final['winner'], 'red')
        self.assertEqual([entry['tiebreak'] for entry in final['history']], [False, False, True])
        self.assertNotIn('board', final)
        with self.assertRaises(ValueError):
            self.send('b', 'rematch')
        self.room.handle('a', dict(type='rematch'))
        self.assertEqual(self.room.phase, 'lobby')
        self.assertEqual(self.state('a')['history'], [])
        self.assertEqual(self.state('a')['teams'], dict(a='red', b='red', c='blue', d='blue'))

    async def test_three_person_team_suggestions(self):
        self.room.join('e', 'E', None)
        self.start(red='abe')
        red = self.side('red')
        helper = next(uid for uid in red.members if uid not in (red.captain, red.speaker))
        self.clues()
        self.send(helper, 'suggest', index=4)
        self.send(helper, 'suggest', index=5)
        self.assertEqual(self.state(red.speaker)['suggestions'], {helper: [5]})
        self.assertEqual(self.state(self.side('blue').speaker)['suggestions'], {})
        self.cn._expire(self.room, self.cn.token, 'intercept')
        self.assertEqual(self.state(red.captain)['suggestions'], {})
        for index in (1, 2, 3, 4, 2):
            self.send(helper, 'suggest', index=index)
        self.assertEqual(self.state(red.captain)['suggestions'], {helper: [3, 4]})
        self.assertEqual(self.state(helper)['me'], dict(team='red', role='investigator'))
        # The spokesperson's choice, made but never confirmed, still counts.
        self.send(red.speaker, 'pick', index=red.targets[0])
        self.cn._expire(self.room, self.cn.token, 'guess')
        self.assertEqual(self.room.phase, 'reveal')
        self.assertEqual(self.cn.result['red']['points'], 1)
        self.assertEqual(self.cn.result['blue']['points'], 0)

    async def test_timeouts_without_clues(self):
        self.start()
        self.assertNotIn('e', self.state('a')['teams'])
        stale = self.cn.token
        self.cn._expire(self.room, stale, 'guess')  # a timer from another step changes nothing
        self.assertEqual(self.room.phase, 'hint')
        self.send(self.side('red').captain, 'clue', clue='Única')
        self.cn._expire(self.room, stale, 'hint')
        self.assertEqual(self.room.phase, 'intercept')
        sides = self.state('a')['sides']
        self.assertEqual(sides['red']['clue'], 'Única')
        self.assertIsNone(sides['blue']['clue'])
        self.room.changed.assert_called()

    async def test_late_join_pause_reconnect_and_team_changes(self):
        self.start()
        self.fix_roles()
        red, blue = self.side('red'), self.side('blue')
        self.room.join('e', 'E', None)
        spectator = self.state('e')
        for key in ('me', 'targets', 'picks', 'suggestions', 'intercept'):
            self.assertNotIn(key, spectator)
        self.assertEqual(len(spectator['board']), BOARD_SIZE)
        with self.assertRaises(ValueError):
            self.send('e', 'suggest', index=0)
        self.room.handle('e', dict(type='team', team='blue'))
        self.assertEqual(self.state('a')['pending'], dict(e='blue'))
        self.assertNotIn('e', blue.members)

        # A team below two connected players pauses the clock.
        loop = asyncio.get_running_loop()
        self.cn._timer.cancel()
        self.cn._deadline = loop.time() + 3
        self.cn._timer = loop.call_at(self.cn._deadline, self.cn._expire, self.room, self.cn.token, 'hint')
        self.room.leave('b')
        state = self.state('a')
        self.assertTrue(state['paused'])
        self.assertEqual(state['short'], ['red'])
        self.assertLessEqual(self.room.snapshot('a')['remaining'], 3000)
        with self.assertRaises(ValueError):
            self.send('a', 'clue', clue='Pausa')
        # Someone from the other team may cover only if their own team keeps two people.
        with self.assertRaises(ValueError):
            self.room.handle('d', dict(type='team', team='red'))
        self.room.join('b', 'B', None)
        self.assertFalse(self.cn.paused)
        self.assertGreaterEqual(self.room.snapshot('a')['remaining'], RESUME_SECONDS * 1000 - 50)

        # During a pause, a spectator fills the short team at once.
        self.room.leave('b')
        self.room.handle('e', dict(type='team', team='red'))
        self.assertFalse(self.cn.paused)
        self.assertEqual(red.members, ['a', 'b', 'e'])
        self.assertEqual(self.state('e')['me'], dict(team='red', role='speaker'))
        self.assertEqual(self.state('a')['pending'], {})
        self.room.join('b', 'B', None)
        self.assertEqual(self.state('b')['me'], dict(team='red', role='investigator'))

        # The spokesperson is replaced while away and the team keeps its marks.
        self.clues()
        self.send('e', 'intercept', index=blue.targets[0])
        self.room.leave('e')
        self.assertEqual(red.speaker, 'b')
        self.assertEqual(self.state('b')['intercept'], blue.targets[0])
        self.send('b', 'lock')
        self.room.join('e', 'E', None)
        self.assertEqual(self.state('e')['me'], dict(team='red', role='investigator'))
        self.cn._expire(self.room, self.cn.token, 'intercept')
        self.cn._expire(self.room, self.cn.token, 'guess')
        self.assertTrue(self.cn.result['red']['intercepted'])
        # Between rounds anyone may switch; the next deal follows the new teams.
        self.room.handle('e', dict(type='team', team='blue'))
        self.send('a', 'next')
        self.assertEqual(sorted(self.side('red').members), ['a', 'b'])
        self.assertEqual(sorted(self.side('blue').members), ['c', 'd', 'e'])
