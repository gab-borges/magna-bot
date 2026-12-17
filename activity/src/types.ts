export type Point = { lat: number; lng: number }
export type Pin = Point & { name: string; color: string }
export type Settings = { mode: 'aleatorio' | 'diario'; location: 'map' | 'country'; seconds: number; rounds: number }
export type Guess = { year: number; point?: Point; country?: string }
export type Player = {
  id: string; name: string; avatar: string | null; online: boolean
  score: number; guessed: boolean
  latency: number | null // round trip in ms, measured by that player's client
  result?: { guess: Guess; points: number; km: number | null; correctCountry: boolean }
}
export type Spy = {
  mode: 'similar' | 'blank'; rounds: number; order: string[]; turn: number
  word?: string | null
  voted?: string[]; myVote?: string | null
  result?: {
    agent: string; totals: Record<string, number>; caught: boolean; tie: boolean
    // Hidden during the last chance.
    common?: string; alternate?: string | null
    guess?: string | null; stolen?: boolean
  }
}
export type TribunalRole = 'prosecutor' | 'defendant' | 'defense' | 'jury' | 'spectator'
export type TribunalStage =
  | 'prep'
  | 'prosecution'
  | 'defendant'
  | 'defense'
  | 'interrogation'
  | 'twist_prosecution'
  | 'twist_defense'

export type TribunalCards = {
  evidence: [string, string]
  confession: string
  thesis: string
  phrase: string
}

export type TribunalSecret =
  | { role: 'prosecutor'; evidence: [string, string] }
  | { role: 'defendant'; confession: string }
  | { role: 'defense'; thesis: string; phrase: string }
  | { role: 'jury' }
  | { role: 'spectator' }

export type TribunalVerdict = {
  guilty: number
  innocent: number
  convicted: boolean
  tie: boolean
  sentence: string
  winners: string[]
  stars?: Record<'prosecutor' | 'defendant' | 'defense', number>
  starred?: string[]
}

export type TribunalHistoryItem = {
  caseNumber: number
  title: string
  category: string
  defendantRole: string
  charge: string
  accusation: string
  roles: { prosecutor: string; defendant: string; defense: string }
  verdict: TribunalVerdict
  twist?: string | null
}

