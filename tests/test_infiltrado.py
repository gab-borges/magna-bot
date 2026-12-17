from collections import Counter
from unittest import TestCase
from unittest.mock import Mock

from magna.activity.game import Room
from magna.activity.infiltrado import PAIRS


class InfiltradoTests(TestCase):
    def setUp(self):
        self.room = Room(Mock(), 'guild', Mock())
        for uid in 'abc':
            self.room.join(uid, uid.upper(), None)
        self.select('infiltrado')

    def select(self, name):
        self.room.handle('a', dict(type='selectGame', game=name))

    def send(self, uid, action, **data):
        self.room.handle(uid, dict(type=action, roundId=self.room.spy.token, **data))

    def start(self, mode='similar', rounds=3):
        self.send('a', 'spySettings', mode=mode, rounds=rounds)
        self.send('a', 'start')
        return self.room.spy

    def vote_phase(self):
        for uid in self.room.spy.order:
            self.send(uid, 'clue', speaker=uid)
        self.assertEqual(self.room.phase, 'vote')

    def test_deck_has_enough_distinct_words(self):
        words = [word.casefold().strip() for pair in PAIRS for word in pair]
        self.assertGreaterEqual(len(PAIRS), 130)
        self.assertNotIn("", words)
        self.assertEqual(len(set(words)), len(words))
        unordered_pairs = set()
        for left, right in PAIRS:
            a, b = left.casefold().strip(), right.casefold().strip()
            self.assertNotEqual(a, b)
            key = frozenset((a, b))
            self.assertNotIn(key, unordered_pairs)
            unordered_pairs.add(key)

    def test_fair_infiltrator_rotation(self):
        spy = self.start(rounds=6)
        agents = []
        for idx in range(6):
            agents.append(spy.agent)
            if idx > 0:
                self.assertNotEqual(agents[idx], agents[idx - 1])
            self.vote_phase()
            for uid, target in zip('abc', 'bca'):
                self.send(uid, 'vote', target=target)
            self.assertEqual(self.room.phase, 'reveal')
            self.send('a', 'next')
        self.assertEqual(self.room.phase, 'final')
        self.assertEqual(set(agents[:3]), {'a', 'b', 'c'})
        self.assertEqual(Counter(agents), Counter({'a': 2, 'b': 2, 'c': 2}))
        self.send('a', 'rematch')
        self.assertEqual(spy.agent_counts, Counter())
        self.assertIsNone(spy.last_agent)
        # New 3-round match also gives every player a turn as infiltrator.
        spy = self.start(rounds=3)
        rematch_agents = []
        for _ in range(3):
            rematch_agents.append(spy.agent)
            self.vote_phase()
            for uid, target in zip('abc', 'bca'):
                self.send(uid, 'vote', target=target)
            self.send('a', 'next')
        self.assertEqual(set(rematch_agents), {'a', 'b', 'c'})

    def test_lobby_bounds_and_switching(self):
        for command in [dict(type='selectGame', game='other'), None,
                        dict(type='spySettings', mode='similar', rounds=True),
                        dict(type='spySettings', mode='similar', rounds=11)]:
            with self.assertRaises(ValueError):
                self.room.handle('a', command)
        for command in [dict(type='selectGame', game='timeguessr'), dict(type='start'),
                        dict(type='spySettings', mode='blank', rounds=1)]:
            with self.assertRaises(ValueError):
                self.room.handle('b', command)
        self.room.leave('c')
        with self.assertRaises(ValueError):
            self.send('a', 'start')
        for uid in 'cdefghijklm':
            self.room.join(uid, uid, None)
        with self.assertRaises(ValueError):
            self.send('a', 'start')
        self.room.leave('m')
        self.start()
        with self.assertRaises(ValueError):
            self.select('timeguessr')
        with self.assertRaises(ValueError):
            self.send('a', 'openMenu')
        self.send('a', 'stop')
        self.send('a', 'openMenu')
        self.select('timeguessr')
        self.assertNotIn('spy', self.room.snapshot('a'))
        self.assertEqual(self.room.phase, 'lobby')
        self.assertEqual(self.room.round, 0)
        self.assertEqual(len(self.room.players), 12)
        self.room.cog.fetch_rounds.assert_not_called()

    def test_words_votes_and_scoring(self):
        spy = self.start(rounds=1)
        common = [uid for uid in spy.order if uid != spy.agent]
        for uid in spy.order:
            state = self.room.snapshot(uid)
            self.assertIsNone(state['photo'])
            private = state['spy']
            self.assertEqual(set(private), {'mode', 'rounds', 'order', 'turn', 'word'})
            self.assertEqual(private['word'], spy.alternate if uid == spy.agent else spy.common)
        self.assertNotEqual(spy.common, spy.alternate)
        self.vote_phase()
        self.send(common[0], 'vote', target=spy.agent)
        self.assertEqual(self.room.snapshot(common[0])['spy']['myVote'], spy.agent)
        other = self.room.snapshot(common[1])['spy']
        self.assertIsNone(other['myVote'])
        self.assertEqual(other['voted'], [common[0]])
        self.assertNotIn('result', other)
        for uid, target in [(common[0], common[1]), (common[1], common[1]), (spy.agent, 'x')]:
            with self.assertRaises(ValueError):
                self.send(uid, 'vote', target=target)
        self.send(spy.agent, 'vote', target=common[0])
        self.send(common[1], 'vote', target=spy.agent)
        # Caught: the infiltrator still gets one guess, and nobody sees the words meanwhile.
        self.assertEqual(self.room.phase, 'lastchance')
        hidden = self.room.snapshot(common[0])['spy']['result']
        self.assertEqual(hidden, {'agent': spy.agent, 'totals': {spy.agent: 2, common[0]: 1},
                                  'caught': True, 'tie': False})
        with self.assertRaises(ValueError):
            self.send(common[0], 'lastGuess', word=spy.common)
        with self.assertRaises(ValueError):
            self.send(spy.agent, 'lastGuess', word='  ')
        self.send(spy.agent, 'lastGuess', word='palpite errado')
        self.assertEqual(self.room.phase, 'reveal')
        result = self.room.snapshot('a')['spy']['result']
        self.assertFalse(result['stolen'])
        self.assertEqual(result['guess'], 'palpite errado')
        self.assertEqual(result['totals'], {spy.agent: 2, common[0]: 1})
        self.assertTrue(result['caught'])
        self.assertEqual(result['agent'], spy.agent)
        for uid in spy.order:
            self.assertEqual(self.room.players[uid].score, int(uid != spy.agent))
        self.send('a', 'next')
        self.assertEqual(self.room.phase, 'final')
        self.send('a', 'rematch')
        self.assertEqual(self.room.phase, 'lobby')
        self.assertTrue(all(not p.score for p in self.room.players.values()))
        self.assertNotIn('word', self.room.snapshot('b')['spy'])

    def test_blank_word_tie_and_stale_actions(self):
        spy = self.start('blank')
        self.assertIsNone(self.room.snapshot(spy.agent)['spy']['word'])
        self.assertEqual(Counter(self.room.snapshot(uid)['spy']['word'] for uid in spy.order),
                         Counter({None: 1, spy.common: 2}))
        speaker = spy.order[0]
        with self.assertRaises(ValueError):
            self.send(next(u for u in 'bc' if u != speaker), 'clue', speaker=speaker)
        with self.assertRaises(ValueError):
            self.send('a', 'vote', target='b')
        self.vote_phase()
        token, previous = spy.token, spy.common
        for uid, target in zip('abc', 'bca'):
            self.send(uid, 'vote', target=target)
        self.assertTrue(spy.result['tie'])
        self.assertEqual(self.room.phase, 'reveal')
        self.assertEqual(self.room.players[spy.agent].score, 2)
        self.assertEqual(sum(p.score for p in self.room.players.values()), 2)
        self.send('a', 'next')
        self.assertNotEqual(spy.token, token)
        self.assertNotEqual(spy.common, previous)
        self.assertEqual(self.room.round, 2)
        with self.assertRaises(ValueError):
            self.room.handle('a', dict(type='clue', speaker=spy.order[0], roundId=token))
        self.assertEqual(spy.turn, 0)

    def test_caught_infiltrator_steals_with_the_word(self):
        spy = self.start(rounds=2)
        common = [uid for uid in spy.order if uid != spy.agent]
        self.vote_phase()
        self.send(common[0], 'vote', target=spy.agent)
        self.send(common[1], 'vote', target=spy.agent)
        self.send(spy.agent, 'vote', target=common[0])
        self.assertEqual(self.room.phase, 'lastchance')
        # Accents, case and a plural s don't matter.
        typed = spy.common.upper() + ('' if spy.common.endswith('s') else 's')
        self.send(spy.agent, 'lastGuess', word=typed)
        self.assertTrue(spy.result['stolen'])
        self.assertEqual(self.room.players[spy.agent].score, 2)
        self.assertEqual(sum(self.room.players[uid].score for uid in common), 0)
        # The host can skip for an infiltrator who left; that counts as a miss.
        self.send('a', 'next')
        self.vote_phase()
        for uid in spy.order:
            self.send(uid, 'vote', target=spy.agent if uid != spy.agent else next(u for u in spy.order if u != uid))
        self.assertEqual(self.room.phase, 'lastchance')
        host = next(u for u in 'abc' if u != spy.agent) if self.room.host == spy.agent else self.room.host
        self.room.host = host
        self.send(host, 'lastGuess', skip=True)
        self.assertFalse(spy.result['stolen'])
        self.assertEqual(self.room.phase, 'reveal')

    def test_word_matching(self):
        from magna.activity.infiltrado import same_word
        self.assertTrue(same_word('pao de queijo', 'Pão de queijo'))
        self.assertTrue(same_word('PATINS', 'Patins'))
        self.assertTrue(same_word('hamburgueres', 'Hambúrguer'))
        self.assertTrue(same_word('lua', 'Lua'))
        self.assertFalse(same_word('sol', 'Lua'))
        self.assertFalse(same_word('', 'Lua'))

    def test_late_join_reconnect_and_host_transfer(self):
        spy = self.start()
        self.room.join('d', 'D', None)
        self.assertNotIn('word', self.room.snapshot('d')['spy'])
        self.vote_phase()
        with self.assertRaises(ValueError):
            self.send('d', 'vote', target='a')
        self.send('b', 'vote', target='a')
        self.room.leave('b')
        self.room.join('b', 'B', None)
        self.assertEqual(self.room.snapshot('b')['spy']['myVote'], 'a')
        self.send('c', 'vote', target='a')
        self.room.leave('a')
        self.assertEqual(self.room.host, 'b')
        self.assertEqual(self.room.phase, 'reveal')
        self.send('b', 'next')
        self.assertCountEqual(spy.order, 'bcd')
        self.assertIn('word', self.room.snapshot('d')['spy'])
        self.assertNotIn('myVote', self.room.snapshot('b')['spy'])
