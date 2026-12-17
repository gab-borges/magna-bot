// Quem disse isso? cues on top of the shared engine.
import { playMusic, playSfx, say, stopMusic } from './engine/audio'

export type QuemMusicMood = 'off' | 'lobby' | 'silent' | 'debate' | 'final'
export type QuemSfx = 'mark' | 'hint' | 'confirm' | 'votes_reveal' | 'author_reveal' | 'story_reveal'
  | 'pearl_react' | 'victory' | 'tick'
export type QuemVoiceCue = 'silent' | 'accomplice' | 'debate' | 'votes' | 'author' | 'story' | 'pearl' | 'final'

const VOICE: Record<QuemVoiceCue, readonly string[]> = {
  silent: ['/vo/quem/silent_1.mp3', '/vo/quem/silent_2.mp3'],
  accomplice: ['/vo/quem/accomplice_1.mp3'],
  debate: ['/vo/quem/debate_1.mp3', '/vo/quem/debate_2.mp3'],
  votes: ['/vo/quem/votes_1.mp3'],
  author: ['/vo/quem/author_1.mp3', '/vo/quem/author_2.mp3'],
  story: ['/vo/quem/story_1.mp3'],
  pearl: ['/vo/quem/pearl_1.mp3'],
  final: ['/vo/quem/final_1.mp3'],
}

export function setQuemMusicMood(mood: QuemMusicMood, variant = 0) {
  if (mood === 'off') return stopMusic()
  playMusic(mood === 'lobby' ? 'quem_lobby' : mood === 'silent' ? 'quem_guess'
    : mood === 'debate' ? 'quem_reveal' : 'podium', variant)
}

export function playQuemSfx(sfx: QuemSfx) {
  switch (sfx) {
    case 'mark': return playSfx('select')
    case 'hint': return playSfx('paper')
    case 'confirm': return playSfx('ui_confirm')
    case 'votes_reveal': return playSfx('chips')
    case 'author_reveal': playSfx('stinger'); return playSfx('sting_hit')
    case 'story_reveal': return playSfx('paper')
    case 'pearl_react': return playSfx('glass')
    case 'victory': return playSfx('win_pizzi')
    case 'tick': return playSfx('tick')
  }
}

export function playQuemVoice(cue: QuemVoiceCue, authorName?: string | null, before?: string | null) {
  say(VOICE[cue], { name: cue === 'author' ? authorName : null, before })
}

export function stopQuemAudio() {
  stopMusic()
}
