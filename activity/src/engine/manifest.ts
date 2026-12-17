// Every recorded sound in Magna Games. Swap a track or effect here; the games only use the ids.
// Licenses: music from OpenGameArt (CC0), effects from Kenney (CC0), narrator generated locally
// (Chatterbox, MIT; Kokoro, Apache-2.0). Credits live in CREDITS below and on the options screen.

const sfx = (name: string, count: number) =>
  Array.from({ length: count }, (_, i) => `/audio/sfx/${name}_${i + 1}.mp3`)

export type SfxSpec = {
  urls: readonly string[]
  volume?: number
  /** Random pitch spread, as a fraction. 0 keeps jingles in tune. */
  pitch?: number
  /** Minimum milliseconds between two plays. */
  gap?: number
  /** Lowers the music to this level while it plays. */
  duck?: number
}

export const SFX = {
  ui_hover: { urls: sfx('ui_hover', 4), volume: 0.28, pitch: 0.06, gap: 60 },
  ui_click: { urls: sfx('ui_click', 3), volume: 0.6 },
  ui_back: { urls: sfx('ui_back', 2), volume: 0.6 },
  ui_toggle: { urls: sfx('ui_toggle', 3), volume: 0.55 },
  ui_error: { urls: sfx('ui_error', 2), volume: 0.6, gap: 200 },
  ui_confirm: { urls: sfx('ui_confirm', 2), volume: 0.7 },
  ui_open: { urls: sfx('ui_open', 2), volume: 0.5 },
  ui_close: { urls: sfx('ui_close', 2), volume: 0.5 },
  tick: { urls: sfx('tick', 2), volume: 0.55, pitch: 0, gap: 300 },
  select: { urls: sfx('select', 3), volume: 0.6 },
  drop: { urls: sfx('drop', 3), volume: 0.6 },
  glass: { urls: sfx('glass', 3), volume: 0.5 },
  card_flip: { urls: sfx('card_flip', 4), volume: 0.8 },
  card_place: { urls: sfx('card_place', 3), volume: 0.8 },
  card_shuffle: { urls: sfx('card_shuffle', 1), volume: 0.8 },
  card_fan: { urls: sfx('card_fan', 2), volume: 0.8 },
  chip: { urls: sfx('chip', 3), volume: 0.7 },
  chips: { urls: sfx('chips', 2), volume: 0.7 },
  coins: { urls: sfx('coins', 2), volume: 0.7 },
  paper: { urls: sfx('paper', 3), volume: 0.75 },
  book_close: { urls: sfx('book_close', 1), volume: 0.8 },
  gavel: { urls: sfx('gavel', 3), volume: 1, pitch: 0.03, gap: 90 },
  stamp: { urls: sfx('stamp', 2), volume: 0.85 },
  pin: { urls: sfx('pin', 3), volume: 0.7 },
  bell: { urls: sfx('bell', 2), volume: 0.6, duck: 0.5 },
  punch: { urls: sfx('punch', 2), volume: 0.8 },
  latch: { urls: sfx('latch', 1), volume: 0.7 },
  door: { urls: sfx('door', 2), volume: 0.6 },
  whoosh: { urls: sfx('whoosh', 1), volume: 0.4, pitch: 0.12, gap: 120 },
  riser: { urls: sfx('riser', 1), volume: 0.35, pitch: 0, duck: 0.45 },
  drumroll: { urls: sfx('drumroll', 1), volume: 0.6, pitch: 0, duck: 0.35 },
  stinger: { urls: sfx('stinger', 1), volume: 0.9, pitch: 0.05 },
  heartbeat: { urls: sfx('heartbeat', 1), volume: 0.8, pitch: 0, gap: 400 },
  sting_hit: { urls: sfx('sting_hit', 2), volume: 0.7, pitch: 0, duck: 0.4 },
  win_hit: { urls: sfx('win_hit', 2), volume: 0.75, pitch: 0, duck: 0.35 },
  win_steel: { urls: sfx('win_steel', 3), volume: 0.75, pitch: 0, duck: 0.35 },
  lose_steel: { urls: sfx('lose_steel', 2), volume: 0.75, pitch: 0, duck: 0.35 },
  win_sax: { urls: sfx('win_sax', 3), volume: 0.75, pitch: 0, duck: 0.35 },
  lose_sax: { urls: sfx('lose_sax', 3), volume: 0.75, pitch: 0, duck: 0.35 },
  win_pizzi: { urls: sfx('win_pizzi', 3), volume: 0.75, pitch: 0, duck: 0.35 },
  lose_pizzi: { urls: sfx('lose_pizzi', 3), volume: 0.75, pitch: 0, duck: 0.35 },
} satisfies Record<string, SfxSpec>

export type SfxId = keyof typeof SFX
export const SFX_SPECS: Record<SfxId, SfxSpec> = SFX

export type MusicSpec = {
  url: string
  title: string
  author: string
  /** Relative loudness, 1 is the reference. */
  gain?: number
  /** Seconds to skip on the first play. */
  start?: number
}

const track = (file: string, title: string, author: string, extra: Partial<MusicSpec> = {}): MusicSpec =>
  ({ url: `/audio/music/${file}.mp3`, title, author, ...extra })

export const MUSIC = {
  title: track('title', 'Adventure Intro Title', 'Nene'),
  menu: track('menu', 'At Home', 'Wolfgang'),
  podium: track('podium', 'End Credits Theme', 'Cleyton Kauffman'),
  timeguessr: track('timeguessr', 'A Path Which Leads to Somewhere', 'CenturionOfWar'),
  infiltrado_lobby: track('infiltrado_lobby', 'Acid Detective', 'Obscure Music'),
  infiltrado_clues: track('infiltrado_clues', 'Moil', 'Ruskerdax'),
  infiltrado_vote: track('infiltrado_vote', 'Investigation', 'Umplix'),
  tribunal_trial: track('tribunal_trial', 'Courtroom', 'Spring Spring'),
  tribunal_verdict: track('tribunal_verdict', 'Judgement', 'Spring Spring'),
  tribunal_twist: track('tribunal_twist', 'Darkest Hour', 'Indieteur'),
  codenames_lobby: track('codenames_lobby', 'Detective Cucumber', 'Aroachifoundonmypillow'),
  codenames_think: track('codenames_think', 'Atmospheric Puzzles', 'Qubodup'),
  quem_lobby: track('quem_lobby', 'Coffee House Bump', 'Oatcog'),
  quem_guess: track('quem_guess', 'Chills', 'Holizna'),
  quem_reveal: track('quem_reveal', 'Drunken Saloon', 'Iamoneabe'),
} satisfies Record<string, MusicSpec>

export type MusicId = keyof typeof MUSIC

export const CREDITS: readonly { role: string; names: string }[] = [
  { role: 'Narração', names: 'Magna, voz gerada com Chatterbox (Resemble AI) e Kokoro' },
  { role: 'Efeitos sonoros', names: 'Kenney (kenney.nl), CC0' },
  {
    role: 'Música (OpenGameArt, CC0)',
    names: [...new Set(Object.values(MUSIC).map(t => t.author))].join(', '),
  },
]
