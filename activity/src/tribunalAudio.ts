// Tribunal da WG cues on top of the shared engine: gavel, papers and courtroom strings.
import { playMusic, playSfx, say, stopMusic } from './engine/audio'

export type CourtMusicMood = 'off' | 'lobby' | 'prep' | 'prosecution' | 'defendant' | 'defense'
  | 'interrogation' | 'twist' | 'deliberation' | 'final'
export type CourtSfx = 'gavel' | 'gavel_triple' | 'paper' | 'twist_sting' | 'ready' | 'vote'
  | 'verdict_guilty' | 'verdict_innocent' | 'tick'
export type CourtVoiceCue = 'prep' | 'open' | 'defendant' | 'defense' | 'jury' | 'twist' | 'vote'
  | 'guilty' | 'innocent' | 'final'

const VOICE: Record<CourtVoiceCue, string> = {
  prep: '/vo/tribunal/prep_1.mp3',
  open: '/vo/tribunal/open_1.mp3',
  defendant: '/vo/tribunal/defendant_1.mp3',
  defense: '/vo/tribunal/defense_1.mp3',
  jury: '/vo/tribunal/jury_1.mp3',
  twist: '/vo/tribunal/twist_1.mp3',
  vote: '/vo/tribunal/vote_1.mp3',
  guilty: '/vo/tribunal/guilty_1.mp3',
  innocent: '/vo/tribunal/innocent_1.mp3',
  final: '/vo/tribunal/final_1.mp3',
}

export function setCourtMusic(mood: CourtMusicMood, variant = 0) {
  if (mood === 'off') return stopMusic()
  playMusic(mood === 'twist' ? 'tribunal_twist' : mood === 'deliberation' ? 'tribunal_verdict'
    : mood === 'final' ? 'podium' : 'tribunal_trial', variant)
}

function gavels(times: number) {
  for (let i = 0; i < times; i++) playSfx('gavel', { delay: i * 0.22, volume: i === times - 1 ? 1 : 0.8 })
}

export function playCourtSfx(sfx: CourtSfx) {
  switch (sfx) {
    case 'gavel': return gavels(1)
    case 'gavel_triple': return gavels(3)
    case 'paper': return playSfx('paper')
    case 'twist_sting': playSfx('riser'); return playSfx('sting_hit', { delay: 1.4 })
    case 'ready': return playSfx('ui_confirm')
    case 'vote': return playSfx('stamp')
    case 'verdict_guilty': gavels(3); return playSfx('lose_steel', { delay: 0.7 })
    case 'verdict_innocent': gavels(1); return playSfx('win_hit', { delay: 0.3 })
    case 'tick': return playSfx('tick')
  }
}

export function playCourtVoice(cue: CourtVoiceCue, playerName?: string | null) {
  say(VOICE[cue], { name: cue === 'defendant' ? playerName : null })
}

export function stopCourtAudio() {
  stopMusic()
}
