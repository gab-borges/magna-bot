// TimeGuessr cues on top of the shared engine.
import { playMusic, playSfx, say, stopMusic } from './engine/audio'

export type TimeGuessrMusicMood = 'off' | 'lobby' | 'playing' | 'final'
export type TimeGuessrSfx = 'pin_drop' | 'confirm' | 'reveal_high' | 'reveal_mid' | 'reveal_low' | 'victory' | 'tick'
export type TimeGuessrVoiceCue = 'round' | 'reveal_high' | 'reveal_mid' | 'reveal_low' | 'final'

const VOICE: Record<TimeGuessrVoiceCue, readonly string[]> = {
  round: ['/vo/timeguessr/round_1.mp3', '/vo/timeguessr/round_2.mp3', '/vo/timeguessr/round_3.mp3'],
  reveal_high: ['/vo/timeguessr/reveal_high.mp3'],
  reveal_mid: ['/vo/timeguessr/reveal_mid.mp3'],
  reveal_low: ['/vo/timeguessr/reveal_low.mp3'],
  final: ['/vo/timeguessr/final_1.mp3'],
}

export function setTimeGuessrMusicMood(mood: TimeGuessrMusicMood, variant = 0) {
  if (mood === 'off') stopMusic()
  else playMusic(mood === 'lobby' ? 'menu' : mood === 'final' ? 'podium' : 'timeguessr', variant)
}

export function playTimeGuessrSfx(sfx: TimeGuessrSfx) {
  switch (sfx) {
    case 'pin_drop': return playSfx('pin')
    case 'confirm': return playSfx('ui_confirm')
    case 'reveal_high': return playSfx('win_steel')
    case 'reveal_mid': return playSfx('bell')
    case 'reveal_low': return playSfx('lose_steel')
    case 'victory': return playSfx('win_hit')
    case 'tick': return playSfx('tick')
  }
}

export function playTimeGuessrVoice(cue: TimeGuessrVoiceCue, before?: string | null) {
  say(VOICE[cue], { before })
}

export function stopTimeGuessrAudio() {
  stopMusic()
}