export type Tribunal = {
  rounds: number
  twists: boolean
  timed: boolean
  stage: TribunalStage | null
  stageSeconds: number
  speaker: string | null
  case?: {
    number: number
    id: string
    title: string
    category: string
    defendantRole: string
    charge: string
    accusation: string
  }
  roles?: { prosecutor: string; defendant: string; defense: string; jury: string[] }
  ready?: string[]
  secret?: TribunalSecret
  twist?: string | null
  revealedCards?: TribunalCards
  voted?: string[]
  myVote?: 'guilty' | 'innocent' | null
  myStar?: 'prosecutor' | 'defendant' | 'defense' | null
  verdict?: TribunalVerdict
  history: TribunalHistoryItem[]
}
export type Team = 'red' | 'blue'
export type CodenamesStep = 'hint' | 'intercept' | 'guess' | 'reveal'
export type CodenamesSide = {
  captain: string; speaker: string; members: string[]
  sent: boolean; locked: boolean; confirmed: boolean
  clue?: string | null // sealed until both captains send theirs; null means no clue
  count?: number | null // how many words the clue is for, sealed with it
}
export type CodenamesOutcome = {
  targets: number[]; picks: number[]; hits: number[]
  intercept: number | null; intercepted: boolean; points: number
  perfect: boolean // found every word the clue was for: one bonus point
  black: boolean // marked the black card and is out of the match
}
export type Codenames = {
  rounds: number; pace: 'normal' | 'relaxed' | 'free'
  size: number; blackCard: boolean
  seconds: Record<Exclude<CodenamesStep, 'reveal'>, number>
  teams: Record<string, Team> // membership for the next deal
  pending: Record<string, Team> // changes made mid-round, applied in the next one
  score: Record<Team, { guesses: number; intercepts: number }>
  history: {
    round: number; tiebreak: boolean; clues: Record<Team, string | null>
    counts?: Record<Team, number | null>; points: Record<Team, number>; eliminated?: Team[]
  }[]
  eliminated: Team[] // teams that marked the black card
  tiebreak: boolean; paused: boolean; short?: Team[]
  board?: string[]
  sides?: Record<Team, CodenamesSide>
  me?: { team: Team; role: 'captain' | 'speaker' | 'investigator' }
  targets?: number[] // only the captain's own team
  black?: number // the black card: captains during the round, everyone in the reveal
  myClue?: string | null; myCount?: number | null
  intercept?: number | null; picks?: number[]; suggestions?: Record<string, number[]> // own team only
  result?: Record<Team, CodenamesOutcome>
  winner?: Team | null
}
export type QuemLevel = 'warmup' | 'normal' | 'archive'
export type QuemReaction = 'pearl' | 'meh' | 'context'
export type QuemStep = 'votes' | 'author' | 'story' | 'points'
export type QuemPerson = { name: string; avatar: string | null }
export type QuemLine = { who: string; text: string; at?: number } // at: epoch seconds, Discord only
// A line of the conversation around a Discord quote. who is null while it would give the author away.
// Something Discord showed with a context line. Pictures and videos come through /api/media.
export type QuemMedia = {
  kind: 'image' | 'gifv' | 'video' | 'sticker' | 'link' | 'file'
  src?: string; thumb?: string; width?: number | null; height?: number | null
  site?: string; title?: string; description?: string; name?: string; spoiler?: boolean
}
// Custom emoji sit in the text as \uE000 index \uE001, pointing into emoji. null: cut from the text.
export type QuemEmoji = { name: string; src?: string }
// at (epoch seconds) only arrives with the author, since a date narrows down who was around.
export type QuemContextLine = {
  who: string | null; text: string; offset: number; media?: QuemMedia[]; emoji?: (QuemEmoji | null)[]; at?: number
}
export type QuemContext = { level: number; levels: number; lines: QuemContextLine[] }
export type QuemDraft = {
  quote: string; author: string; level: QuemLevel; year: number | null; topic: string
  hint: string; story: QuemLine[]; gap: string; decoys: string[]; twist: boolean; note: string
}
export type QuemCard = Omit<QuemDraft, 'note'> & {
  id: string; by: string
  state: 'ready' | 'waiting' | 'review' | 'withdrawn'
  reason: '' | 'refused' | 'match' | 'meh' | 'context'
  missing: string[] // quoted people who still have to approve
  plays: number
  note?: string; stats?: Record<string, number> // only for whoever suggested the card
}
export type QuemOutcome =
  | { role: 'investigator'; mark: string | null; right: boolean; hinted: boolean; seconds: number | null; points: number }
  | { role: 'accomplice'; mark: null }
