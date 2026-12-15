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
    agent: string; common: string; alternate: string | null
    totals: Record<string, number>; caught: boolean; tie: boolean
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
  verdict?: TribunalVerdict
  history: TribunalHistoryItem[]
}
export type Team = 'red' | 'blue'
export type CodenamesStep = 'hint' | 'intercept' | 'guess' | 'reveal'
export type CodenamesSide = {
  captain: string; speaker: string; members: string[]
  sent: boolean; locked: boolean; confirmed: boolean
  clue?: string | null // sealed until both captains send theirs; null means no clue
}
export type CodenamesOutcome = {
  targets: number[]; picks: number[]; hits: number[]
  intercept: number | null; intercepted: boolean; points: number
}
export type Codenames = {
  rounds: number; pace: 'normal' | 'relaxed' | 'free'
  seconds: Record<Exclude<CodenamesStep, 'reveal'>, number>
  teams: Record<string, Team> // membership for the next deal
  pending: Record<string, Team> // changes made mid-round, applied in the next one
  score: Record<Team, { guesses: number; intercepts: number }>
  history: { round: number; tiebreak: boolean; clues: Record<Team, string | null>; points: Record<Team, number> }[]
  tiebreak: boolean; paused: boolean; short?: Team[]
  board?: string[]
  sides?: Record<Team, CodenamesSide>
  me?: { team: Team; role: 'captain' | 'speaker' | 'investigator' }
  targets?: number[] // only the captain's own team
  myClue?: string | null
  intercept?: number | null; picks?: number[]; suggestions?: Record<string, number[]> // own team only
  result?: Record<Team, CodenamesOutcome>
  winner?: Team | null
}
export type State = {
  spy?: Spy
  tribunal?: Tribunal
  codenames?: Codenames
  type: 'state'; me: string; host: string
  phase: 'menu' | 'lobby' | 'loading' | 'playing' | 'clues' | 'vote' | 'trial' | 'verdict_vote' | 'hint' | 'intercept' | 'guess' | 'reveal' | 'final'
  settings: Settings; players: Player[]
  mapKey?: string | null
  round: number; roundId: string; photo: string | null
  next: string | null // the next round's photo, to download in advance
  remaining: number // milliseconds at receipt
  waiting?: { ready: number; total: number } // the clock starts once every photo loads
  mine?: Guess
  answer?: { year: number; country: string; point: Point; description: string }
  error?: string
}
export type Action =
  | { type: 'openMenu' }
  | { type: 'selectGame'; game: 'timeguessr' | 'infiltrado' | 'tribunal' | 'codenames' }
  | { type: 'spySettings'; mode: Spy['mode']; rounds: number }
  | { type: 'clue'; speaker: string; roundId: string }
  | { type: 'vote'; target: string; roundId: string }
  | { type: 'tribunalSettings'; rounds: number; twists: boolean; timed: boolean }
  | { type: 'tribunalReady'; roundId: string }
  | { type: 'tribunalSwapCase'; roundId: string }
  | { type: 'tribunalAdvance'; roundId: string; stage: TribunalStage }
  | { type: 'tribunalVote'; roundId: string; verdict: 'guilty' | 'innocent' }
  | { type: 'tribunalCloseVote'; roundId: string }
  | { type: 'configure'; settings: Settings }
  | { type: 'codenamesSettings'; rounds: number; pace: Codenames['pace'] }
  | { type: 'team'; team: Team }
  | { type: 'shuffleTeams' }
  | { type: 'clue'; clue: string; roundId: string }
  | { type: 'intercept'; index: number | null; roundId: string }
  | { type: 'suggest' | 'pick'; index: number; roundId: string }
  | { type: 'lock' | 'skipIntercept' | 'confirm' | 'advance'; roundId: string }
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
