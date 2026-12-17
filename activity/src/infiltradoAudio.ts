// Infiltrado cues on top of the shared engine: noir jazz, cards and a sax for the reveal.
import { playMusic, playSfx, say, stopMusic } from './engine/audio'

export type SpyMusicMood = 'off' | 'lobby' | 'clues' | 'vote' | 'final'
export type SpySfx = 'card_flip' | 'turn_next' | 'vote_cast' | 'last_chance' | 'reveal_caught' | 'reveal_escaped' | 'victory'
export type SpyVoiceCue = 'card' | 'clues' | 'vote' | 'lastchance' | 'caught' | 'escaped' | 'stolen' | 'final'

const VOICE: Record<SpyVoiceCue, readonly string[]> = {
  card: ['/vo/infiltrado/card.mp3'],
  clues: ['/vo/infiltrado/clues_1.mp3', '/vo/infiltrado/clues_2.mp3'],
  vote: ['/vo/infiltrado/vote_1.mp3', '/vo/infiltrado/vote_2.mp3'],
  lastchance: ['/vo/infiltrado/lastchance.mp3'],
  stolen: ['/vo/infiltrado/stolen.mp3'],
  caught: ['/vo/infiltrado/caught_1.mp3'],
  escaped: ['/vo/infiltrado/escaped_1.mp3'],
  final: ['/vo/infiltrado/final_1.mp3'],
}

export function setSpyMusicMood(mood: SpyMusicMood, variant = 0) {
  if (mood === 'off') return stopMusic()
  playMusic(mood === 'lobby' ? 'infiltrado_lobby' : mood === 'clues' ? 'infiltrado_clues'
    : mood === 'vote' ? 'infiltrado_vote' : 'podium', variant)
}

export function playSpySfx(sfx: SpySfx) {
  switch (sfx) {
    case 'card_flip': return playSfx('card_flip')
    case 'turn_next': return playSfx('card_place')
    case 'vote_cast': return playSfx('stamp')
    case 'last_chance': playSfx('punch'); return playSfx('heartbeat', { delay: 0.5 })
    case 'reveal_caught': return playSfx('win_sax')
    case 'reveal_escaped': return playSfx('lose_sax')
    case 'victory': return playSfx('win_sax')
  }
}

export function playSpyVoice(cue: SpyVoiceCue, agentName?: string | null, before?: string | null) {
  say(VOICE[cue], { name: cue === 'caught' || cue === 'escaped' || cue === 'stolen' ? agentName : null, before })
}

export function stopSpyAudio() {
  stopMusic()
}