export type QuemRound = {
  quote: string; level: QuemLevel; options: string[]; hasHint: boolean
  role: 'investigator' | 'accomplice' | 'spectator'
  mark: string | null; seconds: number | null; hinted: boolean // seconds: how long this player took
  participants: string[]; investigators: string[]; answered: string[]
  context?: QuemContext
  year?: number | null; topic?: string; hint?: string
  step?: QuemStep; votes?: Record<string, string>; reaction?: QuemReaction | null
  author?: string; accomplices?: string[]; at?: number // from the author step on
  story?: QuemLine[]; gap?: string // from the story step on
  result?: Record<string, QuemOutcome>; reactions?: Partial<Record<QuemReaction, number>> // points step
}
export type QuemScore = { points: number; possible: number; right: number }
export type QuemHistory = {
  round: number; quote: string; author: string; right: number; investigators: number; pearls: number
}
export type Quem = {
  rounds: number; pace: 'normal' | 'relaxed'; seconds: number // to answer
  total: number; scored: boolean; notice: 'replaced' | 'dropped' | null
  people: Record<string, QuemPerson> // everyone named in what this player sees
  deck?: {
    ready: number; waiting: number; playable: number; planned: number; fair: boolean
    discord?: { busy: boolean; found: number; note: string }
    mine: QuemCard[]; asks: QuemCard[]; approved: QuemCard[]
  }
  round?: QuemRound
  scores?: Record<string, QuemScore>
  history?: QuemHistory[]
  awards?: {
    pearl: QuemHistory | null; accused: { id: string; votes: number } | null
    fastest: { id: string; seconds: number } | null // the quickest right answer
  }
}
export type State = {
  spy?: Spy
  tribunal?: Tribunal
  codenames?: Codenames
  quem?: Quem
  type: 'state'; me: string; host: string
  phase: 'menu' | 'lobby' | 'loading' | 'playing' | 'clues' | 'lastchance' | 'vote' | 'trial' | 'verdict_vote' | 'hint' | 'intercept' | 'guess' | 'reveal' | 'final'
  settings: Settings; players: Player[]
  mapKey?: string | null
  round: number; roundId: string; photo: string | null
  next: string | null // the next round's photo, to download in advance
  upcoming?: string[] // all remaining rounds' photos, to preload and cache during round 1
  remaining: number // milliseconds at receipt
  waiting?: { ready: number; total: number } // the clock starts once every photo loads
  nextReady?: string[] // online player IDs who clicked "Próxima rodada" / "Ver pódio"
  mine?: Guess
  answer?: { year: number; country: string; point: Point; description: string }
  error?: string
  votes?: Record<string, GameId> // menu only: player id -> the game they want next
}
export type GameId = 'timeguessr' | 'infiltrado' | 'tribunal' | 'codenames' | 'quemdisse'
export type Action =
  | { type: 'openMenu' }
  | { type: 'selectGame' | 'gameVote'; game: GameId }
  | { type: 'passHost'; player: string }
  | { type: 'spySettings'; mode: Spy['mode']; rounds: number }
  | { type: 'lastGuess'; roundId: string; word?: string; skip?: boolean }
  | { type: 'clue'; speaker: string; roundId: string }
  | { type: 'vote'; target: string; roundId: string }
  | { type: 'tribunalSettings'; rounds: number; twists: boolean; timed: boolean }
  | { type: 'tribunalReady'; roundId: string }
  | { type: 'tribunalSwapCase'; roundId: string }
  | { type: 'tribunalAdvance'; roundId: string; stage: TribunalStage }
  | { type: 'tribunalVote'; roundId: string; verdict: 'guilty' | 'innocent'; star?: 'prosecutor' | 'defendant' | 'defense' }
  | { type: 'tribunalCloseVote'; roundId: string }
  | { type: 'configure'; settings: Settings }
  | { type: 'codenamesSettings'; rounds: number; pace: Codenames['pace']; size: number; black: boolean }
  | { type: 'team'; team: Team }
  | { type: 'shuffleTeams' }
  | { type: 'clue'; clue: string; count: number; roundId: string }
  | { type: 'intercept'; index: number | null; roundId: string }
  | { type: 'suggest' | 'pick'; index: number; roundId: string }
  | { type: 'lock' | 'skipIntercept' | 'confirm' | 'advance'; roundId: string }
  | { type: 'quemSearch'; until: string }
  | { type: 'quemSettings'; rounds: number; pace: Quem['pace'] }
  | { type: 'quemCard'; card: QuemDraft; id?: string }
  | { type: 'quemDelete' | 'quemApprove' | 'quemRefuse'; id: string }
  | { type: 'quemMark'; option: string; roundId: string }
  | { type: 'quemHint' | 'quemVeto'; roundId: string }
  | { type: 'quemReact'; kind: QuemReaction | null; roundId: string }
  | { type: 'start' | 'stop' | 'next' | 'rematch'; roundId?: string }
  | { type: 'guess'; guess: Guess; roundId: string }
  | { type: 'ready'; roundId: string }
  | { type: 'ping'; t: number; rtt?: number }
export type MapProps = {
  mapKey?: string | null
  point?: Point; onSelect?: (point: Point) => void
  answer?: Point; pins?: Pin[]
}
export type AppProps = {
  invite?: () => Promise<void>
  state: State; send: (action: Action) => void
  error: string; connected: boolean; countries: string[]
  latency: number | null // this client's round trip to the server, in ms
}
