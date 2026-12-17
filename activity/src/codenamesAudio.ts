// Codenames cues on top of the shared engine.
import { playMusic, playSfx, say, stopMusic } from './engine/audio'

export type CodenamesMusicMood = 'off' | 'lobby' | 'hint' | 'intercept' | 'guess' | 'final'
export type CodenamesSfx = 'card_tap' | 'clue_send' | 'clues_reveal' | 'intercept_lock' | 'confirm'
  | 'reveal_good' | 'reveal_even' | 'black' | 'victory' | 'tick'
export type CodenamesVoiceCue = 'hint' | 'intercept' | 'guess' | 'reveal' | 'black' | 'red_wins' | 'blue_wins' | 'tie'

const VOICE: Record<CodenamesVoiceCue, string> = {
  hint: '/vo/codenames/hint_1.mp3',
  intercept: '/vo/codenames/intercept_1.mp3',
  guess: '/vo/codenames/guess_1.mp3',
  reveal: '/vo/codenames/reveal_1.mp3',
  black: '/vo/codenames/black.mp3',
  red_wins: '/vo/codenames/red_wins.mp3',
  blue_wins: '/vo/codenames/blue_wins.mp3',
  tie: '/vo/codenames/tie.mp3',
}

export function setCodenamesMusicMood(mood: CodenamesMusicMood, variant = 0) {
  if (mood === 'off') return stopMusic()
  playMusic(mood === 'lobby' ? 'codenames_lobby' : mood === 'final' ? 'podium' : 'codenames_think', variant)
}

export function playCodenamesSfx(sfx: CodenamesSfx) {
  switch (sfx) {
    case 'card_tap': return playSfx('card_place')
    case 'clue_send': return playSfx('card_flip')
    case 'clues_reveal': playSfx('stinger'); return playSfx('card_fan')
    case 'intercept_lock': return playSfx('latch')
    case 'confirm': return playSfx('ui_confirm')
    case 'reveal_good': return playSfx('win_hit')
    case 'reveal_even': return playSfx('sting_hit')
    case 'black': playSfx('punch'); return playSfx('lose_steel')
    case 'victory': return playSfx('win_hit')
    case 'tick': return playSfx('tick')
  }
}

export function playCodenamesVoice(cue: CodenamesVoiceCue, before?: string | null) {
  say(VOICE[cue], { before })
}

export function stopCodenamesAudio() {
  stopMusic()
}
